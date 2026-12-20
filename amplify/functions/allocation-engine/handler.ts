import { randomInt, randomUUID } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb'
import {
  scoreAllocationCandidates,
  scoreAllocationPair,
  type CentreRecord,
  type DonationRecord,
  type ScoredRecommendation,
  type ShelterRecord,
  type ShelterRequestRecord,
} from './scoring.js'
import { buildActivityLogItem } from '../shared/auditLog.js'
import {
  assertShelterNotReassigning,
  buildShelterOwnershipFencingCheck,
  executeTransactChunks,
  queryAll,
  readOwnershipVersion,
} from '../shared/ddb.js'
import { createDeliveryTimestamp } from '../shared/deliveryTimestamp.js'
import {
  requireNonEmptyText,
  requirePositiveInteger,
  VALID_OPEN_URGENCIES,
} from '../shared/domainValidation.js'
import {
  getCallerGroups,
  getRequiredEnv,
  normalizeStoredSub,
  requireCallerSub,
  resolveAppSyncFieldName,
  type AppSyncIdentity,
} from '../shared/identity.js'

interface GenerateArgs {
  shelterId?: string
}

interface StageArgs {
  requestId: string
  donationId: string
  units?: number
}

interface AppSyncEvent<TArgs> {
  info?: { fieldName?: string }
  fieldName?: string
  arguments: TArgs
  identity?: AppSyncIdentity
}

interface StageAllocationResult {
  success: boolean
  allocationId: string
  deliveryId: string
  trackingCode: string
  message: string
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))

