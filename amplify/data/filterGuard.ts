import { isResolvableObject } from 'aws-cdk-lib'
import { MappingTemplate, type AppsyncFunction } from 'aws-cdk-lib/aws-appsync'
import type { AmplifyData } from '@aws-amplify/data-construct'

export interface FilterGuardPolicy {
  readonly id: string
  readonly name: string
  readonly blockedFields: readonly string[]
  readonly targetResolvers: ReadonlyArray<{
    readonly typeName: string
    readonly fieldName: string
  }>
}

export const RESTRICTED_FILTER_POLICIES: readonly FilterGuardPolicy[] = [
  {
    id: 'CollectionCentreFilterGuardFn',
    name: 'CollectionCentreRestrictedFilterGuard',
    blockedFields: ['adminUserId'],
    targetResolvers: [
      { typeName: 'Query', fieldName: 'listCollectionCentres' },
      { typeName: 'Query', fieldName: 'listCollectionCentreByDistrict' },
      { typeName: 'Query', fieldName: 'listCollectionCentreByStatus' },
    ],
  },
  {
    id: 'DonationFilterGuardFn',
    name: 'DonationRestrictedFilterGuard',
    blockedFields: ['donorUserId', 'notes'],
    targetResolvers: [
      { typeName: 'Query', fieldName: 'listDonations' },
      { typeName: 'Query', fieldName: 'listDonationByCategory' },
      { typeName: 'Query', fieldName: 'listDonationByCentreId' },
      { typeName: 'Query', fieldName: 'listDonationByDonorUserId' },
      { typeName: 'CollectionCentre', fieldName: 'donations' },
    ],
  },
  {
    id: 'ShelterFilterGuardFn',
    name: 'ShelterRestrictedFilterGuard',
    blockedFields: [
      'reassignmentTargetCoordinatorUserId',
      'reassignmentLockToken',
      'reassignmentActorUserId',
      'reassignmentFailedAt',
      'reassignmentFailureReason',
    ],
    targetResolvers: [
      { typeName: 'Query', fieldName: 'listShelters' },
      { typeName: 'Query', fieldName: 'listShelterByDistrict' },
      { typeName: 'Query', fieldName: 'listShelterByCoordinatorUserId' },
    ],
  },
  {
    id: 'ShelterRequestFilterGuardFn',
    name: 'ShelterRequestRestrictedFilterGuard',
    blockedFields: ['createdByUserId'],
    targetResolvers: [
      { typeName: 'Query', fieldName: 'listShelterRequests' },
      { typeName: 'Query', fieldName: 'listShelterRequestByShelterId' },
      { typeName: 'Query', fieldName: 'listShelterRequestByUrgency' },
      { typeName: 'Query', fieldName: 'listShelterRequestByCategory' },
      {
        typeName: 'Query',
        fieldName: 'listShelterRequestByShelterCoordinatorUserId',
      },
      { typeName: 'Shelter', fieldName: 'requests' },
    ],
  },
  {
    id: 'AllocationFilterGuardFn',
    name: 'AllocationRestrictedFilterGuard',
    blockedFields: ['approvedByUserId'],
    targetResolvers: [
      { typeName: 'Query', fieldName: 'listAllocations' },
      { typeName: 'Query', fieldName: 'listAllocationByStatus' },
      { typeName: 'Query', fieldName: 'listAllocationByRequestId' },
      { typeName: 'Query', fieldName: 'listAllocationByShelterId' },
      {
        typeName: 'Query',
        fieldName: 'listAllocationByShelterCoordinatorUserId',
      },
      { typeName: 'Donation', fieldName: 'allocations' },
      { typeName: 'ShelterRequest', fieldName: 'allocations' },
    ],
  },
  {
    id: 'DeliveryFilterGuardFn',
    name: 'DeliveryRestrictedFilterGuard',
    blockedFields: ['assignedVolunteerUserId', 'shelterCoordinatorUserId'],
    targetResolvers: [
      { typeName: 'Query', fieldName: 'listDeliveries' },
      { typeName: 'Query', fieldName: 'listDeliveryByStatus' },
      { typeName: 'Query', fieldName: 'listDeliveryByVolunteerId' },
      { typeName: 'Query', fieldName: 'listDeliveryByShelterId' },
      { typeName: 'Query', fieldName: 'listDeliveryByTrackingCode' },
      {
        typeName: 'Query',
        fieldName: 'listDeliveryByShelterCoordinatorUserId',
      },
      { typeName: 'CollectionCentre', fieldName: 'deliveries' },
      { typeName: 'Shelter', fieldName: 'deliveries' },
      { typeName: 'ShelterRequest', fieldName: 'deliveries' },
      { typeName: 'Volunteer', fieldName: 'deliveries' },
    ],
  },
]

