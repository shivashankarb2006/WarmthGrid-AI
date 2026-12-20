import { randomUUID } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb'
import { buildActivityLogItem } from '../shared/auditLog.js'
import {
  encodeBoundCursor,
  executeTransactChunks,
  parseBoundCursor,
  requireActiveUserWithRole,
  type BoundCursorScope,
} from '../shared/ddb.js'
import { createDeliveryTimestamp } from '../shared/deliveryTimestamp.js'
import {
  formatDonorDisplayLabel,
  requireNonEmptyText,
  requirePositiveInteger,
  requireValidCategory,
  VALID_DONOR_TYPES,
  VALID_ITEM_CATEGORIES,
  VALID_ITEM_CONDITIONS,
  type ValidDonorType,
  type ValidItemCondition,
} from '../shared/domainValidation.js'
import {
  getCallerGroups,
  getRequiredEnv,
  normalizeStoredSub,
  requireCallerSub,
  resolveAppSyncFieldName,
  type AppSyncIdentity,
} from '../shared/identity.js'
import { tryWriteNotification } from '../shared/notifications.js'

export const VALID_DONATION_STATUSES = [
  'registered',
  'inspected',
  'available',
  'allocated',
  'depleted',
  'cancelled',
] as const
export type ValidDonationStatus = (typeof VALID_DONATION_STATUSES)[number]

export const VALID_DONATION_UNITS = [
  'units',
  'coats',
  'blankets',
  'sets',
  'kits',
  'pairs',
  'bags',
  'boxes',
] as const

interface RegisterDonationArgs {
  donorName: string
  donorType: ValidDonorType
  category: string
  itemLabel: string
  quantityTotal: number
  condition: ValidItemCondition
  sizeSummary: string
  centreId: string
  notes?: string | null
  donorUserId?: string | null
  unit?: string | null
  dropoffDetails?: string | null
}

interface CancelDonationArgs {
  donationId: string
  reason?: string | null
}

interface AdminUpdateDonationStatusArgs {
  donationId: string
  status: ValidDonationStatus
  notes?: string | null
}

interface ListOperationalDonationsArgs {
  centreId?: string | null
  category?: string | null
  onlyAvailable?: boolean | null
  limit?: number | null
  nextToken?: string | null
}

interface AppSyncEvent<TArgs> {
  info?: { fieldName?: string }
  fieldName?: string
  arguments: TArgs
  identity?: AppSyncIdentity
}

interface CentreRecord {
  id: string
  name: string
  capacityUsed: number
  capacityMax: number
}

interface DonationDbRecord {
  id: string
  donorUserId?: string
  donorName: string
  donorDisplayLabel?: string
  donorType: ValidDonorType
  category: string
  itemLabel: string
  quantityTotal: number
  quantityAvailable: number
  condition: ValidItemCondition
  sizeSummary: string
  centreId: string
  loggedAt: string
  status?: ValidDonationStatus
  unit?: string
  dropoffDetails?: string
  cancelledAt?: string
  cancellationReason?: string
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))

async function resolveDonorIdentity(
  isAdmin: boolean,
  callerSub: string,
  suppliedDonorSub: string | null | undefined,
  userTable: string,
): Promise<string> {
  const normalizedSupplied = normalizeStoredSub(suppliedDonorSub)

  if (!isAdmin) {
    if (normalizedSupplied && normalizedSupplied !== callerSub) {
      throw new Error(
        'Unauthorized: Donors can only register donations under their own identity.',
      )
    }
    return callerSub
  }

  if (!normalizedSupplied) {
    return callerSub
  }

  await requireActiveUserWithRole(
    ddb,
    userTable,
    normalizedSupplied,
    'donor',
    'donorUserId',
  )

  return normalizedSupplied
}

