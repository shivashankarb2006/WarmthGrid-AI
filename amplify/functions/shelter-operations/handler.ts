import { randomUUID } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb'
import { buildActivityLogItem } from '../shared/auditLog.js'
import {
  assertShelterNotReassigning,
  buildShelterOwnershipFencingCheck,
  buildSubMatchCondition,
  executeTransactChunks,
  queryAll,
  readOwnershipVersion,
  requireActiveUserWithRole,
  type TransactItem,
} from '../shared/ddb.js'
import { createDeliveryTimestamp } from '../shared/deliveryTimestamp.js'
import {
  requireNonEmptyText,
  requirePositiveInteger,
  requireValidCategory,
  VALID_OPEN_URGENCIES,
  type ValidUrgencyLevel,
} from '../shared/domainValidation.js'
import {
  getCallerGroups,
  getRequiredEnv,
  normalizeStoredSub,
  requireCallerSub,
  resolveAppSyncFieldName,
  type AppSyncIdentity,
} from '../shared/identity.js'

export const REASSIGNMENT_LEASE_TIMEOUT_MS = 120_000

interface ReassignArgs {
  shelterId: string
  newCoordinatorUserId?: string | null
  forceTakeover?: boolean | null
}

interface SubmitRequestArgs {
  shelterId: string
  category: string
  quantityRequested: number
  urgency: ValidUrgencyLevel
  neededBy: string
  notes: string
}

interface EditRequestArgs {
  requestId: string
  category?: string | null
  quantityRequested?: number | null
  urgency?: ValidUrgencyLevel | null
  neededBy?: string | null
  notes?: string | null
}

interface AppSyncEvent<TArgs> {
  info?: { fieldName?: string }
  fieldName?: string
  arguments: TArgs
  identity?: AppSyncIdentity
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))

interface ShelterRecord {
  id: string
  name: string
  coordinatorUserId?: string | null
  ownershipVersion?: number | null
  reassignmentInProgress?: boolean | null
  reassignmentTargetCoordinatorUserId?: string | null
  reassignmentLockToken?: string | null
  reassignmentStartedAt?: string | null
  reassignmentFailedAt?: string | null
}

interface OwnedRecord {
  id: string
  shelterCoordinatorUserId?: string | null
}

interface ShelterRequestRecord {
  id: string
  shelterId: string
  shelterCoordinatorUserId?: string | null
  category: string
  quantityRequested: number
  quantityFulfilled: number
  urgency: ValidUrgencyLevel
  neededBy: string
  notes: string
}

function readStoredSubString(record: Record<string, unknown>, fieldName: string): string | undefined {
  const raw = record[fieldName]
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined
}

function needsCoordinatorSync(
  record: Record<string, unknown>,
  fieldName: string,
  targetSub: string | undefined,
): boolean {
  const hasAttr = Object.prototype.hasOwnProperty.call(record, fieldName)
  const current = readStoredSubString(record, fieldName)

  if (!targetSub) {
    return hasAttr
  }
  return current !== targetSub
}

function buildOwnershipUpdate(
  tableName: string,
  id: string,
  fieldName: string,
  targetSub: string | undefined,
  nowIso: string,
  expectedPreviousSub: string | undefined,
): TransactItem {
  const { condition, values } = buildSubMatchCondition(
    fieldName,
    expectedPreviousSub,
    'Prev',
  )
  values[':now'] = nowIso

  if (targetSub) {
    values[':coordSub'] = targetSub
    return {
      Update: {
        TableName: tableName,
        Key: { id },
        UpdateExpression: `SET ${fieldName} = :coordSub, updatedAt = :now`,
        ConditionExpression: condition,
        ExpressionAttributeValues: values,
      },
    }
  }

  return {
    Update: {
      TableName: tableName,
      Key: { id },
      UpdateExpression: `SET updatedAt = :now REMOVE ${fieldName}`,
      ConditionExpression: condition,
      ExpressionAttributeValues: values,
    },
  }
}