export const RESTRICTED_MUTATION_INPUT_POLICIES: readonly FilterGuardPolicy[] = [
  {
    id: 'ShelterCreateLockGuardFn',
    name: 'ShelterCreateLockGuard',
    blockedFields: [
      'ownershipVersion',
      'reassignmentInProgress',
      'reassignmentTargetCoordinatorUserId',
      'reassignmentLockToken',
      'reassignmentStartedAt',
      'reassignmentActorUserId',
      'reassignmentFailedAt',
      'reassignmentFailureReason',
      'lastReassignedAt',
    ],
    targetResolvers: [{ typeName: 'Mutation', fieldName: 'createShelter' }],
  },
  {
    id: 'ShelterOwnershipMutationGuardFn',
    name: 'ShelterOwnershipMutationGuard',
    blockedFields: [
      'coordinatorUserId',
      'ownershipVersion',
      'reassignmentInProgress',
      'reassignmentTargetCoordinatorUserId',
      'reassignmentLockToken',
      'reassignmentStartedAt',
      'reassignmentActorUserId',
      'reassignmentFailedAt',
      'reassignmentFailureReason',
      'lastReassignedAt',
    ],
    targetResolvers: [{ typeName: 'Mutation', fieldName: 'updateShelter' }],
  },
  {
    id: 'AllocationOwnershipMutationGuardFn',
    name: 'AllocationOwnershipMutationGuard',
    blockedFields: [
      'shelterCoordinatorUserId',
      'approvedByUserId',
      'deliveryId',
      'requestId',
      'donationId',
      'shelterId',
      'centreId',
      'recommendedUnits',
      'status',
    ],
    targetResolvers: [{ typeName: 'Mutation', fieldName: 'updateAllocation' }],
  },
  {
    id: 'DeliveryOwnershipMutationGuardFn',
    name: 'DeliveryOwnershipMutationGuard',
    blockedFields: [
      'shelterCoordinatorUserId',
      'status',
      'volunteerId',
      'assignedVolunteerUserId',
      'centreId',
      'shelterId',
      'requestId',
      'allocationId',
      'quantity',
      'trackingCode',
      'category',
    ],
    targetResolvers: [{ typeName: 'Mutation', fieldName: 'updateDelivery' }],
  },
  {
    id: 'VolunteerStateMutationGuardFn',
    name: 'VolunteerStateMutationGuard',
    blockedFields: [
      'userId',
      'availability',
      'activeDeliveryId',
      'completedDeliveries',
      'vehicleType',
      'maxUnitsCapacity',
    ],
    targetResolvers: [{ typeName: 'Mutation', fieldName: 'updateVolunteer' }],
  },
  {
    id: 'DonationStateMutationGuardFn',
    name: 'DonationStateMutationGuard',
    blockedFields: [
      'donorUserId',
      'quantityTotal',
      'quantityAvailable',
      'status',
      'centreId',
      'category',
    ],
    targetResolvers: [{ typeName: 'Mutation', fieldName: 'updateDonation' }],
  },
]

function buildServiceIamCheckVtl(flagVarName: string): string {
  return `#set( ${flagVarName} = false )
#if( $util.authType() == "IAM Authorization" )
  #if( $util.isNull($ctx.identity.cognitoIdentityPoolId) && $util.isNull($ctx.identity.cognitoIdentityId) )
    #set( ${flagVarName} = true )
  #else
    $util.unauthorized()
  #end
#end`
}

/**
 * Generates an AppSync VTL request template that blocks direct updates or null-clears on protected workflow/ownership fields.
 */
