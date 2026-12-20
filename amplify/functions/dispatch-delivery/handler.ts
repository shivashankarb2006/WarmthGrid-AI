import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb'
import { buildActivityLogItem } from '../shared/auditLog.js'
import { executeTransactChunks, type TransactItem } from '../shared/ddb.js'
import { createDeliveryTimestamp } from '../shared/deliveryTimestamp.js'
import { requireNonEmptyText } from '../shared/domainValidation.js'
import {
  getCallerGroups,
  getRequiredEnv,
  normalizeStoredSub,
  requireCallerSub,
  resolveAppSyncFieldName,
  type AppSyncIdentity,
} from '../shared/identity.js'
import { assertVolunteerCapacityFits } from '../shared/volunteerCapacity.js'

interface AssignArgs {
  deliveryId: string
  volunteerId: string
}

interface CompleteArgs {
  deliveryId: string
}

interface ManifestArgs {
  deliveryId: string
}

interface UnassignArgs {
  deliveryId: string
  reason?: string | null
}

interface SetVolunteerAvailabilityArgs {
  volunteerId: string
  availability: 'available' | 'off_duty' | 'on_delivery'
  vehicleType?: string | null
  maxUnitsCapacity?: number | null
}

interface AppSyncEvent<TArgs> {
  info?: { fieldName?: string }
  fieldName?: string
  arguments: TArgs
  identity?: AppSyncIdentity
}

interface DispatchResult {
  success: boolean
  deliveryId: string
  status: 'pending' | 'assigned' | 'completed'
  message: string
}

interface VolunteerStateResult {
  success: boolean
  volunteerId: string
  availability: 'available' | 'on_delivery' | 'off_duty'
  vehicleType: string
  maxUnitsCapacity: number
  message: string
}

interface DeliveryManifestOutput {
  deliveryId: string
  trackingCode: string
  status: 'pending' | 'assigned' | 'completed'
  category: string
  quantity: number
  distanceKm: number
  scheduledWindow: string
  updatedAtLabel: string
  notes: string | null
  pickupCentreId: string
  pickupCentreName: string
  pickupCentreDistrict: string
  pickupCentreAddress: string
  destinationShelterId: string
  destinationShelterName: string
  destinationDistrict: string
  destinationAddress: string
}

interface DeliveryItem {
  id: string
  trackingCode: string
  centreId: string
  shelterId: string
  category: string
  quantity: number
  volunteerId?: string
  assignedVolunteerUserId?: string
  status: 'pending' | 'assigned' | 'completed'
  distanceKm: number
  scheduledWindow: string
  updatedAtLabel: string
  notes?: string
}

interface VolunteerItem {
  id: string
  userId?: string
  name: string
  vehicleType: string
  maxUnitsCapacity: number
  availability: 'available' | 'on_delivery' | 'off_duty'
  activeDeliveryId?: string | null
}

interface CentreItem {
  id: string
  name: string
  district: string
  address: string
  capacityUsed: number
  capacityMax: number
}

interface ShelterDestinationItem {
  id: string
  name: string
  district: string
  address: string
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))