function buildActiveReassignmentLockCheck(
  shelterTable: string,
  shelterId: string,
  lockToken: string,
  lockedVersion: number,
): TransactItem {
  return {
    ConditionCheck: {
      TableName: shelterTable,
      Key: { id: shelterId },
      ConditionExpression:
        'attribute_exists(id) AND reassignmentInProgress = :trueLock AND reassignmentLockToken = :expectedLockToken AND ownershipVersion = :lockedVer',
      ExpressionAttributeValues: {
        ':trueLock': true,
        ':expectedLockToken': lockToken,
        ':lockedVer': lockedVersion,
      },
    },
  }
}

async function queryShelterChildren(
  shelterId: string,
  requestTable: string,
  allocationTable: string,
  deliveryTable: string,
): Promise<{
  requests: OwnedRecord[]
  allocations: OwnedRecord[]
  deliveries: OwnedRecord[]
}> {
  const [requests, allocations, deliveries] = await Promise.all([
    queryAll<OwnedRecord>(ddb, {
      TableName: requestTable,
      IndexName: 'byShelter',
      KeyConditionExpression: 'shelterId = :shelterId',
      ExpressionAttributeValues: { ':shelterId': shelterId },
    }),
    queryAll<OwnedRecord>(ddb, {
      TableName: allocationTable,
      IndexName: 'byShelter',
      KeyConditionExpression: 'shelterId = :shelterId',
      ExpressionAttributeValues: { ':shelterId': shelterId },
    }),
    queryAll<OwnedRecord>(ddb, {
      TableName: deliveryTable,
      IndexName: 'byShelter',
      KeyConditionExpression: 'shelterId = :shelterId',
      ExpressionAttributeValues: { ':shelterId': shelterId },
    }),
  ])

  return { requests, allocations, deliveries }
}

async function recordReassignmentFailure(
  shelterTable: string,
  shelterId: string,
  lockToken: string,
  lockedVersion: number,
  error: unknown,
): Promise<void> {
  const reason =
    error instanceof Error ? error.message.slice(0, 500) : 'Unknown error'
  const failedAt = new Date().toISOString()

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: shelterTable,
        Key: { id: shelterId },
        UpdateExpression:
          'SET reassignmentFailedAt = :failedAt, reassignmentFailureReason = :reason, updatedAt = :failedAt',
        ConditionExpression:
          'attribute_exists(id) AND reassignmentInProgress = :trueLock AND reassignmentLockToken = :expectedLockToken AND ownershipVersion = :lockedVer',
        ExpressionAttributeValues: {
          ':failedAt': failedAt,
          ':reason': reason,
          ':trueLock': true,
          ':expectedLockToken': lockToken,
          ':lockedVer': lockedVersion,
        },
      }),
    )
  } catch (markerError) {
    // Preserve original error and never fail if a newer takeover already preempted this lock.
    if (
      !(
        markerError instanceof Error &&
        markerError.name === 'ConditionalCheckFailedException'
      )
    ) {
      console.error('Failed to record reassignment failure marker:', markerError)
    }
  }
}