async function handleGenerateRecommendations(
  args: GenerateArgs,
  identity?: AppSyncIdentity,
): Promise<ScoredRecommendation[]> {
  const groups = getCallerGroups(identity)
  const isAdmin = groups.includes('Admins')
  const isCoordinator = groups.includes('ShelterCoordinators')

  if (!isAdmin && !isCoordinator) {
    throw new Error(
      'Unauthorized: Only Admins or ShelterCoordinators may generate allocation previews.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const requestedShelterId = args.shelterId?.trim() || undefined

  const requestTable = getRequiredEnv('SHELTER_REQUEST_TABLE_NAME')
  const donationTable = getRequiredEnv('DONATION_TABLE_NAME')
  const shelterTable = getRequiredEnv('SHELTER_TABLE_NAME')
  const centreTable = getRequiredEnv('COLLECTION_CENTRE_TABLE_NAME')
  const allocationTable = getRequiredEnv('ALLOCATION_TABLE_NAME')

  let shelters: Array<ShelterRecord & { coordinatorUserId?: string }>
  let openRequests: ShelterRequestRecord[]
  let allocationRecords: Array<{ id: string; status: 'suggested' | 'approved' | 'dismissed' }>

  if (!isAdmin && isCoordinator) {
    const ownShelters = await queryAll<
      ShelterRecord & { coordinatorUserId?: string }
    >(ddb, {
      TableName: shelterTable,
      IndexName: 'byCoordinator',
      KeyConditionExpression: 'coordinatorUserId = :coordSub',
      ExpressionAttributeNames: { '#name': 'name' },
      ExpressionAttributeValues: { ':coordSub': callerSub },
      ProjectionExpression: 'id, #name, district, overnightTempC, coordinatorUserId',
    })

    if (requestedShelterId) {
      const matchedShelter = ownShelters.find(
        (s) => s.id === requestedShelterId,
      )
      if (!matchedShelter) {
        throw new Error(
          'Unauthorized: ShelterCoordinators can only view allocation recommendations for their assigned shelters.',
        )
      }
      shelters = [matchedShelter]
    } else {
      shelters = ownShelters
    }

    if (shelters.length === 0) {
      return []
    }

    const [reqBatches, allocBatches] = await Promise.all([
      Promise.all(
        shelters.map((s) =>
          queryAll<ShelterRequestRecord>(ddb, {
            TableName: requestTable,
            IndexName: 'byShelter',
            KeyConditionExpression: 'shelterId = :shelterId',
            FilterExpression:
              '#urgency <> :fulfilled AND quantityRequested > quantityFulfilled',
            ExpressionAttributeNames: { '#urgency': 'urgency' },
            ExpressionAttributeValues: {
              ':shelterId': s.id,
              ':fulfilled': 'fulfilled',
            },
            ProjectionExpression:
              'id, shelterId, category, quantityRequested, quantityFulfilled, #urgency',
          }),
        ),
      ),
      Promise.all(
        shelters.map((s) =>
          queryAll<{
            id: string
            status: 'suggested' | 'approved' | 'dismissed'
          }>(ddb, {
            TableName: allocationTable,
            IndexName: 'byShelter',
            KeyConditionExpression: 'shelterId = :shelterId',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':shelterId': s.id },
            ProjectionExpression: 'id, #status',
          }),
        ),
      ),
    ])

    openRequests = reqBatches.flat()
    allocationRecords = allocBatches.flat()
  } else if (requestedShelterId) {
    const [shelterRes, reqs, allocs] = await Promise.all([
      ddb.send(
        new GetCommand({
          TableName: shelterTable,
          Key: { id: requestedShelterId },
          ExpressionAttributeNames: { '#name': 'name' },
          ProjectionExpression: 'id, #name, district, overnightTempC',
        }),
      ),
      queryAll<ShelterRequestRecord>(ddb, {
        TableName: requestTable,
        IndexName: 'byShelter',
        KeyConditionExpression: 'shelterId = :shelterId',
        FilterExpression:
          '#urgency <> :fulfilled AND quantityRequested > quantityFulfilled',
        ExpressionAttributeNames: { '#urgency': 'urgency' },
        ExpressionAttributeValues: {
          ':shelterId': requestedShelterId,
          ':fulfilled': 'fulfilled',
        },
        ProjectionExpression:
          'id, shelterId, category, quantityRequested, quantityFulfilled, #urgency',
      }),
      queryAll<{
        id: string
        status: 'suggested' | 'approved' | 'dismissed'
      }>(ddb, {
        TableName: allocationTable,
        IndexName: 'byShelter',
        KeyConditionExpression: 'shelterId = :shelterId',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':shelterId': requestedShelterId },
        ProjectionExpression: 'id, #status',
      }),
    ])

    if (!shelterRes.Item) {
      return []
    }
    shelters = [shelterRes.Item as ShelterRecord]
    openRequests = reqs
    allocationRecords = allocs
  } else {
    const reqBatches = await Promise.all(
      VALID_OPEN_URGENCIES.map((urgency) =>
        queryAll<ShelterRequestRecord>(ddb, {
          TableName: requestTable,
          IndexName: 'byUrgency',
          KeyConditionExpression: '#urgency = :urgency',
          FilterExpression: 'quantityRequested > quantityFulfilled',
          ExpressionAttributeNames: { '#urgency': 'urgency' },
          ExpressionAttributeValues: { ':urgency': urgency },
          ProjectionExpression:
            'id, shelterId, category, quantityRequested, quantityFulfilled, #urgency',
        }),
      ),
    )
    openRequests = reqBatches.flat()

    if (openRequests.length === 0) {
      return []
    }

    const uniqueShelterIds = [...new Set(openRequests.map((r) => r.shelterId))]
    const uniqueRequestIds = openRequests.map((r) => r.id)

    const [shelterResults, allocBatches] = await Promise.all([
      Promise.all(
        uniqueShelterIds.map((id) =>
          ddb.send(
            new GetCommand({
              TableName: shelterTable,
              Key: { id },
              ExpressionAttributeNames: { '#name': 'name' },
              ProjectionExpression: 'id, #name, district, overnightTempC',
            }),
          ),
        ),
      ),
      Promise.all(
        uniqueRequestIds.map((requestId) =>
          queryAll<{
            id: string
            status: 'suggested' | 'approved' | 'dismissed'
          }>(ddb, {
            TableName: allocationTable,
            IndexName: 'byRequest',
            KeyConditionExpression: 'requestId = :requestId',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':requestId': requestId },
            ProjectionExpression: 'id, #status',
          }),
        ),
      ),
    ])

    shelters = shelterResults
      .map((res) => res.Item as ShelterRecord | undefined)
      .filter((s): s is ShelterRecord => Boolean(s))
    allocationRecords = allocBatches.flat()
  }

  if (openRequests.length === 0 || shelters.length === 0) {
    return []
  }

  const neededCategories = [...new Set(openRequests.map((r) => r.category))]
  const donationBatches = await Promise.all(
    neededCategories.map((category) =>
      queryAll<DonationRecord>(ddb, {
        TableName: donationTable,
        IndexName: 'byCategory',
        KeyConditionExpression:
          'category = :category AND quantityAvailable > :zero',
        ExpressionAttributeValues: { ':category': category, ':zero': 0 },
        ProjectionExpression: 'id, centreId, category, quantityAvailable',
      }),
    ),
  )
  const donations = donationBatches.flat()

  if (donations.length === 0) {
    return []
  }

  const uniqueCentreIds = [...new Set(donations.map((d) => d.centreId))]
  const centreResults = await Promise.all(
    uniqueCentreIds.map((id) =>
      ddb.send(
        new GetCommand({
          TableName: centreTable,
          Key: { id },
          ExpressionAttributeNames: { '#name': 'name' },
          ProjectionExpression: 'id, #name, district',
        }),
      ),
    ),
  )
  const centres = centreResults
    .map((res) => res.Item as CentreRecord | undefined)
    .filter((c): c is CentreRecord => Boolean(c))

  const existingStatuses: Record<string, 'suggested' | 'approved' | 'dismissed'> =
    {}
  for (const alloc of allocationRecords) {
    existingStatuses[alloc.id] = alloc.status
  }

  return scoreAllocationCandidates(
    openRequests,
    donations,
    shelters,
    centres,
    existingStatuses,
  )
}