async function handleAssignVolunteer(
  args: AssignArgs,
  identity?: AppSyncIdentity,
): Promise<DispatchResult> {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isVolunteer = groups.includes('Volunteers')

  if (!isAdmin && !isVolunteer) {
    throw new Error(
      'Unauthorized: Only Admins or Volunteers can assign delivery tasks.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const deliveryId = requireNonEmptyText(args.deliveryId, 'deliveryId', 120)
  const volunteerId = requireNonEmptyText(args.volunteerId, 'volunteerId', 120)

  const deliveryTable = getRequiredEnv('DELIVERY_TABLE_NAME')
  const volunteerTable = getRequiredEnv('VOLUNTEER_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const [deliveryRes, volunteerRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: deliveryTable, Key: { id: deliveryId } })),
    ddb.send(new GetCommand({ TableName: volunteerTable, Key: { id: volunteerId } })),
  ])

  const delivery = deliveryRes.Item as DeliveryItem | undefined
  const volunteer = volunteerRes.Item as VolunteerItem | undefined

  if (!delivery || !volunteer) {
    throw new Error('Delivery task or volunteer profile not found.')
  }
  const volunteerSub = normalizeStoredSub(volunteer.userId)
  if (!isAdmin && (!volunteerSub || volunteerSub !== callerSub)) {
    throw new Error(
      'Unauthorized: Volunteers can only claim deliveries for their own profile.',
    )
  }
  if (delivery.status !== 'pending' || delivery.volunteerId) {
    throw new Error('Delivery is already assigned or completed.')
  }
  if (volunteer.availability !== 'available' || volunteer.activeDeliveryId) {
    throw new Error('Volunteer is not currently available for assignment.')
  }

  const validatedVehicle = assertVolunteerCapacityFits(
    volunteer.vehicleType,
    volunteer.maxUnitsCapacity,
    delivery.quantity,
  )

  const { nowIso, updatedAtLabel } = createDeliveryTimestamp()
  const deliveryExpressionValues: Record<string, unknown> = {
    ':volId': volunteer.id,
    ':assigned': 'assigned',
    ':pending': 'pending',
    ':volMaxCap': volunteer.maxUnitsCapacity,
    ':window': 'Assigned · Ready for pickup',
    ':now': nowIso,
    ':updatedAtLabel': updatedAtLabel,
  }
  let deliveryUpdateExpression =
    'SET volunteerId = :volId, #status = :assigned, scheduledWindow = :window, updatedAt = :now, updatedAtLabel = :updatedAtLabel'
  if (volunteerSub) {
    deliveryUpdateExpression += ', assignedVolunteerUserId = :volUserId'
    deliveryExpressionValues[':volUserId'] = volunteerSub
  } else {
    deliveryUpdateExpression += ' REMOVE assignedVolunteerUserId'
  }

  await executeTransactChunks(
    ddb,
    [
      {
        Update: {
          TableName: deliveryTable,
          Key: { id: delivery.id },
          UpdateExpression: deliveryUpdateExpression,
          ConditionExpression:
            '#status = :pending AND attribute_not_exists(volunteerId) AND #quantity <= :volMaxCap',
          ExpressionAttributeNames: {
            '#status': 'status',
            '#quantity': 'quantity',
          },
          ExpressionAttributeValues: deliveryExpressionValues,
        },
      },
      {
        Update: {
          TableName: volunteerTable,
          Key: { id: volunteer.id },
          UpdateExpression:
            'SET availability = :onDelivery, activeDeliveryId = :delId, updatedAt = :now',
          ConditionExpression: volunteerSub
            ? 'availability = :available AND vehicleType = :expectedVehicle AND maxUnitsCapacity >= :delQty AND userId = :expectedVolSub AND (attribute_not_exists(activeDeliveryId) OR attribute_type(activeDeliveryId, :nullType))'
            : 'availability = :available AND vehicleType = :expectedVehicle AND maxUnitsCapacity >= :delQty AND (attribute_not_exists(userId) OR attribute_type(userId, :nullType)) AND (attribute_not_exists(activeDeliveryId) OR attribute_type(activeDeliveryId, :nullType))',
          ExpressionAttributeValues: {
            ':onDelivery': 'on_delivery',
            ':available': 'available',
            ':expectedVehicle': validatedVehicle,
            ':delQty': delivery.quantity,
            ':nullType': 'NULL',
            ':delId': delivery.id,
            ':now': nowIso,
            ...(volunteerSub ? { ':expectedVolSub': volunteerSub } : {}),
          },
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'delivery',
            title: `${volunteer.name} assigned to ${delivery.trackingCode}`,
            detail: `${delivery.quantity} ${delivery.category} queued for pickup.`,
            actorUserId: callerSub,
            relatedEntityId: delivery.id,
            nowIso,
          }),
        },
      },
    ],
    25,
    'Delivery assignment failed because the delivery task or volunteer availability/capacity changed concurrently. Refresh and try again.',
  )

  return {
    success: true,
    deliveryId: delivery.id,
    status: 'assigned',
    message: `Assigned ${volunteer.name} to delivery ${delivery.trackingCode}.`,
  }
}