async function handleRegisterDonation(
  args: RegisterDonationArgs,
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isDonor = groups.includes('Donors')

  if (!isAdmin && !isDonor) {
    throw new Error(
      'Unauthorized: Only Admins or Donors can register donations.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const userTable = getRequiredEnv('USER_TABLE_NAME')
  const centreTable = getRequiredEnv('COLLECTION_CENTRE_TABLE_NAME')
  const donationTable = getRequiredEnv('DONATION_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  if (!(VALID_DONOR_TYPES as readonly string[]).includes(args.donorType)) {
    throw new Error(`Invalid donor type: ${args.donorType}`)
  }
  if (!(VALID_ITEM_CONDITIONS as readonly string[]).includes(args.condition)) {
    throw new Error(`Invalid item condition: ${args.condition}`)
  }

  const donorName = requireNonEmptyText(args.donorName, 'donorName', 160)
  const category = requireValidCategory(args.category)
  const itemLabel = requireNonEmptyText(args.itemLabel, 'itemLabel', 200)
  const quantityTotal = requirePositiveInteger(
    args.quantityTotal,
    'quantityTotal',
    10000,
  )
  const sizeSummary = requireNonEmptyText(args.sizeSummary, 'sizeSummary', 120)
  const centreId = requireNonEmptyText(args.centreId, 'centreId', 120)
  const notes = args.notes?.trim()
    ? requireNonEmptyText(args.notes, 'notes', 1000)
    : undefined
  const rawUnit = args.unit?.trim().toLowerCase() || 'units'
  if (!(VALID_DONATION_UNITS as readonly string[]).includes(rawUnit)) {
    throw new Error(`Invalid donation unit: ${args.unit}`)
  }
  const dropoffDetails = args.dropoffDetails?.trim()
    ? requireNonEmptyText(args.dropoffDetails, 'dropoffDetails', 500)
    : undefined

  const effectiveDonorSub = await resolveDonorIdentity(
    isAdmin,
    callerSub,
    args.donorUserId,
    userTable,
  )

  const centreRes = await ddb.send(
    new GetCommand({ TableName: centreTable, Key: { id: centreId } }),
  )
  const centre = centreRes.Item as CentreRecord | undefined
  if (!centre) {
    throw new Error('Selected collection centre was not found.')
  }

  const nextUsed = centre.capacityUsed + quantityTotal
  if (nextUsed > centre.capacityMax) {
    throw new Error(
      `Collection centre ${centre.name} lacks remaining capacity (${centre.capacityMax - centre.capacityUsed} available, ${quantityTotal} requested).`,
    )
  }
  const nextCentreStatus =
    nextUsed / Math.max(1, centre.capacityMax) >= 0.85
      ? 'near_capacity'
      : 'open'

  const donationId = `don-${randomUUID()}`
  const { nowIso, updatedAtLabel } = createDeliveryTimestamp()
  const donorDisplayLabel = formatDonorDisplayLabel(args.donorType, donorName)

  await executeTransactChunks(
    ddb,
    [
      {
        Put: {
          TableName: donationTable,
          ConditionExpression: 'attribute_not_exists(id)',
          Item: {
            id: donationId,
            __typename: 'Donation',
            donorUserId: effectiveDonorSub,
            donorName,
            donorDisplayLabel,
            donorType: args.donorType,
            category,
            itemLabel,
            quantityTotal,
            quantityAvailable: quantityTotal,
            condition: args.condition,
            sizeSummary,
            centreId: centre.id,
            loggedAt: updatedAtLabel,
            status: 'available',
            unit: rawUnit,
            ...(dropoffDetails ? { dropoffDetails } : {}),
            ...(notes ? { notes } : {}),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        },
      },
      {
        Update: {
          TableName: centreTable,
          Key: { id: centre.id },
          UpdateExpression:
            'SET capacityUsed = :nextUsed, #status = :nextStatus, updatedAt = :now',
          ConditionExpression:
            'attribute_exists(id) AND capacityUsed = :expectedUsed AND capacityMax = :expectedMax AND capacityMax >= :nextUsed',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':expectedUsed': centre.capacityUsed,
            ':expectedMax': centre.capacityMax,
            ':nextUsed': nextUsed,
            ':nextStatus': nextCentreStatus,
            ':now': nowIso,
          },
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'donation',
            title: `${quantityTotal} ${category} registered`,
            detail: `${donorDisplayLabel} · ${centre.name}`,
            actorUserId: callerSub,
            relatedEntityId: donationId,
            nowIso,
          }),
        },
      },
    ],
    25,
    'Donation registration failed because collection centre capacity changed concurrently. Refresh and try again.',
  )

  await tryWriteNotification(ddb, {
    recipientUserId: effectiveDonorSub,
    type: 'donation_registered',
    title: 'Donation registered',
    message: `Your donation of ${quantityTotal} ${rawUnit} (${category}) at ${centre.name} is registered.`,
    linkPath: '/donations?tab=tracking',
    dedupeKey: `notif-donation-registered-${donationId}`,
    relatedEntityId: donationId,
    emailStatus: 'skipped_unconfigured',
    nowIso,
  })

  return {
    success: true,
    donationId,
    centreId: centre.id,
    donorDisplayLabel,
    quantityTotal,
    message: `Registered ${quantityTotal} ${category} at ${centre.name}.`,
  }
}

