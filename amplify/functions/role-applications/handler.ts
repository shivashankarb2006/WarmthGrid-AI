import { randomUUID } from 'node:crypto'
import { CognitoIdentityProviderClient, AdminAddUserToGroupCommand, AdminGetUserCommand, type AdminGetUserCommandOutput } from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient, QueryCommand as DynamoQueryCommand, type AttributeValue, type QueryCommandInput } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { unmarshall } from '@aws-sdk/util-dynamodb'
import { buildActivityLogItem } from '../shared/auditLog.js'
import { encodeBoundCursor, parseBoundCursor, type BoundCursorScope } from '../shared/ddb.js'
import { requireNonEmptyText, requirePositiveInteger } from '../shared/domainValidation.js'
import { getCallerGroups, getRequiredEnv, requireCallerSub, resolveAppSyncFieldName, type AppSyncIdentity } from '../shared/identity.js'
import { tryWriteNotification } from '../shared/notifications.js'

export const APPLICATION_TYPES = ['Volunteer', 'ShelterCoordinator'] as const
export const APPLICATION_STATUSES = ['Pending', 'UnderReview', 'Approved', 'Rejected'] as const
export const REVIEW_ACTIONS = ['UnderReview', 'Approve', 'Reject'] as const
export const APPLICATION_LOCK_LEASE_MS = 120_000

type ApplicationType = (typeof APPLICATION_TYPES)[number]
type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]
type ReviewAction = (typeof REVIEW_ACTIONS)[number]

interface ApplicationArgs {
  applicationType?: ApplicationType | null
  applicantName?: string | null
  phone?: string | null
  address?: string | null
  city?: string | null
  district?: string | null
  availability?: string | null
  preferredActivities?: string | null
  skillsAndExperience?: string | null
  emergencyContact?: string | null
  shelterName?: string | null
  organizationType?: string | null
  shelterCapacity?: number | null
  residentsSupported?: number | null
  contactPerson?: string | null
  registrationReference?: string | null
  additionalInformation?: string | null
}

interface ListArgs {
  limit?: number | null
  nextToken?: string | null
  applicationType?: ApplicationType | null
  status?: ApplicationStatus | null
}

interface ReviewArgs {
  applicationId?: string | null
  decision?: ReviewAction | null
  remarks?: string | null
  rejectionReason?: string | null
}

interface AppSyncEvent<TArgs> {
  info?: { fieldName?: string }
  fieldName?: string
  arguments?: TArgs
  args?: TArgs
  payload?: TArgs
  identity?: AppSyncIdentity
}