async function handleCompleteDelivery(
  args: CompleteArgs,
  identity?: AppSyncIdentity,
): Promise<DispatchResult> {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isVolunteer = groups.includes('Volunteers')

  if (!isAdmin && !isVolunteer) {
    throw new Error(
      'Unauthorized: Only Admins or the assigned Volunteer can complete deliveries.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const deliveryId = requireNonEmptyText(args.deliveryId, 'deliveryId', 120)

  const deliveryTable = getRequiredEnv('DELIVERY_TABLE_NAME')
  const volunteerTable = getRequiredEnv('VOLUNTEER_TABLE_NAME')
  const centreTable = getRequiredEnv('COLLECTION_CENTRE_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const deliveryRes = await ddb.send(
    new GetCommand({ TableName: deliveryTable, Key: { id: deliveryId } }),
  )
  const delivery = deliveryRes.Item as DeliveryItem | undefined

  if (!delivery) {
    throw new Error('Delivery task not found.')
  }
  if (delivery.status !== 'assigned') {
    throw new Error('Only assigned deliveries can be marked completed.')
  }
  const assignedVolunteerSub = normalizeStoredSub(
    delivery.assignedVolunteerUserId,
  )
  if (!isAdmin) {
    if (!assignedVolunteerSub || assignedVolunteerSub !== callerSub) {
      throw new Error(
        'Unauthorized: Volunteers can only complete deliveries assigned to them.',
      )
    }
  }

  const linkedVolunteerId = delivery.volunteerId?.trim()
  if (!linkedVolunteerId) {
    throw new Error(
      'Assigned delivery is missing its linked volunteer profile.',
    )
  }

  const [centreRes, volunteerRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: centreTable, Key: { id: delivery.centreId } })),
    ddb.send(new GetCommand({ TableName: volunteerTable, Key: { id: linkedVolunteerId } })),
  ])
  const centre = centreRes.Item as CentreItem | undefined
  const volunteer = volunteerRes.Item as VolunteerItem | undefined

  if (!centre) {
    throw new Error('Associated collection centre was not found.')
  }

  const volunteerSub = normalizeStoredSub(volunteer?.userId)
  if (!isAdmin) {
    if (!volunteerSub || volunteerSub !== callerSub) {
      throw new Error(
        'Unauthorized: Volunteer profile userId does not match caller identity.',
      )
    }
  }
  if (assignedVolunteerSub && volunteerSub && assignedVolunteerSub !== volunteerSub) {
    throw new Error(
      'Delivery assignedVolunteerUserId does not match assigned volunteer userId.',
    )
  }

  if (
    !volunteer ||
    volunteer.availability !== 'on_delivery' ||
    typeof volunteer.activeDeliveryId !== 'string' ||
    volunteer.activeDeliveryId.trim() !== delivery.id
  ) {
    throw new Error(
      'Volunteer is not actively assigned to this delivery task.',
    )
  }

  if (centre.capacityUsed < delivery.quantity) {
    throw new Error(
      `Collection centre ${centre.id} capacityUsed (${centre.capacityUsed}) is less than delivery quantity (${delivery.quantity}); reconcile inventory before completing delivery.`,
    )
  }

  const { nowIso, updatedAtLabel } = createDeliveryTimestamp()
  const nextUsed = centre.capacityUsed - delivery.quantity
  const nextStatus =
    nextUsed / Math.max(1, centre.capacityMax) >= 0.85
      ? 'near_capacity'
      : 'open'

  const deliveryCondValues: Record<string, unknown> = {
    ':completed': 'completed',
    ':assigned': 'assigned',
    ':volId': linkedVolunteerId,
    ':now': nowIso,
    ':updatedAtLabel': updatedAtLabel,
    ':notes': 'Delivery confirmed in WarmthGrid AI.',
  }
  let deliveryCondition = '#status = :assigned AND volunteerId = :volId'
  const expectedAssignedSub = !isAdmin ? callerSub : assignedVolunteerSub
  if (expectedAssignedSub) {
    deliveryCondition += ' AND assignedVolunteerUserId = :expectedAssignedSub'
    deliveryCondValues[':expectedAssignedSub'] = expectedAssignedSub
  } else {
    deliveryCondition +=
      ' AND (attribute_not_exists(assignedVolunteerUserId) OR attribute_type(assignedVolunteerUserId, :nullType) OR assignedVolunteerUserId = :empty)'
    deliveryCondValues[':nullType'] = 'NULL'
    deliveryCondValues[':empty'] = ''
  }

  const volunteerCondValues: Record<string, unknown> = {
    ':available': 'available',
    ':onDelivery': 'on_delivery',
    ':expectedDelId': delivery.id,
    ':zero': 0,
    ':one': 1,
    ':now': nowIso,
  }
  let volunteerCondition =
    'attribute_exists(id) AND availability = :onDelivery AND activeDeliveryId = :expectedDelId'
  const expectedVolSub = !isAdmin ? callerSub : volunteerSub
  if (expectedVolSub) {
    volunteerCondition += ' AND userId = :expectedVolSub'
    volunteerCondValues[':expectedVolSub'] = expectedVolSub
  }

  const transactItems: TransactItem[] = [
    {
      Update: {
        TableName: deliveryTable,
        Key: { id: delivery.id },
        UpdateExpression:
          'SET #status = :completed, updatedAt = :now, updatedAtLabel = :updatedAtLabel, notes = :notes',
        ConditionExpression: deliveryCondition,
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: deliveryCondValues,
      },
    },
    {
      Put: {
        TableName: activityTable,
        Item: buildActivityLogItem({
          type: 'delivery',
          title: `Delivery ${delivery.trackingCode} marked completed`,
          detail: `${delivery.quantity} ${delivery.category} confirmed delivered.`,
          actorUserId: callerSub,
          relatedEntityId: delivery.id,
          nowIso,
        }),
      },
    },
    {
      Update: {
        TableName: volunteerTable,
        Key: { id: volunteer.id },
        UpdateExpression:
          'SET availability = :available, completedDeliveries = if_not_exists(completedDeliveries, :zero) + :one, updatedAt = :now REMOVE activeDeliveryId',
        ConditionExpression: volunteerCondition,
        ExpressionAttributeValues: volunteerCondValues,
      },
    },
    {
      Update: {
        TableName: centreTable,
        Key: { id: centre.id },
        UpdateExpression:
          'SET capacityUsed = :used, #status = :status, updatedAt = :now',
        ConditionExpression:
          'attribute_exists(id) AND capacityUsed = :expectedUsed AND capacityUsed >= :delQty AND capacityMax = :expectedMax',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':expectedUsed': centre.capacityUsed,
          ':expectedMax': centre.capacityMax,
          ':delQty': delivery.quantity,
          ':used': nextUsed,
          ':status': nextStatus,
          ':now': nowIso,
        },
      },
    },
  ]

  await executeTransactChunks(
    ddb,
    transactItems,
    25,
    'Delivery completion failed because the delivery, volunteer assignment, or collection centre capacity changed concurrently. Refresh and try again.',
  )

  return {
    success: true,
    deliveryId: delivery.id,
    status: 'completed',
    message: `Delivery ${delivery.trackingCode} marked completed.`,
  }
}