async function handleCancelMyDonation(
  args: CancelDonationArgs,
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isDonor = groups.includes('Donors')
  if (!isAdmin && !isDonor) {
    throw new Error('Unauthorized: Only Donors or Admins can cancel donations.')
  }
  const callerSub = requireCallerSub(identity)
  const donationId = requireNonEmptyText(args.donationId, 'donationId', 120)
  const reason = args.reason?.trim()
    ? requireNonEmptyText(args.reason, 'reason', 500)
    : 'Cancelled before allocation'

  const donationTable = getRequiredEnv('DONATION_TABLE_NAME')
  const centreTable = getRequiredEnv('COLLECTION_CENTRE_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const donRes = await ddb.send(new GetCommand({ TableName: donationTable, Key: { id: donationId } }))
  const donation = donRes.Item as DonationDbRecord | undefined
  if (!donation) {
    throw new Error('Donation record was not found.')
  }
  if (!isAdmin && donation.donorUserId !== callerSub) {
    throw new Error('Unauthorized: You may cancel only your own donations.')
  }
  if (donation.status === 'cancelled') {
    throw new Error('This donation is already cancelled.')
  }
  if (donation.quantityAvailable !== donation.quantityTotal) {
    throw new Error('Donations that have already been partially or fully allocated cannot be cancelled.')
  }

  const centreRes = await ddb.send(new GetCommand({ TableName: centreTable, Key: { id: donation.centreId } }))
  const centre = centreRes.Item as CentreRecord | undefined
  if (!centre) {
    throw new Error('Associated collection centre was not found.')
  }

  if (centre.capacityUsed < donation.quantityTotal) {
    throw new Error('Collection centre capacity count is out of sync; contact an administrator to reconcile before cancelling.')
  }
  const nextUsed = centre.capacityUsed - donation.quantityTotal
  const nextCentreStatus = nextUsed / Math.max(1, centre.capacityMax) >= 0.85 ? 'near_capacity' : 'open'
  const nowIso = new Date().toISOString()

  await executeTransactChunks(
    ddb,
    [
      {
        Update: {
          TableName: donationTable,
          Key: { id: donationId },
          UpdateExpression:
            'SET #status = :cancelled, quantityAvailable = :zero, cancelledAt = :now, cancellationReason = :reason, updatedAt = :now',
          ConditionExpression:
            'attribute_exists(id) AND quantityAvailable = :expectedAvail AND (attribute_not_exists(#status) OR #status <> :cancelled)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':cancelled': 'cancelled',
            ':zero': 0,
            ':expectedAvail': donation.quantityTotal,
            ':reason': reason,
            ':now': nowIso,
          },
        },
      },
      {
        Update: {
          TableName: centreTable,
          Key: { id: centre.id },
          UpdateExpression: 'SET capacityUsed = :nextUsed, #status = :nextStatus, updatedAt = :now',
          ConditionExpression: 'attribute_exists(id) AND capacityUsed = :expectedUsed AND capacityUsed >= :releaseQty AND capacityMax = :expectedMax',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':expectedUsed': centre.capacityUsed,
            ':releaseQty': donation.quantityTotal,
            ':expectedMax': centre.capacityMax,
            ':nextUsed': nextUsed,
            ':nextStatus': nextCentreStatus,
            ':now': nowIso,
          },
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'donation',
            title: `Donation cancelled (${donation.category})`,
            detail: `${donation.quantityTotal} units released from ${centre.name}.`,
            actorUserId: callerSub,
            relatedEntityId: donationId,
            nowIso,
          }),
        },
      },
    ],
    25,
    'Donation cancellation failed because the donation or collection centre changed concurrently.',
  )

  if (donation.donorUserId) {
    await tryWriteNotification(ddb, {
      recipientUserId: donation.donorUserId,
      type: 'donation_status_changed',
      title: 'Donation cancelled',
      message: `Your donation (${donation.itemLabel}) has been cancelled.`,
      linkPath: '/donations?tab=history',
      dedupeKey: `notif-donation-cancelled-${donationId}`,
      relatedEntityId: donationId,
      emailStatus: 'skipped_unconfigured',
      nowIso,
    })
  }

  return {
    success: true,
    donationId,
    status: 'cancelled',
    message: `Cancelled donation ${donationId} and released ${donation.quantityTotal} units at ${centre.name}.`,
  }
}