interface RoleApplicationRecord extends Record<string, unknown> {
  id: string
  recordType?: 'application' | 'activeLock'
  applicationType: ApplicationType
  status: ApplicationStatus
  applicantUserId: string
  applicantUsername: string
  applicantName: string
  applicantEmail: string
  phone: string
  address: string
  city: string
  district: string
  availability?: string
  preferredActivities?: string
  skillsAndExperience?: string
  emergencyContact?: string
  shelterName?: string
  organizationType?: string
  shelterCapacity?: number
  residentsSupported?: number
  contactPerson?: string
  registrationReference?: string
  additionalInformation?: string
  adminRemarks?: string
  rejectionReason?: string
  reviewHistoryJson: string
  createdAt: string
  updatedAt: string
  createdAtLabel: string
  createdAtSortKey: string
  reviewedAt?: string
  adminScope: 'ALL'
  reviewLockToken?: string
  reviewLockAt?: number
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const rawDdb = new DynamoDBClient({})
const cognito = new CognitoIdentityProviderClient({})

function requireType(value: unknown): ApplicationType {
  if (typeof value !== 'string' || !(APPLICATION_TYPES as readonly string[]).includes(value)) {
    throw new Error('Choose Volunteer or Shelter Coordinator as the application type.')
  }
  return value as ApplicationType
}

function requireStatus(value: unknown): ApplicationStatus {
  if (typeof value !== 'string' || !(APPLICATION_STATUSES as readonly string[]).includes(value)) {
    throw new Error('The requested application status filter is invalid.')
  }
  return value as ApplicationStatus
}

function requireAction(value: unknown): ReviewAction {
  if (typeof value !== 'string' || !(REVIEW_ACTIONS as readonly string[]).includes(value)) {
    throw new Error('Choose a valid review action.')
  }
  return value as ReviewAction
}

function requireApplicantUsername(identity?: AppSyncIdentity): string {
  const claim = identity?.username ?? identity?.claims?.['cognito:username'] ?? identity?.claims?.username
  if (typeof claim !== 'string' || !claim.trim()) {
    throw new Error('Your Cognito username claim is unavailable. Refresh your session and try again.')
  }
  return claim.trim()
}

async function requireVerifiedCognitoEmail(identity: AppSyncIdentity | undefined, applicantUsername: string, applicantUserId: string): Promise<string> {
  const userPoolId = getRequiredEnv('USER_POOL_ID')
  let cognitoUser: AdminGetUserCommandOutput
  try {
    cognitoUser = await cognito.send(new AdminGetUserCommand({ UserPoolId: userPoolId, Username: applicantUsername }))
  } catch (error) {
    throw new Error('Unable to verify your Cognito email right now. Please retry later.', { cause: error })
  }
  const attributes = cognitoUser.UserAttributes ?? []
  const actualSub = attributes.find((attribute) => attribute.Name === 'sub')?.Value
  if (!identity?.sub || actualSub !== applicantUserId || actualSub !== identity.sub) {
    throw new Error('The authenticated Cognito user could not be verified.')
  }
  const email = attributes.find((attribute) => attribute.Name === 'email')?.Value
  const emailVerified = attributes.find((attribute) => attribute.Name === 'email_verified')?.Value
  if (!email || email.length > 254 || emailVerified?.toLowerCase() !== 'true') {
    throw new Error('A verified Cognito email address is required to submit an application.')
  }
  return email.trim().toLowerCase()
}

function requireListLimit(value?: number | null): number {
  return value == null ? 50 : requirePositiveInteger(value, 'limit', 100)
}

function appendHistory(
  record: RoleApplicationRecord,
  status: ApplicationStatus,
  timestamp: string,
  remarks: string,
  actorType: 'applicant' | 'admin',
): string {
  let previous: Array<{ status: ApplicationStatus; timestamp: string; remarks: string; actorType: string }> = []
  try {
    const parsed: unknown = JSON.parse(record.reviewHistoryJson || '[]')
    if (Array.isArray(parsed)) previous = parsed as typeof previous
  } catch {
    throw new Error('Application history is invalid; review is blocked for audit safety.')
  }
  return JSON.stringify([...previous, { status, timestamp, remarks, actorType }])
}

function projectApplication(record: RoleApplicationRecord) {
  const {
    id, applicationType, status, applicantName, applicantEmail, phone, address,
    city, district, availability, preferredActivities, skillsAndExperience,
    emergencyContact, shelterName, organizationType, shelterCapacity,
    residentsSupported, contactPerson, registrationReference,
    additionalInformation, adminRemarks, rejectionReason, reviewHistoryJson,
    createdAt, updatedAt, createdAtLabel, reviewedAt,
  } = record
  return {
    id,
    applicationType,
    status,
    applicantName,
    applicantEmail,
    phone,
    address,
    city,
    district,
    availability: availability ?? null,
    preferredActivities: preferredActivities ?? null,
    skillsAndExperience: skillsAndExperience ?? null,
    emergencyContact: emergencyContact ?? null,
    shelterName: shelterName ?? null,
    organizationType: organizationType ?? null,
    shelterCapacity: shelterCapacity ?? null,
    residentsSupported: residentsSupported ?? null,
    contactPerson: contactPerson ?? null,
    registrationReference: registrationReference ?? null,
    additionalInformation: additionalInformation ?? null,
    adminRemarks: adminRemarks ?? null,
    rejectionReason: rejectionReason ?? null,
    reviewHistoryJson,
    createdAt,
    updatedAt,
    createdAtLabel,
    reviewedAt: typeof reviewedAt === 'string' ? reviewedAt : null,
  }
}

function requireRoleGroup(identity?: AppSyncIdentity, allowed: readonly string[] = []) {
  const groups = getCallerGroups(identity)
  if (!groups.some((group) => allowed.includes(group))) {
    throw new Error('Unauthorized: your Cognito group is not allowed to perform this application operation.')
  }
  return groups
}

function getTables() {
  return {
    applications: getRequiredEnv('ROLE_APPLICATION_TABLE_NAME'),
    activity: getRequiredEnv('ACTIVITY_LOG_TABLE_NAME'),
  }
}

function getApplicantScope(sub: string): BoundCursorScope {
  return { operation: 'listMyRoleApplications', indexName: 'byApplicant', partitionKey: 'applicantUserId', partitionValue: sub }
}

function getAdminScope(applicationType?: ApplicationType, status?: ApplicationStatus): BoundCursorScope {
  return {
    operation: 'listRoleApplications',
    indexName: 'byAdmin',
    partitionKey: 'adminScope',
    partitionValue: `ALL|${applicationType ?? '*'}|${status ?? '*'}`,
  }
}

function cursorKeyToAttributeValues(cursor: Record<string, unknown>, expectedKeys: readonly string[]): Record<string, AttributeValue> {
  const allowed = new Set(expectedKeys)
  const entries = Object.entries(cursor)
  if (entries.length !== expectedKeys.length || entries.some(([key, value]) => !allowed.has(key) || typeof value !== 'string' || !value)) {
    throw new Error('The pagination cursor contains invalid DynamoDB key values.')
  }
  const result: Record<string, AttributeValue> = {}
  for (const [key, value] of entries) {
    if (typeof value !== 'string') throw new Error('The pagination cursor contains invalid DynamoDB key values.')
    result[key] = { S: value }
  }
  return result
}

async function submitApplication(args: ApplicationArgs, identity?: AppSyncIdentity) {
  requireRoleGroup(identity, ['Donors'])
  const applicantUserId = requireCallerSub(identity)
  const applicantUsername = requireApplicantUsername(identity)
  const applicantEmail = await requireVerifiedCognitoEmail(identity, applicantUsername, applicantUserId)
  const applicationType = requireType(args.applicationType)
  const callerGroups = getCallerGroups(identity)
  const targetGroup = applicationType === 'Volunteer' ? 'Volunteers' : 'ShelterCoordinators'
  if (callerGroups.includes(targetGroup)) {
    throw new Error(`You already hold ${targetGroup} access and do not need to reapply.`)
  }
  const applicantName = requireNonEmptyText(args.applicantName, 'Full name', 120)
  const phone = requireNonEmptyText(args.phone, 'Phone number', 40)
  const address = requireNonEmptyText(args.address, 'Address', 240)
  const city = requireNonEmptyText(args.city, 'City', 100)
  const district = requireNonEmptyText(args.district, 'District', 100)
  const now = new Date().toISOString()

  let roleDetails: Pick<RoleApplicationRecord, 'availability' | 'preferredActivities' | 'skillsAndExperience' | 'emergencyContact' | 'shelterName' | 'organizationType' | 'shelterCapacity' | 'residentsSupported' | 'contactPerson' | 'registrationReference'>
  if (applicationType === 'Volunteer') {
    roleDetails = {
      availability: requireNonEmptyText(args.availability, 'Availability', 200),
      preferredActivities: requireNonEmptyText(args.preferredActivities, 'Preferred volunteering activities', 500),
      skillsAndExperience: requireNonEmptyText(args.skillsAndExperience, 'Skills and experience', 2000),
      emergencyContact: requireNonEmptyText(args.emergencyContact, 'Emergency contact', 200),
    }
  } else {
    const shelterCapacity = requirePositiveInteger(args.shelterCapacity ?? 0, 'Shelter capacity', 100_000)
    roleDetails = {
      shelterName: requireNonEmptyText(args.shelterName, 'Shelter or organization name', 160),
      organizationType: requireNonEmptyText(args.organizationType, 'Organization type', 100),
      shelterCapacity,
      residentsSupported: requirePositiveInteger(args.residentsSupported ?? 0, 'Residents supported', shelterCapacity),
      contactPerson: requireNonEmptyText(args.contactPerson, 'Contact person', 120),
      registrationReference: args.registrationReference?.trim().slice(0, 240) || undefined,
    }
  }

  const id = `roleapp-${randomUUID()}`
  const application: RoleApplicationRecord = {
    id,
    __typename: 'RoleApplication',
    recordType: 'application',
    applicationType,
    status: 'Pending',
    applicantUserId,
    applicantUsername,
    applicantName,
    applicantEmail,
    phone,
    address,
    city,
    district,
    ...roleDetails,
    additionalInformation: args.additionalInformation?.trim().slice(0, 3000) || undefined,
    reviewHistoryJson: JSON.stringify([{ status: 'Pending', timestamp: now, remarks: 'Application submitted.', actorType: 'applicant' }]),
    createdAt: now,
    updatedAt: now,
    createdAtLabel: now,
    createdAtSortKey: now,
    adminScope: 'ALL',
  }
  const activeLockId = `active-${applicantUserId}-${applicationType}`
  const tables = getTables()

  try {
    await ddb.send(new TransactWriteCommand({
      TransactItems: [
        { Put: { TableName: tables.applications, Item: application, ConditionExpression: 'attribute_not_exists(id)' } },
        { Put: { TableName: tables.applications, Item: { id: activeLockId, __typename: 'RoleApplication', recordType: 'activeLock', applicationId: id, applicationType }, ConditionExpression: 'attribute_not_exists(id)' } },
      ],
    }))
  } catch (error) {
    if (error instanceof Error && ['TransactionCanceledException', 'ConditionalCheckFailedException'].includes(error.name)) {
      throw new Error(`You already have a pending or under-review ${applicationType} application.`, { cause: error })
    }
    throw error
  }

  await tryWriteNotification(ddb, {
    recipientUserId: applicantUserId,
    type: 'application_submitted',
    title: `${applicationType} application submitted`,
    message: `We received your ${applicationType} application (Ref: ${id}). Track updates on My Applications.`,
    linkPath: '/my-applications',
    dedupeKey: `notif-app-submitted-${id}`,
    relatedEntityId: id,
    emailStatus: 'skipped_unconfigured',
    nowIso: now,
  })

  return projectApplication(application)
}

async function listApplications(args: ListArgs, identity: AppSyncIdentity | undefined, admin: boolean) {
  const sub = requireCallerSub(identity)
  const tables = getTables()
  const limit = requireListLimit(args.limit)
  const applicationType = args.applicationType == null ? undefined : requireType(args.applicationType)
  const status = args.status == null ? undefined : requireStatus(args.status)
  const scope = admin ? getAdminScope(applicationType, status) : getApplicantScope(sub)
  const parsedCursor = parseBoundCursor(args.nextToken, scope)

  const input: QueryCommandInput = admin
    ? { TableName: tables.applications, IndexName: 'byAdmin', KeyConditionExpression: 'adminScope = :scope', ExpressionAttributeValues: { ':scope': { S: 'ALL' } }, Limit: limit, ScanIndexForward: false }
    : { TableName: tables.applications, IndexName: 'byApplicant', KeyConditionExpression: 'applicantUserId = :sub', ExpressionAttributeValues: { ':sub': { S: sub } }, Limit: limit, ScanIndexForward: false }
  if (applicationType || status) {
    const names: Record<string, string> = {}
    const values = input.ExpressionAttributeValues ??= {}
    const filters: string[] = []
    if (applicationType) { names['#applicationType'] = 'applicationType'; values[':applicationType'] = { S: applicationType }; filters.push('#applicationType = :applicationType') }
    if (status) { names['#status'] = 'status'; values[':status'] = { S: status }; filters.push('#status = :status') }
    input.FilterExpression = filters.join(' AND ')
    input.ExpressionAttributeNames = names
  }
  if (parsedCursor?.eks) {
    input.ExclusiveStartKey = cursorKeyToAttributeValues(parsedCursor.eks, admin
      ? ['id', 'adminScope', 'createdAtSortKey']
      : ['id', 'applicantUserId', 'createdAtSortKey'])
  }
  const page = await rawDdb.send(new DynamoQueryCommand(input))
  const items = (page.Items ?? []).map((item) => unmarshall(item))
  return {
    items: items.filter((item) => item.recordType === 'application').map((item) => projectApplication(item as RoleApplicationRecord)),
    nextToken: encodeBoundCursor(scope, page.LastEvaluatedKey as Record<string, unknown> | undefined),
  }
}

async function releaseReviewLock(tableName: string, applicationId: string, token: string) {
  await ddb.send(new UpdateCommand({
    TableName: tableName,
    Key: { id: applicationId },
    UpdateExpression: 'REMOVE reviewLockToken, reviewLockAt',
    ConditionExpression: 'reviewLockToken = :token',
    ExpressionAttributeValues: { ':token': token },
  }))
}

function buildReviewActivity(applicationType: ApplicationType, decision: ReviewAction, adminSub: string, applicationId: string, now: string) {
  const status = decision === 'Approve' ? 'approved' : decision === 'Reject' ? 'rejected' : 'moved under review'
  return buildActivityLogItem({
    type: 'request',
    title: `${applicationType} role application ${status}`,
    detail: `An administrator ${status} a role application.`,
    actorUserId: adminSub,
    relatedEntityId: applicationId,
    nowIso: now,
  })
}

async function reviewApplication(args: ReviewArgs, identity?: AppSyncIdentity) {
  requireRoleGroup(identity, ['Admins'])
  const adminSub = requireCallerSub(identity)
  const applicationId = requireNonEmptyText(args.applicationId, 'Application reference', 120)
  const decision = requireAction(args.decision)
  const remarks = args.remarks?.trim().slice(0, 2000) || ''
  const rejectionReason = args.rejectionReason?.trim().slice(0, 1000) || ''
  if (decision === 'Reject' && !rejectionReason) throw new Error('Provide a reason when rejecting an application.')

  const { applications: tableName, activity: activityTable } = getTables()
  const token = randomUUID()
  const now = new Date().toISOString()
  const staleBefore = Date.now() - APPLICATION_LOCK_LEASE_MS
  let claimed: RoleApplicationRecord
  try {
    const response = await ddb.send(new UpdateCommand({
      TableName: tableName,
      Key: { id: applicationId },
      UpdateExpression: 'SET reviewLockToken = :token, reviewLockAt = :nowEpoch',
      ConditionExpression: '#recordType = :application AND (#status = :pending OR #status = :underReview) AND (attribute_not_exists(reviewLockToken) OR reviewLockAt < :staleBefore)',
      ExpressionAttributeNames: { '#recordType': 'recordType', '#status': 'status' },
      ExpressionAttributeValues: { ':token': token, ':nowEpoch': Date.now(), ':pending': 'Pending', ':underReview': 'UnderReview', ':application': 'application', ':staleBefore': staleBefore },
      ReturnValues: 'ALL_NEW',
    }))
    if (!response.Attributes) throw new Error('Application was not found or is no longer available for review.')
    claimed = response.Attributes as RoleApplicationRecord
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
      throw new Error('This application is not pending/under review or another administrator is reviewing it. Refresh the list.', { cause: error })
    }
    throw error
  }