async function handleReassignShelterCoordinator(
  args: ReassignArgs,
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins')) {
    throw new Error(
      'Unauthorized: Only Admins can reassign shelter coordinators.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const shelterId = requireNonEmptyText(args.shelterId, 'shelterId', 120)
  const nextCoordinatorSub = normalizeStoredSub(args.newCoordinatorUserId)

  const userTable = getRequiredEnv('USER_TABLE_NAME')
  const shelterTable = getRequiredEnv('SHELTER_TABLE_NAME')
  const requestTable = getRequiredEnv('SHELTER_REQUEST_TABLE_NAME')
  const allocationTable = getRequiredEnv('ALLOCATION_TABLE_NAME')
  const deliveryTable = getRequiredEnv('DELIVERY_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const [shelterRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: shelterTable, Key: { id: shelterId } })),
    nextCoordinatorSub
      ? requireActiveUserWithRole(
          ddb,
          userTable,
          nextCoordinatorSub,
          'shelter_coordinator',
          'newCoordinatorUserId',
        )
      : Promise.resolve(),
  ])

  const shelter = shelterRes.Item as ShelterRecord | undefined
  if (!shelter) {
    throw new Error('Shelter not found.')
  }

  const previousCoordinatorSub = readStoredSubString(
    shelter as unknown as Record<string, unknown>,
    'coordinatorUserId',
  )
  const currentVersion = readOwnershipVersion(shelter.ownershipVersion)
  const currentlyLocked = shelter.reassignmentInProgress === true
  const previousLockToken =
    typeof shelter.reassignmentLockToken === 'string' &&
    shelter.reassignmentLockToken.trim().length > 0
      ? shelter.reassignmentLockToken.trim()
      : undefined
  const startedAtMs =
    typeof shelter.reassignmentStartedAt === 'string'
      ? Date.parse(shelter.reassignmentStartedAt)
      : Number.NaN
  const lockExpired =
    currentlyLocked &&
    (!Number.isFinite(startedAtMs) ||
      Date.now() - startedAtMs >= REASSIGNMENT_LEASE_TIMEOUT_MS)
  const hasFailureMarker =
    currentlyLocked &&
    typeof shelter.reassignmentFailedAt === 'string' &&
    shelter.reassignmentFailedAt.trim().length > 0

  if (
    currentlyLocked &&
    !hasFailureMarker &&
    !lockExpired &&
    !args.forceTakeover
  ) {
    throw new Error(
      'Shelter coordinator reassignment is already in progress. Wait for the active reassignment to complete, or retry after failure or lease timeout.',
    )
  }

  const lockToken = randomUUID()
  const lockedVersion = currentVersion + 1
  const lockNowIso = new Date().toISOString()

  const lockValues: Record<string, unknown> = {
    ':trueLock': true,
    ':lockToken': lockToken,
    ':lockNow': lockNowIso,
    ':actorSub': callerSub,
    ':lockedVer': lockedVersion,
    ':expectedVer': currentVersion,
  }

  const lockSetParts = [
    'reassignmentInProgress = :trueLock',
    'reassignmentLockToken = :lockToken',
    'reassignmentStartedAt = :lockNow',
    'reassignmentActorUserId = :actorSub',
    'ownershipVersion = :lockedVer',
    'updatedAt = :lockNow',
  ]
  const lockRemoveParts = ['reassignmentFailedAt', 'reassignmentFailureReason']

  if (nextCoordinatorSub) {
    lockSetParts.push('reassignmentTargetCoordinatorUserId = :targetCoord')
    lockValues[':targetCoord'] = nextCoordinatorSub
  } else {
    lockRemoveParts.push('reassignmentTargetCoordinatorUserId')
  }

  let lockConditionExpression: string
  const versionCond =
    currentVersion === 0
      ? '(ownershipVersion = :expectedVer OR attribute_not_exists(ownershipVersion) OR attribute_type(ownershipVersion, :nullVer))'
      : 'ownershipVersion = :expectedVer'
  if (currentVersion === 0) {
    lockValues[':nullVer'] = 'NULL'
  }

  if (!currentlyLocked) {
    const coordCheck = buildSubMatchCondition(
      'coordinatorUserId',
      previousCoordinatorSub,
      'PrevCoord',
    )
    Object.assign(lockValues, coordCheck.values)
    lockValues[':nullLock'] = 'NULL'
    lockValues[':falseLock'] = false
    lockConditionExpression = `${coordCheck.condition} AND (attribute_not_exists(reassignmentInProgress) OR attribute_type(reassignmentInProgress, :nullLock) OR reassignmentInProgress = :falseLock) AND ${versionCond}`
  } else {
    const tokenCheck = buildSubMatchCondition(
      'reassignmentLockToken',
      previousLockToken,
      'PrevToken',
    )
    Object.assign(lockValues, tokenCheck.values)
    lockConditionExpression = `${tokenCheck.condition} AND reassignmentInProgress = :trueLock AND ${versionCond}`
  }

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: shelterTable,
        Key: { id: shelter.id },
        UpdateExpression: `SET ${lockSetParts.join(', ')} REMOVE ${lockRemoveParts.join(', ')}`,
        ConditionExpression: lockConditionExpression,
        ExpressionAttributeValues: lockValues,
      }),
    )
  } catch (err) {
    if (
      err instanceof Error &&
      err.name === 'ConditionalCheckFailedException'
    ) {
      throw new Error(
        'Concurrent shelter coordinator reassignment attempt conflicted during lock acquisition. Refresh and retry safely.',
        { cause: err },
      )
    }
    throw err
  }

  const conflictMsg =
    'Shelter coordinator reassignment conflicted with a concurrent update or newer reassignment lock. Refresh and retry recovery.'

  try {
    // Post-lock authoritative child query guarantees no concurrent writes slip between query and commit.
    const { requests, allocations, deliveries } = await queryShelterChildren(
      shelterId,
      requestTable,
      allocationTable,
      deliveryTable,
    )

    const { nowIso } = createDeliveryTimestamp()
    const requestsToUpdate = requests.filter((r) =>
      needsCoordinatorSync(
        r as unknown as Record<string, unknown>,
        'shelterCoordinatorUserId',
        nextCoordinatorSub,
      ),
    )
    const allocationsToUpdate = allocations.filter((a) =>
      needsCoordinatorSync(
        a as unknown as Record<string, unknown>,
        'shelterCoordinatorUserId',
        nextCoordinatorSub,
      ),
    )
    const deliveriesToUpdate = deliveries.filter((d) =>
      needsCoordinatorSync(
        d as unknown as Record<string, unknown>,
        'shelterCoordinatorUserId',
        nextCoordinatorSub,
      ),
    )

    const childUpdates: TransactItem[] = []
    for (const req of requestsToUpdate) {
      const prevChildSub = readStoredSubString(
        req as unknown as Record<string, unknown>,
        'shelterCoordinatorUserId',
      )
      childUpdates.push(
        buildOwnershipUpdate(
          requestTable,
          req.id,
          'shelterCoordinatorUserId',
          nextCoordinatorSub,
          nowIso,
          prevChildSub,
        ),
      )
    }
    for (const alloc of allocationsToUpdate) {
      const prevChildSub = readStoredSubString(
        alloc as unknown as Record<string, unknown>,
        'shelterCoordinatorUserId',
      )
      childUpdates.push(
        buildOwnershipUpdate(
          allocationTable,
          alloc.id,
          'shelterCoordinatorUserId',
          nextCoordinatorSub,
          nowIso,
          prevChildSub,
        ),
      )
    }
    for (const del of deliveriesToUpdate) {
      const prevChildSub = readStoredSubString(
        del as unknown as Record<string, unknown>,
        'shelterCoordinatorUserId',
      )
      childUpdates.push(
        buildOwnershipUpdate(
          deliveryTable,
          del.id,
          'shelterCoordinatorUserId',
          nextCoordinatorSub,
          nowIso,
          prevChildSub,
        ),
      )
    }

    for (let i = 0; i < childUpdates.length; i += 24) {
      const lockCheck = buildActiveReassignmentLockCheck(
        shelterTable,
        shelter.id,
        lockToken,
        lockedVersion,
      )
      await executeTransactChunks(
        ddb,
        [lockCheck, ...childUpdates.slice(i, i + 24)],
        25,
        conflictMsg,
      )
    }

    // Verify all child records match the target coordinator before releasing the Shelter lock.
    const verification = await queryShelterChildren(
      shelterId,
      requestTable,
      allocationTable,
      deliveryTable,
    )
    const unsyncedCount =
      verification.requests.filter((r) =>
        needsCoordinatorSync(
          r as unknown as Record<string, unknown>,
          'shelterCoordinatorUserId',
          nextCoordinatorSub,
        ),
      ).length +
      verification.allocations.filter((a) =>
        needsCoordinatorSync(
          a as unknown as Record<string, unknown>,
          'shelterCoordinatorUserId',
          nextCoordinatorSub,
        ),
      ).length +
      verification.deliveries.filter((d) =>
        needsCoordinatorSync(
          d as unknown as Record<string, unknown>,
          'shelterCoordinatorUserId',
          nextCoordinatorSub,
        ),
      ).length

    if (unsyncedCount > 0) {
      throw new Error(
        `Shelter reconciliation verification failed: ${unsyncedCount} child records remain out of sync. Reassignment lock retained for safe retry.`,
      )
    }

    const releasedVersion = lockedVersion + 1
    const releaseNow = new Date().toISOString()
    const actionSummary = nextCoordinatorSub
      ? `Assigned coordinator to ${shelter.name}`
      : `Unassigned coordinator from ${shelter.name}`

    const releaseValues: Record<string, unknown> = {
      ':falseLock': false,
      ':trueLock': true,
      ':releasedVer': releasedVersion,
      ':lockedVer': lockedVersion,
      ':expectedLockToken': lockToken,
      ':now': releaseNow,
    }
    const releaseSetParts = [
      'reassignmentInProgress = :falseLock',
      'ownershipVersion = :releasedVer',
      'lastReassignedAt = :now',
      'updatedAt = :now',
    ]
    const releaseRemoveParts = [
      'reassignmentTargetCoordinatorUserId',
      'reassignmentLockToken',
      'reassignmentStartedAt',
      'reassignmentActorUserId',
      'reassignmentFailedAt',
      'reassignmentFailureReason',
    ]

    if (nextCoordinatorSub) {
      releaseSetParts.push('coordinatorUserId = :finalCoord')
      releaseValues[':finalCoord'] = nextCoordinatorSub
    } else {
      releaseRemoveParts.push('coordinatorUserId')
    }

    await executeTransactChunks(
      ddb,
      [
        {
          Update: {
            TableName: shelterTable,
            Key: { id: shelter.id },
            UpdateExpression: `SET ${releaseSetParts.join(', ')} REMOVE ${releaseRemoveParts.join(', ')}`,
            ConditionExpression:
              'attribute_exists(id) AND reassignmentInProgress = :trueLock AND reassignmentLockToken = :expectedLockToken AND ownershipVersion = :lockedVer',
            ExpressionAttributeValues: releaseValues,
          },
        },
        {
          Put: {
            TableName: activityTable,
            Item: buildActivityLogItem({
              type: 'allocation',
              title: actionSummary,
              detail: `Reconciled ${requestsToUpdate.length} requests, ${allocationsToUpdate.length} allocations, and ${deliveriesToUpdate.length} deliveries (v${releasedVersion}).`,
              actorUserId: callerSub,
              relatedEntityId: shelter.id,
              nowIso: releaseNow,
            }),
          },
        },
      ],
      25,
      conflictMsg,
    )

    return {
      success: true,
      shelterId: shelter.id,
      previousCoordinatorUserId: previousCoordinatorSub ?? null,
      newCoordinatorUserId: nextCoordinatorSub ?? null,
      ownershipVersion: releasedVersion,
      lockReleased: true,
      requestsUpdated: requestsToUpdate.length,
      allocationsUpdated: allocationsToUpdate.length,
      deliveriesUpdated: deliveriesToUpdate.length,
      message: actionSummary,
    }
  } catch (err) {
    await recordReassignmentFailure(
      shelterTable,
      shelter.id,
      lockToken,
      lockedVersion,
      err,
    )
    throw err
  }
}