async function handleAdminUpdateDonationStatus(
  args: AdminUpdateDonationStatusArgs,
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins')) {
    throw new Error('Unauthorized: Only Admins can update donation status.')
  }
  const callerSub = requireCallerSub(identity)
  const donationId = requireNonEmptyText(args.donationId, 'donationId', 120)
  if (!(VALID_DONATION_STATUSES as readonly string[]).includes(args.status)) {
    throw new Error(`Invalid donation status: ${args.status}`)
  }
  if (args.status === 'cancelled') {
    return handleCancelMyDonation({ donationId, reason: args.notes ?? 'Cancelled by administrator' }, identity)
  }

  const donationTable = getRequiredEnv('DONATION_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')
  const donRes = await ddb.send(new GetCommand({ TableName: donationTable, Key: { id: donationId } }))
  const donation = donRes.Item as DonationDbRecord | undefined
  if (!donation) {
    throw new Error('Donation record was not found.')
  }
  const currentStatus = donation.status ?? 'available'
  if (currentStatus === 'cancelled') {
    throw new Error('Cancelled donations cannot be reopened or modified.')
  }
  if (args.status === 'available' && donation.quantityAvailable <= 0) {
    throw new Error('Cannot mark a donation with 0 available units as available.')
  }
  if (args.status === 'depleted' && donation.quantityAvailable > 0) {
    throw new Error('Cannot mark a donation with remaining available units as depleted.')
  }
  const ALLOWED_STATUS_TRANSITIONS: Record<string, readonly string[]> = {
    registered: ['registered', 'inspected', 'available'],
    inspected: ['inspected', 'available'],
    available: ['inspected', 'available', 'allocated', 'depleted'],
    allocated: ['allocated', 'available', 'depleted'],
    depleted: ['depleted'],
  }
  const allowedNext = ALLOWED_STATUS_TRANSITIONS[currentStatus] ?? ['available']
  if (!allowedNext.includes(args.status)) {
    throw new Error(`Invalid donation status transition from "${currentStatus}" to "${args.status}".`)
  }

  const nowIso = new Date().toISOString()
  if (args.notes?.trim()) {
    requireNonEmptyText(args.notes, 'notes', 500)
  }
  const statusCond = donation.status
    ? 'attribute_exists(id) AND quantityAvailable = :expectedAvail AND #status = :expectedStatus'
    : 'attribute_exists(id) AND quantityAvailable = :expectedAvail AND attribute_not_exists(#status)'
  await executeTransactChunks(ddb, [
    {
      Update: {
        TableName: donationTable,
        Key: { id: donationId },
        UpdateExpression: 'SET #status = :status, updatedAt = :now',
        ConditionExpression: statusCond,
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':status': args.status,
          ':expectedAvail': donation.quantityAvailable,
          ...(donation.status ? { ':expectedStatus': donation.status } : {}),
          ':now': nowIso,
        },
      },
    },
    {
      Put: {
        TableName: activityTable,
        Item: buildActivityLogItem({
          type: 'donation',
          title: `Donation marked ${args.status}`,
          detail: `${donation.itemLabel} status updated by administrator.`,
          actorUserId: callerSub,
          relatedEntityId: donationId,
          nowIso,
        }),
      },
    },
  ])

  if (donation.donorUserId) {
    await tryWriteNotification(ddb, {
      recipientUserId: donation.donorUserId,
      type: 'donation_status_changed',
      title: `Donation status: ${args.status}`,
      message: `Your donation (${donation.itemLabel}) is now marked ${args.status}.`,
      linkPath: '/donations?tab=tracking',
      dedupeKey: `notif-donation-status-${donationId}-${args.status}-${nowIso}`,
      relatedEntityId: donationId,
      emailStatus: 'skipped_unconfigured',
      nowIso,
    })
  }

  return {
    success: true,
    donationId,
    status: args.status,
    message: `Updated donation ${donationId} status to ${args.status}.`,
  }
}