export function buildMutationInputGuardVtl(
  blockedFields: readonly string[],
): string {
  const checks = blockedFields
    .map(
      (field) =>
        `  #if( $ctx.args.input.containsKey("${field}") )
    $util.error("Unauthorized: Field ${field} must be managed through the trusted workflow mutation.", "Unauthorized")
  #end`,
    )
    .join('\n')

  return `## [Start] WarmthGrid Immutable Field Mutation Guard **
${buildServiceIamCheckVtl('$wgIsServiceIam')}
#if( !$wgIsServiceIam && !$util.isNull($ctx.args.input) )
${checks}
#end
$util.toJson({"version":"2018-05-29","payload":{}})
## [End] WarmthGrid Immutable Field Mutation Guard **`
}

/**
 * Generates an AppSync VTL request template that rejects non-Admin queries filtering on restricted fields.
 */
export function buildFilterGuardVtl(blockedFields: readonly string[]): string {
  const checks = blockedFields
    .map(
      (field) =>
        `  #if( $wgFilterJson.contains('"${field}":') )
    $util.error("Unauthorized filter field: ${field}", "Unauthorized")
  #end`,
    )
    .join('\n')

  return `## [Start] WarmthGrid Restricted Filter Guard **
${buildServiceIamCheckVtl('$wgIsPrivileged')}
#if( !$wgIsPrivileged && $util.authType() == "User Pool Authorization" )
  #set( $wgGroups = $util.defaultIfNull($ctx.identity.claims.get("cognito:groups"), []) )
  #if( $wgGroups.contains("Admins") )
    #set( $wgIsPrivileged = true )
  #end
#end
#if( !$wgIsPrivileged && !$util.isNull($ctx.args.filter) )
  #set( $wgFilterJson = $util.toJson($ctx.args.filter) )
${checks}
#end
$util.toJson({"version":"2018-05-29","payload":{}})
## [End] WarmthGrid Restricted Filter Guard **`
}

export type FilterGuardTargetApi = Pick<
  AmplifyData,
  'addNoneDataSource' | 'addFunction' | 'resources'
>

function attachPolicyGroup(
  dataApi: FilterGuardTargetApi,
  noneDs: ReturnType<FilterGuardTargetApi['addNoneDataSource']>,
  resolvers: Array<
    FilterGuardTargetApi['resources']['cfnResources']['cfnResolvers'][string]
  >,
  policies: readonly FilterGuardPolicy[],
  buildVtl: (blockedFields: readonly string[]) => string,
): string[] {
  const attached: string[] = []

  for (const policy of policies) {
    const guardFn: AppsyncFunction = dataApi.addFunction(policy.id, {
      name: policy.name,
      dataSource: noneDs,
      requestMappingTemplate: MappingTemplate.fromString(
        buildVtl(policy.blockedFields),
      ),
      responseMappingTemplate: MappingTemplate.fromString('$util.toJson({})'),
    })

    for (const target of policy.targetResolvers) {
      const resolver = resolvers.find(
        (r) =>
          r.typeName === target.typeName && r.fieldName === target.fieldName,
      )
      if (!resolver) {
        throw new Error(
          `Expected AppSync resolver ${target.typeName}.${target.fieldName} for guard ${policy.name}.`,
        )
      }
      const existing = resolver.pipelineConfig
      if (!existing || isResolvableObject(existing) || !existing.functions) {
        throw new Error(
          `Resolver ${target.typeName}.${target.fieldName} does not have a mutable pipelineConfig.`,
        )
      }
      resolver.pipelineConfig = {
        functions: [guardFn.functionId, ...existing.functions],
      }
      attached.push(`${target.typeName}.${target.fieldName}`)
    }
  }

  return attached
}

/**
 * Prepends restricted-filter and immutable-ownership mutation guard pipeline functions onto AppSync resolvers.
 */
export function applyRestrictedFilterGuards(
  dataApi: FilterGuardTargetApi,
): string[] {
  const noneDs = dataApi.addNoneDataSource('WarmthGridFilterGuardNoneDS')
  const resolvers = Object.values(dataApi.resources.cfnResources.cfnResolvers)

  return [
    ...attachPolicyGroup(
      dataApi,
      noneDs,
      resolvers,
      RESTRICTED_FILTER_POLICIES,
      buildFilterGuardVtl,
    ),
    ...attachPolicyGroup(
      dataApi,
      noneDs,
      resolvers,
      RESTRICTED_MUTATION_INPUT_POLICIES,
      buildMutationInputGuardVtl,
    ),
  ]
}
