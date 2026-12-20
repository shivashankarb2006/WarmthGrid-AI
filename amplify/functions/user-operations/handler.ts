import {
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb'
import { buildActivityLogItem } from '../shared/auditLog.js'
import { executeTransactChunks } from '../shared/ddb.js'
import { requireNonEmptyText } from '../shared/domainValidation.js'
import {
  getCallerGroups,
  getRequiredEnv,
  normalizeStoredSub,
  requireCallerSub,
  resolveAppSyncFieldName,
  type AppSyncIdentity,
} from '../shared/identity.js'
import { tryWriteNotification } from '../shared/notifications.js'

const VALID_ROLES = ['admin', 'donor', 'shelter_coordinator', 'volunteer'] as const
const ALL_GROUPS = ['Admins', 'Donors', 'ShelterCoordinators', 'Volunteers'] as const

interface AppSyncEvent<TArgs> {
  info?: { fieldName?: string }
  fieldName?: string
  arguments?: TArgs
  identity?: AppSyncIdentity
}

interface UserDbRecord {
  id: string
  email: string
  displayName: string
  role: string
  ownerId: string
  shelterId?: string | null
  volunteerId?: string | null
  centreId?: string | null
  phoneMasked?: string | null
  isActive: boolean
  createdAt?: string | null
  updatedAt?: string | null
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const cognito = new CognitoIdentityProviderClient({})

function requireAuthenticatedGroup(identity?: AppSyncIdentity): string[] {
  const groups = getCallerGroups(identity)
  if (!groups.some((group) => (ALL_GROUPS as readonly string[]).includes(group))) {
    throw new Error('Unauthorized: Authenticated WarmthGrid role group is required.')
  }
  return groups
}

function projectUser(record: UserDbRecord) {
  return {
    id: record.id,
    email: record.email,
    displayName: record.displayName,
    role: record.role,
    phoneMasked: record.phoneMasked ?? null,
    shelterId: record.shelterId ?? null,
    volunteerId: record.volunteerId ?? null,
    centreId: record.centreId ?? null,
    isActive: Boolean(record.isActive),
    createdAt: record.createdAt ?? null,
    updatedAt: record.updatedAt ?? null,
  }
}

function rejectForbiddenProfileFields(rawArgs: Record<string, unknown>) {
  for (const forbidden of ['role', 'ownerId', 'email', 'isActive', 'shelterId', 'volunteerId', 'centreId', 'groups', 'id']) {
    if (Object.prototype.hasOwnProperty.call(rawArgs, forbidden) && rawArgs[forbidden] !== undefined) {
      throw new Error(`Unauthorized: Profile field ${forbidden} cannot be modified directly.`)
    }
  }
}

async function handleGetMyProfile(identity?: AppSyncIdentity) {
  requireAuthenticatedGroup(identity)
  const callerSub = requireCallerSub(identity)
  const userTable = getRequiredEnv('USER_TABLE_NAME')
  const res = await ddb.send(new GetCommand({ TableName: userTable, Key: { id: callerSub } }))
  const record = res.Item as UserDbRecord | undefined
  if (!record) {
    throw new Error('Your user profile record was not found.')
  }
  return projectUser(record)
}

async function handleUpdateMyProfile(
  args: Record<string, unknown>,
  identity?: AppSyncIdentity,
) {
  requireAuthenticatedGroup(identity)
  const callerSub = requireCallerSub(identity)
  rejectForbiddenProfileFields(args)

  const displayName = requireNonEmptyText(
    args.displayName as string | undefined,
    'Display name',
    120,
  )
  const rawPhone = typeof args.phoneMasked === 'string' ? args.phoneMasked.trim() : ''
  if (rawPhone && (rawPhone.length > 32 || !/^[0-9+\-()\s*xX]+$/.test(rawPhone))) {
    throw new Error('Phone number format is invalid.')
  }

  const userTable = getRequiredEnv('USER_TABLE_NAME')
  const nowIso = new Date().toISOString()

  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: userTable,
        Key: { id: callerSub },
        UpdateExpression: rawPhone
          ? 'SET displayName = :displayName, phoneMasked = :phone, updatedAt = :now'
          : 'SET displayName = :displayName, updatedAt = :now REMOVE phoneMasked',
        ConditionExpression: 'attribute_exists(id) AND ownerId = :sub',
        ExpressionAttributeValues: {
          ':displayName': displayName,
          ':sub': callerSub,
          ':now': nowIso,
          ...(rawPhone ? { ':phone': rawPhone } : {}),
        },
        ReturnValues: 'ALL_NEW',
      }),
    )
    const updated = res.Attributes as UserDbRecord | undefined
    if (!updated) {
      throw new Error('Your user profile record was not found.')
    }
    return projectUser(updated)
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      throw new Error('Unauthorized: You may update only your own profile.', { cause: err })
    }
    throw err
  }
}