const OPERATIONAL_DONATION_PROJECTION =
  'id, donorDisplayLabel, donorType, category, itemLabel, quantityTotal, quantityAvailable, #cond, sizeSummary, centreId, loggedAt, #st, #unit'

async function collectSingleIndexPage(
  inputBase: Omit<QueryCommandInput, 'Limit' | 'ExclusiveStartKey'>,
  limit: number,
  initialStartKey: Record<string, unknown> | undefined,
): Promise<{
  items: DonationDbRecord[]
  nextKey: Record<string, unknown> | undefined
}> {
  const collected: DonationDbRecord[] = []
  let exclusiveStartKey = initialStartKey

  while (collected.length < limit) {
    const remaining = limit - collected.length
    const res = await ddb.send(
      new QueryCommand({
        ...inputBase,
        Limit: remaining,
        ExclusiveStartKey: exclusiveStartKey,
      }),
    )
    const batch = (res.Items ?? []) as DonationDbRecord[]
    if (batch.length > 0) {
      collected.push(...batch)
    }
    exclusiveStartKey = res.LastEvaluatedKey as
      | Record<string, unknown>
      | undefined
    if (!exclusiveStartKey) {
      break
    }
  }

  return {
    items: collected,
    nextKey: exclusiveStartKey,
  }
}