async function handleStageAllocation(
  args: StageArgs,
  identity?: AppSyncIdentity,
): Promise<StageAllocationResult> {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins')) {
    throw new Error(
      'Unauthorized: Only Admins can stage allocations into deliveries.',
    )
  }

  const callerSub = requireCallerSub(identity)
  const requestId = requireNonEmptyText(args.requestId, 'requestId', 120)
  const donationId = requireNonEmptyText(args.donationId, 'donationId', 120)

  const donationTable = getRequiredEnv('DONATION_TABLE_NAME')
  const requestTable = getRequiredEnv('SHELTER_REQUEST_TABLE_NAME')
  const shelterTable = getRequiredEnv('SHELTER_TABLE_NAME')
  const centreTable = getRequiredEnv('COLLECTION_CENTRE_TABLE_NAME')
  const allocationTable = getRequiredEnv('ALLOCATION_TABLE_NAME')
  const deliveryTable = getRequiredEnv('DELIVERY_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  const [donationRes, requestRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: donationTable, Key: { id: donationId } })),
    ddb.send(new GetCommand({ TableName: requestTable, Key: { id: requestId } })),
  ])

  const donation = donationRes.Item as DonationRecord | undefined
  const request = requestRes.Item as ShelterRequestRecord | undefined

  if (!donation || !request) {
    throw new Error('Donation batch or shelter request was not found.')
  }
  const donationStatus = (donation as DonationRecord & { status?: string }).status
  if (
    donationStatus &&
    donationStatus !== 'available' &&
    donationStatus !== 'allocated'
  ) {
    throw new Error(
      `Donation batch cannot be allocated while its status is "${donationStatus}".`,
    )
  }
  if (donation.category !== request.category) {
    throw new Error(
      `Category mismatch: donation is ${donation.category} but request asks for ${request.category}.`,
    )
  }
  if (request.urgency === 'fulfilled') {
    throw new Error('This shelter request is already fulfilled.')
  }

  const remainingNeed = request.quantityRequested - request.quantityFulfilled
  if (remainingNeed <= 0 || donation.quantityAvailable <= 0) {
    throw new Error('Insufficient remaining demand or donation stock.')
  }

  const requestedUnits =
    args.units !== undefined && args.units !== null
      ? requirePositiveInteger(args.units, 'units', 10000)
      : Math.min(remainingNeed, donation.quantityAvailable)

  if (
    requestedUnits > remainingNeed ||
    requestedUnits > donation.quantityAvailable
  ) {
    throw new Error(
      `Requested allocation (${requestedUnits}) exceeds available stock (${donation.quantityAvailable}) or remaining need (${remainingNeed}).`,
    )
  }

  const [shelterRes, centreRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: shelterTable, Key: { id: request.shelterId } })),
    ddb.send(new GetCommand({ TableName: centreTable, Key: { id: donation.centreId } })),
  ])

  const shelter = shelterRes.Item as
    | (ShelterRecord & {
        coordinatorUserId?: string
        ownershipVersion?: number | null
        reassignmentInProgress?: boolean | null
      })
    | undefined
  const centre = centreRes.Item as CentreRecord | undefined
  if (!shelter || !centre) {
    throw new Error('Associated shelter or collection centre not found.')
  }
  assertShelterNotReassigning(shelter)

  const expectedOwnershipVersion = readOwnershipVersion(shelter.ownershipVersion)
  let shelterCoordinatorUserId: string | undefined
  try {
    shelterCoordinatorUserId = normalizeStoredSub(shelter.coordinatorUserId)
  } catch (err) {
    throw new Error(
      'Invalid shelter coordinator identity format: expected bare Cognito sub.',
      { cause: err },
    )
  }

  const scored = scoreAllocationPair(request, donation, shelter, centre)
  const allocationId = `rec-${request.id}-${donation.id}`
  const deliveryId = `del-${randomUUID()}`
  const trackingCode = `WG-${randomInt(1000, 10000)}-${randomUUID().slice(0, 4).toUpperCase()}`
  const { nowIso, updatedAtLabel } = createDeliveryTimestamp()
  const nextAvailable = donation.quantityAvailable - requestedUnits
  const nextDonationStatus = nextAvailable === 0 ? 'depleted' : 'allocated'
  const nextFulfilled = request.quantityFulfilled + requestedUnits
  const nextUrgency =
    nextFulfilled >= request.quantityRequested ? 'fulfilled' : request.urgency

  await executeTransactChunks(
    ddb,
    [
      {
        Update: {
          TableName: donationTable,
          Key: { id: donation.id },
          UpdateExpression:
            'SET quantityAvailable = quantityAvailable - :units, #status = :nextDonationStatus, updatedAt = :now',
          ConditionExpression:
            'attribute_exists(id) AND quantityAvailable >= :units AND (attribute_not_exists(#status) OR #status IN (:statusAvailable, :statusAllocated))',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':units': requestedUnits,
            ':nextDonationStatus': nextDonationStatus,
            ':statusAvailable': 'available',
            ':statusAllocated': 'allocated',
            ':now': nowIso,
          },
        },
      },
      {
        Update: {
          TableName: requestTable,
          Key: { id: request.id },
          UpdateExpression:
            'SET quantityFulfilled = quantityFulfilled + :units, #urgency = :urgency, updatedAt = :now',
          ConditionExpression:
            'attribute_exists(id) AND quantityFulfilled = :expectedFulfilled AND quantityRequested >= :nextFulfilled AND #urgency <> :fulfilled',
          ExpressionAttributeNames: {
            '#urgency': 'urgency',
          },
          ExpressionAttributeValues: {
            ':units': requestedUnits,
            ':expectedFulfilled': request.quantityFulfilled,
            ':nextFulfilled': nextFulfilled,
            ':fulfilled': 'fulfilled',
            ':urgency': nextUrgency,
            ':now': nowIso,
          },
        },
      },
      {
        Put: {
          TableName: deliveryTable,
          ConditionExpression: 'attribute_not_exists(id)',
          Item: {
            id: deliveryId,
            __typename: 'Delivery',
            trackingCode,
            centreId: centre.id,
            shelterId: shelter.id,
            ...(shelterCoordinatorUserId ? { shelterCoordinatorUserId } : {}),
            requestId: request.id,
            allocationId,
            category: request.category,
            quantity: requestedUnits,
            status: 'pending',
            distanceKm: scored.distanceKm,
            scheduledWindow: 'Pending volunteer dispatch',
            updatedAtLabel,
            updatedAt: nowIso,
            createdAt: nowIso,
            notes: 'Staged atomically via Smart Allocation engine.',
          },
        },
      },
      {
        Put: {
          TableName: allocationTable,
          ConditionExpression:
            'attribute_not_exists(id) OR #status = :suggested',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':suggested': 'suggested' },
          Item: {
            id: allocationId,
            __typename: 'Allocation',
            requestId: request.id,
            shelterId: shelter.id,
            ...(shelterCoordinatorUserId ? { shelterCoordinatorUserId } : {}),
            donationId: donation.id,
            centreId: centre.id,
            category: request.category,
            recommendedUnits: requestedUnits,
            distanceKm: scored.distanceKm,
            priorityScore: scored.priorityScore,
            urgencyWeight: scored.urgencyWeight,
            proximityScore: scored.proximityScore,
            inventoryFit: scored.inventoryFit,
            weatherExposure: scored.weatherExposure,
            rationale: scored.rationale,
            status: 'approved',
            approvedByUserId: callerSub,
            deliveryId,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        },
      },
      {
        Put: {
          TableName: activityTable,
          Item: buildActivityLogItem({
            type: 'allocation',
            title: `Allocation staged (${trackingCode}) for ${shelter.name}`,
            detail: `${requestedUnits} ${request.category} reserved from ${centre.name}.`,
            actorUserId: callerSub,
            relatedEntityId: deliveryId,
            nowIso,
          }),
        },
      },
      buildShelterOwnershipFencingCheck(
        shelterTable,
        shelter.id,
        shelterCoordinatorUserId,
        expectedOwnershipVersion,
      ),
    ],
    25,
    'Allocation staging failed because the donation batch, shelter request, allocation state, or shelter coordinator lock changed concurrently. Refresh and try again.',
  )

  return {
    success: true,
    allocationId,
    deliveryId,
    trackingCode,
    message: `Staged ${requestedUnits} ${request.category} for ${shelter.name}.`,
  }
}

export const handler = async (
  event: AppSyncEvent<GenerateArgs | StageArgs>,
): Promise<ScoredRecommendation[] | StageAllocationResult> => {
  const fieldName = resolveAppSyncFieldName(event)
  if (!fieldName) {
    throw new Error('Invalid AppSync event: resolver fieldName is missing.')
  }
  switch (fieldName) {
    case 'generateAllocationRecommendations':
      return handleGenerateRecommendations(
        event.arguments as GenerateArgs,
        event.identity,
      )
    case 'stageAllocation':
      return handleStageAllocation(event.arguments as StageArgs, event.identity)
    default:
      throw new Error(`Unsupported operation: ${fieldName}`)
  }
}