async function handleSyncMyVerifiedEmail(identity?: AppSyncIdentity) {
  requireAuthenticatedGroup(identity)
  const callerSub = requireCallerSub(identity)
  const username =
    identity?.username?.trim() ||
    (typeof identity?.claims?.['cognito:username'] === 'string'
      ? identity.claims['cognito:username'].trim()
      : '')
  if (!username) {
    throw new Error('Authenticated Cognito username claim is unavailable.')
  }

  const userPoolId = getRequiredEnv('USER_POOL_ID')
  const userTable = getRequiredEnv('USER_TABLE_NAME')
  const cognitoUser = await cognito.send(
    new AdminGetUserCommand({ UserPoolId: userPoolId, Username: username }),
  )
  const attrs = cognitoUser.UserAttributes ?? []
  const actualSub = attrs.find((a) => a.Name === 'sub')?.Value
  if (actualSub !== callerSub) {
    throw new Error('Unauthorized: Cognito identity mismatch.')
  }
  const email = attrs.find((a) => a.Name === 'email')?.Value?.trim().toLowerCase()
  const emailVerified = attrs.find((a) => a.Name === 'email_verified')?.Value?.toLowerCase() === 'true'
  if (!email || !emailVerified) {
    throw new Error('New email address must be verified in Cognito before it can be synchronized.')
  }

  const nowIso = new Date().toISOString()
  const res = await ddb.send(
    new UpdateCommand({
      TableName: userTable,
      Key: { id: callerSub },
      UpdateExpression: 'SET email = :email, updatedAt = :now',
      ConditionExpression: 'attribute_exists(id) AND ownerId = :sub',
      ExpressionAttributeValues: {
        ':email': email,
        ':sub': callerSub,
        ':now': nowIso,
      },
      ReturnValues: 'ALL_NEW',
    }),
  )
  const updated = res.Attributes as UserDbRecord | undefined
  if (!updated) {
    throw new Error('User profile record was not found.')
  }

  await tryWriteNotification(ddb, {
    recipientUserId: callerSub,
    type: 'account_security',
    title: 'Verified email updated',
    message: 'Your account email address was verified and synchronized.',
    linkPath: '/profile',
    dedupeKey: `email-synced-${callerSub}-${email}`,
    emailStatus: 'not_applicable',
    nowIso,
  })

  return projectUser(updated)
}

async function handleAdminListUsers(
  args: { role?: string | null },
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins')) {
    throw new Error('Unauthorized: Only Admins can list user profiles.')
  }
  requireCallerSub(identity)
  const userTable = getRequiredEnv('USER_TABLE_NAME')
  const requestedRole = args.role?.trim() || undefined
  if (requestedRole && !(VALID_ROLES as readonly string[]).includes(requestedRole)) {
    throw new Error(`Invalid role filter: ${requestedRole}`)
  }

  const rolesToQuery = requestedRole ? [requestedRole] : [...VALID_ROLES]
  const users: UserDbRecord[] = []
  for (const role of rolesToQuery) {
    let eks: Record<string, unknown> | undefined
    do {
      const res = await ddb.send(
        new QueryCommand({
          TableName: userTable,
          IndexName: 'byRole',
          KeyConditionExpression: '#role = :role',
          ExpressionAttributeNames: { '#role': 'role' },
          ExpressionAttributeValues: { ':role': role },
          ExclusiveStartKey: eks,
        }),
      )
      users.push(...((res.Items ?? []) as UserDbRecord[]))
      eks = res.LastEvaluatedKey as Record<string, unknown> | undefined
    } while (eks)
  }

  return users.map(projectUser)
}

async function handleAdminSetUserActiveStatus(
  args: { userId: string; isActive: boolean },
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins')) {
    throw new Error('Unauthorized: Only Admins can update user status.')
  }
  const callerSub = requireCallerSub(identity)
  const targetUserId = normalizeStoredSub(args.userId)
  if (!targetUserId) {
    throw new Error('A valid target user Cognito sub is required.')
  }
  if (typeof args.isActive !== 'boolean') {
    throw new Error('isActive must be a boolean value.')
  }
  if (targetUserId === callerSub && !args.isActive) {
    throw new Error('Administrators cannot deactivate their own account.')
  }

  const userTable = getRequiredEnv('USER_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')
  const nowIso = new Date().toISOString()

  const existingRes = await ddb.send(new GetCommand({ TableName: userTable, Key: { id: targetUserId } }))
  const existing = existingRes.Item as UserDbRecord | undefined
  if (!existing) {
    throw new Error('Target user profile was not found.')
  }

  await executeTransactChunks(ddb, [
    {
      Update: {
        TableName: userTable,
        Key: { id: targetUserId },
        UpdateExpression: 'SET isActive = :active, updatedAt = :now',
        ConditionExpression: 'attribute_exists(id)',
        ExpressionAttributeValues: {
          ':active': args.isActive,
          ':now': nowIso,
        },
      },
    },
    {
      Put: {
        TableName: activityTable,
        Item: buildActivityLogItem({
          type: 'request',
          title: `User account ${args.isActive ? 'activated' : 'deactivated'}`,
          detail: 'Administrator updated user active status.',
          actorUserId: callerSub,
          relatedEntityId: targetUserId,
          nowIso,
        }),
      },
    },
  ])

  return projectUser({ ...existing, isActive: args.isActive, updatedAt: nowIso })
}

export const handler = async (event: AppSyncEvent<Record<string, unknown>>) => {
  const fieldName = resolveAppSyncFieldName(event)
  if (!fieldName) {
    throw new Error('Invalid AppSync event: resolver fieldName is missing.')
  }
  const args = event?.arguments ?? {}

  switch (fieldName) {
    case 'getMyProfile':
      return handleGetMyProfile(event.identity)
    case 'updateMyProfile':
      return handleUpdateMyProfile(args, event.identity)
    case 'syncMyVerifiedEmail':
      return handleSyncMyVerifiedEmail(event.identity)
    case 'adminListUsers':
      return handleAdminListUsers(
        args as Parameters<typeof handleAdminListUsers>[0],
        event.identity,
      )
    case 'adminSetUserActiveStatus':
      return handleAdminSetUserActiveStatus(
        args as Parameters<typeof handleAdminSetUserActiveStatus>[0],
        event.identity,
      )
    default:
      throw new Error(`Unsupported operation: ${fieldName}`)
  }
}