  const targetGroup = claimed.applicationType === 'Volunteer'
    ? 'Volunteers'
    : claimed.applicationType === 'ShelterCoordinator'
      ? 'ShelterCoordinators'
      : null
  if (!targetGroup) {
    await releaseReviewLock(tableName, applicationId, token)
    throw new Error('Application type is invalid; no Cognito group was assigned.')
  }

  if (decision === 'Approve') {
    try {
      const poolId = getRequiredEnv('USER_POOL_ID')
      if (!claimed.applicantUsername || !claimed.applicantUserId) throw new Error('Application identity is incomplete; no role was assigned.')
      const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: claimed.applicantUsername }))
      const actualSub = user.UserAttributes?.find((attribute) => attribute.Name === 'sub')?.Value
      if (actualSub !== claimed.applicantUserId) throw new Error('Applicant Cognito identity could not be verified; no role was assigned.')
      await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: poolId, Username: claimed.applicantUsername, GroupName: targetGroup }))
    } catch (error) {
      await releaseReviewLock(tableName, applicationId, token)
      if (error instanceof Error && error.message.includes('could not be verified')) throw error
      throw new Error('Cognito role assignment failed. Application remains reviewable; no approval was recorded.', { cause: error })
    }
  }

  const nextStatus: ApplicationStatus = decision === 'Approve' ? 'Approved' : decision === 'Reject' ? 'Rejected' : 'UnderReview'
  const history = appendHistory(claimed, nextStatus, now, decision === 'Reject' ? rejectionReason : remarks, 'admin')
  const activity = buildReviewActivity(claimed.applicationType, decision, adminSub, applicationId, now)
  const update: Record<string, unknown> = {
    TableName: tableName,
    Key: { id: applicationId },
    UpdateExpression: 'SET #status = :status, reviewHistoryJson = :history, adminRemarks = :remarks, reviewedAt = :now, reviewedByUserId = :adminSub, updatedAt = :now',
    ConditionExpression: 'reviewLockToken = :token AND (#status = :pending OR #status = :underReview)',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: { ':status': nextStatus, ':history': history, ':remarks': remarks || null, ':now': now, ':adminSub': adminSub, ':token': token, ':pending': 'Pending', ':underReview': 'UnderReview' },
  }
  if (decision === 'Reject') {
    update.UpdateExpression = 'SET #status = :status, reviewHistoryJson = :history, adminRemarks = :remarks, rejectionReason = :reason, reviewedAt = :now, reviewedByUserId = :adminSub, updatedAt = :now REMOVE reviewLockToken, reviewLockAt'
    update.ExpressionAttributeValues = { ...update.ExpressionAttributeValues as Record<string, unknown>, ':reason': rejectionReason }
  } else if (decision === 'Approve' || decision === 'UnderReview') {
    update.UpdateExpression = 'SET #status = :status, reviewHistoryJson = :history, adminRemarks = :remarks, reviewedAt = :now, reviewedByUserId = :adminSub, updatedAt = :now REMOVE reviewLockToken, reviewLockAt'
  }
  const transactItems: Array<Record<string, unknown>> = [
    { Update: update },
    { Put: { TableName: activityTable, Item: activity, ConditionExpression: 'attribute_not_exists(id)' } },
  ]
  if (decision === 'Approve' || decision === 'Reject') {
    transactItems.push({ Delete: { TableName: tableName, Key: { id: `active-${claimed.applicantUserId}-${claimed.applicationType}` }, ConditionExpression: 'applicationId = :applicationId', ExpressionAttributeValues: { ':applicationId': applicationId } } })
  }

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: transactItems as never }))
  } catch {
    // Approval may already have assigned the Cognito group. Keep the lease so an Admin can safely retry after it expires; AdminAddUserToGroup is idempotent.
    throw new Error('The review could not be finalized. Refresh and retry after the review lock expires; role assignment, if completed, is safely repeatable.')
  }

  if (decision === 'Approve' || decision === 'Reject') {
    await tryWriteNotification(ddb, {
      recipientUserId: claimed.applicantUserId,
      type: decision === 'Approve' ? 'application_approved' : 'application_rejected',
      title: `${claimed.applicationType} application ${decision === 'Approve' ? 'approved' : 'rejected'}`,
      message:
        decision === 'Approve'
          ? `Your ${claimed.applicationType} application was approved. Sign out and sign back in to refresh your role.`
          : `Your ${claimed.applicationType} application was not approved. Open My Applications to view details.`,
      linkPath: '/my-applications',
      dedupeKey: `notif-app-review-${applicationId}-${nextStatus}`,
      relatedEntityId: applicationId,
      emailStatus: 'skipped_unconfigured',
      nowIso: now,
    })
  }

  return projectApplication({ ...claimed, status: nextStatus, adminRemarks: remarks || undefined, rejectionReason: decision === 'Reject' ? rejectionReason : undefined, reviewHistoryJson: history, reviewedAt: now, updatedAt: now })
}