async function handleListOperationalDonations(
  args: ListOperationalDonationsArgs,
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins') && !groups.includes('ShelterCoordinators')) {
    throw new Error(
      'Unauthorized: Only Admins or ShelterCoordinators can query operational donation inventory.',
    )
  }

  requireCallerSub(identity)
  const donationTable = getRequiredEnv('DONATION_TABLE_NAME')

  const limit =
    args.limit != null
      ? requirePositiveInteger(args.limit, 'limit', 100)
      : 50

  const centreId = args.centreId?.trim() || undefined
  const category = args.category?.trim()
    ? requireValidCategory(args.category)
    : undefined
  const onlyAvailable = Boolean(args.onlyAvailable)

  let rawItems: DonationDbRecord[] = []
  let nextToken: string | null

  if (centreId) {
    const scope: BoundCursorScope = {
      operation: 'listOperationalDonations',
      indexName: 'byCentre',
      partitionKey: 'centreId',
      partitionValue: category ? `${centreId}#${category}` : centreId,
      onlyAvailable,
    }
    const cursor = parseBoundCursor(args.nextToken, scope)

    const keyExpr = onlyAvailable
      ? 'centreId = :centreId AND quantityAvailable > :zero'
      : 'centreId = :centreId'
    const exprValues: Record<string, unknown> = {
      ':centreId': centreId,
      ...(onlyAvailable ? { ':zero': 0 } : {}),
      ...(category ? { ':category': category } : {}),
    }

    const page = await collectSingleIndexPage(
      {
        TableName: donationTable,
        IndexName: 'byCentre',
        KeyConditionExpression: keyExpr,
        ExpressionAttributeNames: { '#cond': 'condition', '#st': 'status', '#unit': 'unit' },
        ExpressionAttributeValues: exprValues,
        ProjectionExpression: OPERATIONAL_DONATION_PROJECTION,
        ...(category ? { FilterExpression: 'category = :category' } : {}),
      },
      limit,
      cursor?.eks,
    )
    rawItems = page.items
    nextToken = encodeBoundCursor(scope, page.nextKey)
  } else if (category) {
    const scope: BoundCursorScope = {
      operation: 'listOperationalDonations',
      indexName: 'byCategory',
      partitionKey: 'category',
      partitionValue: category,
      onlyAvailable,
    }
    const cursor = parseBoundCursor(args.nextToken, scope)

    const page = await collectSingleIndexPage(
      {
        TableName: donationTable,
        IndexName: 'byCategory',
        KeyConditionExpression: onlyAvailable
          ? 'category = :category AND quantityAvailable > :zero'
          : 'category = :category',
        ExpressionAttributeNames: { '#cond': 'condition', '#st': 'status', '#unit': 'unit' },
        ExpressionAttributeValues: {
          ':category': category,
          ...(onlyAvailable ? { ':zero': 0 } : {}),
        },
        ProjectionExpression: OPERATIONAL_DONATION_PROJECTION,
      },
      limit,
      cursor?.eks,
    )
    rawItems = page.items
    nextToken = encodeBoundCursor(scope, page.nextKey)
  } else {
    // Replace global ScanCommand with deterministic bounded byCategory GSI fan-out.
    const scope: BoundCursorScope = {
      operation: 'listOperationalDonations',
      indexName: 'byCategoryFanout',
      partitionKey: 'category',
      partitionValue: null,
      onlyAvailable,
    }
    const cursor = parseBoundCursor(args.nextToken, scope, {
      allowCategoryIdx: true,
      maxCategoryIdx: VALID_ITEM_CATEGORIES.length - 1,
    })

    let catIdx = cursor?.categoryIdx ?? 0
    let currentEks = cursor?.eks
    let nextCatIdx: number | undefined
    let nextEks: Record<string, unknown> | undefined

    while (
      rawItems.length < limit &&
      catIdx < VALID_ITEM_CATEGORIES.length
    ) {
      const cat = VALID_ITEM_CATEGORIES[catIdx]
      const remaining = limit - rawItems.length
      const page = await collectSingleIndexPage(
        {
          TableName: donationTable,
          IndexName: 'byCategory',
          KeyConditionExpression: onlyAvailable
            ? 'category = :category AND quantityAvailable > :zero'
            : 'category = :category',
          ExpressionAttributeNames: { '#cond': 'condition', '#st': 'status', '#unit': 'unit' },
          ExpressionAttributeValues: {
            ':category': cat,
            ...(onlyAvailable ? { ':zero': 0 } : {}),
          },
          ProjectionExpression: OPERATIONAL_DONATION_PROJECTION,
        },
        remaining,
        currentEks,
      )
      if (page.items.length > 0) {
        rawItems.push(...page.items)
      }
      if (page.nextKey) {
        nextCatIdx = catIdx
        nextEks = page.nextKey
        break
      }
      catIdx += 1
      currentEks = undefined
      if (rawItems.length >= limit && catIdx < VALID_ITEM_CATEGORIES.length) {
        nextCatIdx = catIdx
        nextEks = undefined
        break
      }
    }

    nextToken =
      nextCatIdx !== undefined
        ? encodeBoundCursor(scope, nextEks, nextCatIdx)
        : null
  }

  return {
    items: rawItems.map((item) => ({
      id: item.id,
      donorDisplayLabel:
        item.donorType === 'Individual'
          ? 'Individual Donor'
          : item.donorDisplayLabel ||
            (item.donorType === 'Corporate'
              ? 'Corporate Partner'
              : 'Community Drive'),
      donorType: item.donorType,
      category: item.category,
      itemLabel: item.itemLabel,
      quantityTotal: item.quantityTotal,
      quantityAvailable: item.quantityAvailable,
      condition: item.condition,
      sizeSummary: item.sizeSummary,
      centreId: item.centreId,
      loggedAt: item.loggedAt,
      status:
        item.status ??
        (item.quantityAvailable <= 0
          ? 'depleted'
          : item.quantityAvailable < item.quantityTotal
            ? 'allocated'
            : 'available'),
      unit: item.unit ?? 'units',
    })),
    nextToken,
  }
}

export const handler = async (
  event: AppSyncEvent<
    | RegisterDonationArgs
    | ListOperationalDonationsArgs
    | CancelDonationArgs
    | AdminUpdateDonationStatusArgs
  >,
) => {
  const fieldName = resolveAppSyncFieldName(event)
  if (!fieldName) {
    throw new Error('Invalid AppSync event: resolver fieldName is missing.')
  }
  if (!event.arguments || typeof event.arguments !== 'object') {
    throw new Error(`Invalid AppSync event: ${fieldName} arguments are missing.`)
  }

  switch (fieldName) {
    case 'registerDonation':
      return handleRegisterDonation(
        event.arguments as RegisterDonationArgs,
        event.identity,
      )
    case 'listOperationalDonations':
      return handleListOperationalDonations(
        event.arguments as ListOperationalDonationsArgs,
        event.identity,
      )
    case 'cancelMyDonation':
      return handleCancelMyDonation(
        event.arguments as CancelDonationArgs,
        event.identity,
      )
    case 'adminUpdateDonationStatus':
      return handleAdminUpdateDonationStatus(
        event.arguments as AdminUpdateDonationStatusArgs,
        event.identity,
      )
    default:
      throw new Error(`Unsupported operation: ${fieldName}`)
  }
}