async function handleGetMyAssignedDeliveryManifest(
  args: ManifestArgs,
  identity?: AppSyncIdentity,
): Promise<DeliveryManifestOutput> {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Volunteers')) {
    throw new Error(
      'Unauthorized: Only authenticated Volunteers can access assigned delivery manifests.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const deliveryId = requireNonEmptyText(args.deliveryId, 'deliveryId', 120)

  const deliveryTable = getRequiredEnv('DELIVERY_TABLE_NAME')
  const volunteerTable = getRequiredEnv('VOLUNTEER_TABLE_NAME')
  const shelterTable = getRequiredEnv('SHELTER_TABLE_NAME')
  const centreTable = getRequiredEnv('COLLECTION_CENTRE_TABLE_NAME')

  const deliveryRes = await ddb.send(
    new GetCommand({ TableName: deliveryTable, Key: { id: deliveryId } }),
  )
  const delivery = deliveryRes.Item as DeliveryItem | undefined
  if (!delivery) {
    throw new Error(
      'Unauthorized: Delivery manifest is unavailable or not assigned to your volunteer account.',
    )
  }

  if (delivery.status !== 'assigned') {
    throw new Error(
      'Unauthorized: Delivery manifest is only available for actively assigned deliveries.',
    )
  }

  const assignedSub = normalizeStoredSub(delivery.assignedVolunteerUserId)
  if (!assignedSub || assignedSub !== callerSub) {
    throw new Error(
      'Unauthorized: You may only access delivery manifests assigned to your volunteer profile.',
    )
  }

  const volunteerId = delivery.volunteerId?.trim()
  if (!volunteerId) {
    throw new Error(
      'Unauthorized: Delivery manifest requires an active volunteer assignment.',
    )
  }

  const volRes = await ddb.send(
    new GetCommand({
      TableName: volunteerTable,
      Key: { id: volunteerId },
    }),
  )
  const volunteer = volRes.Item as VolunteerItem | undefined
  const volunteerSub = normalizeStoredSub(volunteer?.userId)
  if (!volunteer || !volunteerSub || volunteerSub !== callerSub) {
    throw new Error(
      'Unauthorized: Volunteer profile ownership mismatch for delivery manifest.',
    )
  }
  if (
    volunteer.availability !== 'on_delivery' ||
    typeof volunteer.activeDeliveryId !== 'string' ||
    volunteer.activeDeliveryId.trim() !== delivery.id
  ) {
    throw new Error(
      'Unauthorized: Delivery manifest is stale, unassigned, or has been reassigned.',
    )
  }

  const [shelterRes, centreRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: shelterTable, Key: { id: delivery.shelterId } })),
    ddb.send(new GetCommand({ TableName: centreTable, Key: { id: delivery.centreId } })),
  ])

  const shelter = shelterRes.Item as ShelterDestinationItem | undefined
  const centre = centreRes.Item as CentreItem | undefined
  if (!shelter || !centre) {
    throw new Error(
      'Pickup collection centre or destination shelter record was not found.',
    )
  }

  return {
    deliveryId: delivery.id,
    trackingCode: delivery.trackingCode,
    status: delivery.status,
    category: delivery.category,
    quantity: delivery.quantity,
    distanceKm: delivery.distanceKm,
    scheduledWindow: delivery.scheduledWindow,
    updatedAtLabel: delivery.updatedAtLabel,
    notes: delivery.notes ?? null,
    pickupCentreId: centre.id,
    pickupCentreName: centre.name,
    pickupCentreDistrict: centre.district,
    pickupCentreAddress: centre.address,
    destinationShelterId: shelter.id,
    destinationShelterName: shelter.name,
    destinationDistrict: shelter.district,
    destinationAddress: shelter.address,
  }
}