export const handler = async (event: AppSyncEvent<ApplicationArgs | ListArgs | ReviewArgs>) => {
  const fieldName = resolveAppSyncFieldName(event)
  const rawArgs = event?.arguments ?? event?.args ?? event?.payload
  if (!fieldName) throw new Error('Invalid AppSync role-application event: operation metadata is missing.')
  if (fieldName !== 'listMyRoleApplications' && fieldName !== 'adminListRoleApplications' && !rawArgs) {
    throw new Error('Invalid AppSync role-application event: mutation arguments are missing.')
  }
  const args = rawArgs ?? {}
  switch (fieldName) {
    case 'submitRoleApplication':
      return submitApplication(args as ApplicationArgs, event.identity)
    case 'listMyRoleApplications':
      requireRoleGroup(event.identity, ['Donors', 'Volunteers', 'ShelterCoordinators', 'Admins'])
      return listApplications(args as ListArgs, event.identity, false)
    case 'adminListRoleApplications':
      requireRoleGroup(event.identity, ['Admins'])
      return listApplications(args as ListArgs, event.identity, true)
    case 'reviewRoleApplication':
      return reviewApplication(args as ReviewArgs, event.identity)
    default:
      throw new Error(`Unsupported role-application operation: ${fieldName}`)
  }
}