async function handleSubmitShelterRequest(
  args: SubmitRequestArgs,
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isCoordinator = groups.includes('ShelterCoordinators')

  if (!isAdmin && !isCoordinator) {
    throw new Error(
      'Unauthorized: Only Admins or ShelterCoordinators can submit shelter requests.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const shelterId = requireNonEmptyText(args.shelterId, 'shelterId', 120)
  const category = requireValidCategory(args.category)
  const quantityRequested = requirePositiveInteger(
    args.quantityRequested,
    'quantityRequested',
    10000,
  )
  if (!(VALID_OPEN_URGENCIES as readonly string[]).includes(args.urgency)) {
    throw new Error(
      `Invalid initial urgency level: ${args.urgency}. Must be critical, high, or moderate.`,
    )
  }
  const neededBy = requireNonEmptyText(args.neededBy, 'neededBy', 120)
  const notes = requireNonEmptyText(args.notes, 'notes', 1000)

  const shelterTable = getRequiredEnv('SHELTER_TABLE_NAME')
  const requestTable = getRequiredEnv('SHELTER_REQUEST_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const shelterRes = await ddb.send(
    new GetCommand({ TableName: shelterTable, Key: { id: shelterId } }),
  )
  const shelter = shelterRes.Item as ShelterRecord | undefined
  if (!shelter) {
    throw new Error('Shelter not found.')
  }
  assertShelterNotReassigning(shelter)

  const expectedOwnershipVersion = readOwnershipVersion(shelter.ownershipVersion)
  const shelterCoordinatorSub = normalizeStoredSub(shelter.coordinatorUserId)
  if (!isAdmin && (!shelterCoordinatorSub || shelterCoordinatorSub !== callerSub)) {
    throw new Error(
      'Unauthorized: ShelterCoordinators can only create requests for shelters assigned to their account.',
    )
  }

  const requestId = `req-${randomUUID()}`
  const { nowIso, updatedAtLabel } = createDeliveryTimestamp()

  await executeTransactChunks(
    ddb,
    [
      {
        Put: {
          TableName: requestTable,
          ConditionExpression: 'attribute_not_exists(id)',
          Item: {
            id: requestId,
            __typename: 'ShelterRequest',
            shelterId: shelter.id,
            ...(shelterCoordinatorSub
              ? { shelterCoordinatorUserId: shelterCoordinatorSub }
              : {}),
            createdByUserId: callerSub,
            category,
            quantityRequested,
            quantityFulfilled: 0,
            urgency: args.urgency,
            neededBy,
            notes,
            createdAtLabel: updatedAtLabel,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'request',
            title: `${args.urgency.toUpperCase()} request from ${shelter.name}`,
            detail: `${quantityRequested} ${category} requested (${neededBy}).`,
            actorUserId: callerSub,
            relatedEntityId: requestId,
            nowIso,
          }),
        },
      },
      buildShelterOwnershipFencingCheck(
        shelterTable,
        shelter.id,
        shelterCoordinatorSub,
        expectedOwnershipVersion,
      ),
    ],
    25,
    'Shelter request creation conflicted with a concurrent coordinator reassignment or duplicate request ID. Refresh and try again.',
  )

  return {
    success: true,
    requestId,
    shelterId: shelter.id,
    shelterCoordinatorUserId: shelterCoordinatorSub ?? null,
    quantityRequested,
    urgency: args.urgency,
    message: `Created ${args.urgency} request for ${quantityRequested} ${category} at ${shelter.name}.`,
  }
}

async function handleEditShelterRequest(
  args: EditRequestArgs,
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isCoordinator = groups.includes('ShelterCoordinators')

  if (!isAdmin && !isCoordinator) {
    throw new Error(
      'Unauthorized: Only Admins or ShelterCoordinators can update shelter requests.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const requestId = requireNonEmptyText(args.requestId, 'requestId', 120)

  const shelterTable = getRequiredEnv('SHELTER_TABLE_NAME')
  const requestTable = getRequiredEnv('SHELTER_REQUEST_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const reqRes = await ddb.send(
    new GetCommand({ TableName: requestTable, Key: { id: requestId } }),
  )
  const existing = reqRes.Item as ShelterRequestRecord | undefined
  if (!existing) {
    throw new Error('Shelter request not found.')
  }

  const shelterRes = await ddb.send(
    new GetCommand({ TableName: shelterTable, Key: { id: existing.shelterId } }),
  )
  const shelter = shelterRes.Item as ShelterRecord | undefined
  if (!shelter) {
    throw new Error('Authoritative shelter record not found.')
  }
  assertShelterNotReassigning(shelter)

  const expectedOwnershipVersion = readOwnershipVersion(shelter.ownershipVersion)
  const authoritativeCoordSub = normalizeStoredSub(shelter.coordinatorUserId)
  if (!isAdmin && (!authoritativeCoordSub || authoritativeCoordSub !== callerSub)) {
    throw new Error(
      'Unauthorized: ShelterCoordinators can only update requests for shelters assigned to their account.',
    )
  }

  const hasUpdates =
    args.category != null ||
    args.quantityRequested != null ||
    args.urgency != null ||
    args.neededBy != null ||
    args.notes != null

  if (!hasUpdates) {
    throw new Error('At least one editable shelter request field must be provided.')
  }

  const nextCategory =
    args.category != null
      ? requireValidCategory(args.category)
      : existing.category

  if (existing.quantityFulfilled > 0 && nextCategory !== existing.category) {
    throw new Error(
      'Cannot change item category after units have already been allocated.',
    )
  }

  const nextQuantityRequested =
    args.quantityRequested != null
      ? requirePositiveInteger(args.quantityRequested, 'quantityRequested', 10000)
      : existing.quantityRequested

  if (nextQuantityRequested < existing.quantityFulfilled) {
    throw new Error(
      `quantityRequested (${nextQuantityRequested}) cannot be less than already fulfilled units (${existing.quantityFulfilled}).`,
    )
  }

  let nextUrgency: ValidUrgencyLevel
  if (nextQuantityRequested <= existing.quantityFulfilled) {
    nextUrgency = 'fulfilled'
  } else if (args.urgency != null) {
    if (!(VALID_OPEN_URGENCIES as readonly string[]).includes(args.urgency)) {
      throw new Error(
        `Invalid urgency level: ${args.urgency}. Cannot mark fulfilled before requested units are met.`,
      )
    }
    nextUrgency = args.urgency
  } else {
    nextUrgency =
      existing.urgency === 'fulfilled' ? 'high' : existing.urgency
  }

  const nextNeededBy =
    args.neededBy != null
      ? requireNonEmptyText(args.neededBy, 'neededBy', 120)
      : existing.neededBy

  const nextNotes =
    args.notes != null
      ? requireNonEmptyText(args.notes, 'notes', 1000)
      : existing.notes

  const { nowIso } = createDeliveryTimestamp()

  const expressionValues: Record<string, unknown> = {
    ':category': nextCategory,
    ':qty': nextQuantityRequested,
    ':urgency': nextUrgency,
    ':neededBy': nextNeededBy,
    ':notes': nextNotes,
    ':now': nowIso,
    ':expectedFulfilled': existing.quantityFulfilled,
  }

  let updateExpression =
    'SET category = :category, quantityRequested = :qty, #urgency = :urgency, neededBy = :neededBy, notes = :notes, updatedAt = :now'

  if (authoritativeCoordSub) {
    updateExpression += ', shelterCoordinatorUserId = :coordSub'
    expressionValues[':coordSub'] = authoritativeCoordSub
  } else {
    updateExpression += ' REMOVE shelterCoordinatorUserId'
  }

  await executeTransactChunks(
    ddb,
    [
      {
        Update: {
          TableName: requestTable,
          Key: { id: existing.id },
          UpdateExpression: updateExpression,
          ConditionExpression:
            'attribute_exists(id) AND quantityFulfilled = :expectedFulfilled',
          ExpressionAttributeNames: { '#urgency': 'urgency' },
          ExpressionAttributeValues: expressionValues,
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'request',
            title: `Updated request for ${shelter.name}`,
            detail: `${nextQuantityRequested} ${nextCategory} (${nextUrgency}, needed ${nextNeededBy}).`,
            actorUserId: callerSub,
            relatedEntityId: existing.id,
            nowIso,
          }),
        },
      },
      buildShelterOwnershipFencingCheck(
        shelterTable,
        shelter.id,
        authoritativeCoordSub,
        expectedOwnershipVersion,
      ),
    ],
    25,
    'Shelter request update failed because fulfilled units or shelter coordinator ownership changed concurrently. Refresh and try again.',
  )

  return {
    success: true,
    requestId: existing.id,
    shelterId: shelter.id,
    shelterCoordinatorUserId: authoritativeCoordSub ?? null,
    quantityRequested: nextQuantityRequested,
    urgency: nextUrgency,
    message: `Updated shelter request ${existing.id} for ${shelter.name}.`,
  }
}

export const handler = async (
  event: AppSyncEvent<ReassignArgs | SubmitRequestArgs | EditRequestArgs>,
) => {
  const fieldName = resolveAppSyncFieldName(event)
  if (!fieldName) {
    throw new Error('Invalid AppSync event: resolver fieldName is missing.')
  }
  switch (fieldName) {
    case 'reassignShelterCoordinator':
      return handleReassignShelterCoordinator(
        event.arguments as ReassignArgs,
        event.identity,
      )
    case 'submitShelterRequest':
      return handleSubmitShelterRequest(
        event.arguments as SubmitRequestArgs,
        event.identity,
      )
    case 'editShelterRequest':
      return handleEditShelterRequest(
        event.arguments as EditRequestArgs,
        event.identity,
      )
    default:
      throw new Error(`Unsupported operation: ${fieldName}`)
  }
}