async function handleUnassignDeliveryVolunteer(
  args: UnassignArgs,
  identity?: AppSyncIdentity,
): Promise<DispatchResult> {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins')) {
    throw new Error(
      'Unauthorized: Only Admins can unassign a volunteer from an active delivery.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const deliveryId = requireNonEmptyText(args.deliveryId, 'deliveryId', 120)
  const reason = args.reason?.trim()
    ? requireNonEmptyText(args.reason, 'reason', 300)
    : 'Volunteer assignment released by Admin'

  const deliveryTable = getRequiredEnv('DELIVERY_TABLE_NAME')
  const volunteerTable = getRequiredEnv('VOLUNTEER_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const delRes = await ddb.send(
    new GetCommand({ TableName: deliveryTable, Key: { id: deliveryId } }),
  )
  const delivery = delRes.Item as DeliveryItem | undefined
  if (!delivery) {
    throw new Error('Delivery task not found.')
  }
  if (delivery.status !== 'assigned' || !delivery.volunteerId?.trim()) {
    throw new Error('Only actively assigned deliveries can be unassigned.')
  }

  const volunteerId = delivery.volunteerId.trim()
  const volRes = await ddb.send(
    new GetCommand({ TableName: volunteerTable, Key: { id: volunteerId } }),
  )
  const volunteer = volRes.Item as VolunteerItem | undefined
  if (
    !volunteer ||
    volunteer.availability !== 'on_delivery' ||
    volunteer.activeDeliveryId !== delivery.id
  ) {
    throw new Error(
      'Volunteer record is not actively locked to this delivery.',
    )
  }

  const { nowIso, updatedAtLabel } = createDeliveryTimestamp()

  await executeTransactChunks(
    ddb,
    [
      {
        Update: {
          TableName: deliveryTable,
          Key: { id: delivery.id },
          UpdateExpression:
            'SET #status = :pending, scheduledWindow = :window, updatedAt = :now, updatedAtLabel = :updatedAtLabel, notes = :notes REMOVE volunteerId, assignedVolunteerUserId',
          ConditionExpression: '#status = :assigned AND volunteerId = :volId',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':pending': 'pending',
            ':assigned': 'assigned',
            ':volId': volunteer.id,
            ':window': 'Pending volunteer dispatch',
            ':now': nowIso,
            ':updatedAtLabel': updatedAtLabel,
            ':notes': reason,
          },
        },
      },
      {
        Update: {
          TableName: volunteerTable,
          Key: { id: volunteer.id },
          UpdateExpression:
            'SET availability = :available, updatedAt = :now REMOVE activeDeliveryId',
          ConditionExpression:
            'attribute_exists(id) AND availability = :onDelivery AND activeDeliveryId = :delId',
          ExpressionAttributeValues: {
            ':available': 'available',
            ':onDelivery': 'on_delivery',
            ':delId': delivery.id,
            ':now': nowIso,
          },
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'delivery',
            title: `${volunteer.name} unassigned from ${delivery.trackingCode}`,
            detail: reason,
            actorUserId: callerSub,
            relatedEntityId: delivery.id,
            nowIso,
          }),
        },
      },
    ],
    25,
    'Delivery unassignment conflicted with a concurrent completion or reassignment. Refresh and try again.',
  )

  return {
    success: true,
    deliveryId: delivery.id,
    status: 'pending',
    message: `Released ${volunteer.name} from delivery ${delivery.trackingCode}.`,
  }
}

async function handleSetVolunteerAvailability(
  args: SetVolunteerAvailabilityArgs,
  identity?: AppSyncIdentity,
): Promise<VolunteerStateResult> {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isVolunteer = groups.includes('Volunteers')

  if (!isAdmin && !isVolunteer) {
    throw new Error(
      'Unauthorized: Only Admins or Volunteers can update volunteer availability.',
    )
  }

  if (args.availability !== 'available' && args.availability !== 'off_duty') {
    throw new Error(
      'Direct availability transitions can only set available or off_duty; on_delivery requires assignVolunteerToDelivery.',
    )
  }

  if (
    !isAdmin &&
    (args.vehicleType != null || args.maxUnitsCapacity != null)
  ) {
    throw new Error(
      'Unauthorized: Only Admins can update volunteer vehicleType or maxUnitsCapacity.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const volunteerId = requireNonEmptyText(args.volunteerId, 'volunteerId', 120)
  const volunteerTable = getRequiredEnv('VOLUNTEER_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const volRes = await ddb.send(
    new GetCommand({ TableName: volunteerTable, Key: { id: volunteerId } }),
  )
  const volunteer = volRes.Item as VolunteerItem | undefined
  if (!volunteer) {
    throw new Error('Volunteer profile not found.')
  }

  const volunteerSub = normalizeStoredSub(volunteer.userId)
  if (!isAdmin && (!volunteerSub || volunteerSub !== callerSub)) {
    throw new Error(
      'Unauthorized: Volunteers can only update availability for their own profile.',
    )
  }

  if (
    volunteer.availability === 'on_delivery' ||
    (volunteer.activeDeliveryId != null &&
      String(volunteer.activeDeliveryId).trim().length > 0)
  ) {
    throw new Error(
      'Cannot modify availability or capacity while volunteer is on an active delivery.',
    )
  }

  const nextVehicleRaw = args.vehicleType?.trim() || volunteer.vehicleType
  const nextMaxCapacity =
    args.maxUnitsCapacity != null
      ? args.maxUnitsCapacity
      : volunteer.maxUnitsCapacity
  const validatedVehicle = assertVolunteerCapacityFits(
    nextVehicleRaw,
    nextMaxCapacity,
    1,
  )

  const { nowIso } = createDeliveryTimestamp()

  await executeTransactChunks(
    ddb,
    [
      {
        Update: {
          TableName: volunteerTable,
          Key: { id: volunteer.id },
          UpdateExpression:
            'SET availability = :nextAvail, vehicleType = :vehicleType, maxUnitsCapacity = :maxCap, updatedAt = :now',
          ConditionExpression:
            'attribute_exists(id) AND availability <> :onDelivery AND (attribute_not_exists(activeDeliveryId) OR attribute_type(activeDeliveryId, :nullType))',
          ExpressionAttributeValues: {
            ':nextAvail': args.availability,
            ':vehicleType': validatedVehicle,
            ':maxCap': nextMaxCapacity,
            ':onDelivery': 'on_delivery',
            ':nullType': 'NULL',
            ':now': nowIso,
          },
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'delivery',
            title: `${volunteer.name} marked ${args.availability}`,
            detail: `Vehicle ${validatedVehicle} (max ${nextMaxCapacity} units).`,
            actorUserId: callerSub,
            relatedEntityId: volunteer.id,
            nowIso,
          }),
        },
      },
    ],
    25,
    'Volunteer availability update conflicted with a concurrent delivery assignment. Refresh and try again.',
  )

  return {
    success: true,
    volunteerId: volunteer.id,
    availability: args.availability,
    vehicleType: validatedVehicle,
    maxUnitsCapacity: nextMaxCapacity,
    message: `Updated ${volunteer.name} availability to ${args.availability}.`,
  }
}

export const handler = async (
  event: AppSyncEvent<
    | AssignArgs
    | CompleteArgs
    | ManifestArgs
    | UnassignArgs
    | SetVolunteerAvailabilityArgs
  >,
): Promise<DispatchResult | DeliveryManifestOutput | VolunteerStateResult> => {
  const fieldName = resolveAppSyncFieldName(event)
  if (!fieldName) {
    throw new Error('Invalid AppSync event: resolver fieldName is missing.')
  }
  switch (fieldName) {
    case 'assignVolunteerToDelivery':
      return handleAssignVolunteer(
        event.arguments as AssignArgs,
        event.identity,
      )
    case 'completeDelivery':
      return handleCompleteDelivery(
        event.arguments as CompleteArgs,
        event.identity,
      )
    case 'getMyAssignedDeliveryManifest':
      return handleGetMyAssignedDeliveryManifest(
        event.arguments as ManifestArgs,
        event.identity,
      )
    case 'unassignDeliveryVolunteer':
      return handleUnassignDeliveryVolunteer(
        event.arguments as UnassignArgs,
        event.identity,
      )
    case 'setVolunteerAvailability':
      return handleSetVolunteerAvailability(
        event.arguments as SetVolunteerAvailabilityArgs,
        event.identity,
      )
    default:
      throw new Error(`Unsupported operation: ${fieldName}`)
  }
}
