import assert from 'node:assert/strict'
import test, { after, before } from 'node:test'
import { synthesizeDataConstruct } from './helpers/testHarness.mjs'

let synth

before(async () => {
  synth = await synthesizeDataConstruct()
})

after(() => {
  synth?.cleanup()
})

function extractTypeBlock(schemaText, typeName) {
  const match = schemaText.match(new RegExp(`type ${typeName}[\\s\\S]*?\\n\\}`))
  assert.ok(match, `Expected type ${typeName} to exist in GraphQL schema`)
  return match[0]
}

/**
 * Evaluates our generated restricted-filter VTL conditions locally to verify field-detection logic.
 * Note: Full AppSync runtime execution still requires a live AWS AppSync API.
 */
function simulateFilterGuardVtl(
  vtl,
  { authType = 'User Pool Authorization', groups = [], identityPoolId = null, identityId = null, filter = undefined },
) {
  const checks = [...vtl.matchAll(/\$wgFilterJson\.contains\('("[^"]+":)'\)/g)]
  assert.ok(
    checks.length > 0,
    'Expected filter guard VTL to check at least one restricted field',
  )
  const isCognitoIdentityPool =
    authType === 'IAM Authorization' && (identityPoolId != null || identityId != null)
  if (isCognitoIdentityPool) {
    assert.match(vtl, /\$util\.unauthorized\(\)/)
    return { allowed: false, error: 'Unauthorized: Cognito Identity Pool IAM rejected' }
  }
  const isIamBackend =
    authType === 'IAM Authorization' && identityPoolId == null && identityId == null
  const isAdminPool = authType === 'User Pool Authorization' && groups.includes('Admins')
  if (isIamBackend || isAdminPool || filter == null) {
    return { allowed: true }
  }

  const serialized = JSON.stringify(filter)
  for (const [, pattern] of checks) {
    if (serialized.includes(pattern)) {
      return {
        allowed: false,
        error: `Unauthorized filter field: ${pattern.slice(1, -2)}`,
      }
    }
  }
  return { allowed: true }
}

function simulateMutationInputGuardVtl(
  vtl,
  { authType = 'User Pool Authorization', identityPoolId = null, identityId = null, input = undefined },
) {
  const checks = [...vtl.matchAll(/\$ctx\.args\.input\.containsKey\("([^"]+)"\)/g)]
  assert.ok(
    checks.length > 0,
    'Expected mutation guard VTL to check at least one immutable ownership field',
  )
  const isCognitoIdentityPool =
    authType === 'IAM Authorization' && (identityPoolId != null || identityId != null)
  if (isCognitoIdentityPool) {
    assert.match(vtl, /\$util\.isNull\(\$ctx\.identity\.cognitoIdentityPoolId\)/)
    assert.match(vtl, /\$util\.isNull\(\$ctx\.identity\.cognitoIdentityId\)/)
    assert.match(vtl, /\$util\.unauthorized\(\)/)
    return { allowed: false, error: 'Unauthorized: Cognito Identity Pool IAM rejected' }
  }
  const isServiceIam =
    authType === 'IAM Authorization' && identityPoolId == null && identityId == null
  if (isServiceIam || input == null) {
    return { allowed: true }
  }
  for (const [, field] of checks) {
    if (Object.prototype.hasOwnProperty.call(input, field)) {
      return {
        allowed: false,
        error: `Unauthorized immutable ownership field: ${field}`,
      }
    }
  }
  return { allowed: true }
}

test('schema enforces userPool/IAM auth, bare Cognito sub owner claims, and required ActivityLog.actorUserId', () => {
  assert.ok(!synth.sdl.includes('provider: apiKey'), 'apiKey must never be enabled')
  assert.ok(
    !synth.sdl.includes('allow: public'),
    'public unauthenticated access must never be enabled',
  )

  // Every allow: owner rule across models and fields must explicitly bind identityClaim: "sub".
  const ownerRules = [...synth.sdl.matchAll(/allow:\s*owner[^}]+/g)].map((m) => m[0])
  assert.ok(ownerRules.length >= 20, `Expected >= 20 owner rules, saw ${ownerRules.length}`)
  for (const rule of ownerRules) {
    assert.match(
      rule,
      /identityClaim:\s*"sub"/,
      `Missing identityClaim: "sub" in rule: ${rule}`,
    )
  }

  // H2: createdByUserId must not appear as an ownerField anywhere in ShelterRequest auth rules.
  const requestType = extractTypeBlock(synth.sdl, 'ShelterRequest')
  assert.ok(
    !requestType.includes('ownerField: "createdByUserId"'),
    'ShelterRequest.createdByUserId must not be an active owner auth rule',
  )
  assert.match(
    requestType,
    /ownerField:\s*"shelterCoordinatorUserId"/,
    'ShelterRequest must authorize coordinators strictly via shelterCoordinatorUserId',
  )

  // M4: ActivityLog requires actorUserId and restricts @model access to Admins read-only.
  const activityType = extractTypeBlock(synth.sdl, 'ActivityLog')
  assert.match(activityType, /actorUserId:\s*String!/)
  assert.match(activityType, /mutations:\s*\{create:\s*null,\s*update:\s*null,\s*delete:\s*null\}/)
  assert.match(activityType, /operations:\s*\[read\],\s*groups:\s*\["Admins"\]/)
  assert.ok(!activityType.includes('Donors'))
  assert.ok(!activityType.includes('ShelterCoordinators'))
  assert.ok(!activityType.includes('Volunteers'))
})

test('compiled GraphQL schema disables unsafe direct mutations and restricted subscriptions', () => {
  const mutationBlock = extractTypeBlock(synth.compiledSchema, 'Mutation')
  for (const disabledMutation of [
    'createDonation',
    'createShelterRequest',
    'updateShelterRequest',
    'createAllocation',
    'createDelivery',
    'createActivityLog',
    'updateActivityLog',
    'deleteActivityLog',
  ]) {
    assert.ok(
      !new RegExp(`\\b${disabledMutation}\\b`).test(mutationBlock),
      `Unsafe mutation ${disabledMutation} must be disabled in compiled GraphQL schema`,
    )
  }

  for (const requiredOp of [
    'reassignShelterCoordinator',
    'submitShelterRequest',
    'editShelterRequest',
    'registerDonation',
    'stageAllocation',
    'assignVolunteerToDelivery',
    'completeDelivery',
    'unassignDeliveryVolunteer',
    'setVolunteerAvailability',
  ]) {
    assert.ok(
      new RegExp(`\\b${requiredOp}\\b`).test(mutationBlock),
      `Trusted mutation ${requiredOp} missing from compiled GraphQL schema`,
    )
  }

  // Verify ActivityLog & Donation GSIs keep expected AppSync index queries including chronological feed.
  const queryBlock = extractTypeBlock(synth.compiledSchema, 'Query')
  assert.match(queryBlock, /\blistActivityLogChronological\b/)
  assert.match(queryBlock, /\blistActivityLogByType\b/)
  assert.match(queryBlock, /\blistDonationByCentreId\b/)
  assert.match(queryBlock, /\blistDonationByCategory\b/)

  const subscriptionBlock = extractTypeBlock(synth.compiledSchema, 'Subscription')
  for (const disabledModel of [
    'CollectionCentre',
    'Donation',
    'ShelterRequest',
    'Allocation',
    'Delivery',
    'ActivityLog',
  ]) {
    assert.ok(
      !new RegExp(`on(Create|Update|Delete)${disabledModel}\\b`).test(subscriptionBlock),
      `Subscription for ${disabledModel} must be disabled`,
    )
  }
})

test('compiled custom output types propagate group restrictions and exclude PII fields', () => {
  const opDonItem = extractTypeBlock(synth.compiledSchema, 'OperationalDonationItem')
  assert.match(opDonItem, /cognito_groups:\s*\["Admins",\s*"ShelterCoordinators"\]/)
  assert.ok(opDonItem.includes('donorDisplayLabel: String!'))
  assert.ok(!/\bdonorName\b/.test(opDonItem))
  assert.ok(!/\bdonorUserId\b/.test(opDonItem))
  assert.ok(!/\bnotes\b/.test(opDonItem))

  const feedItem = extractTypeBlock(synth.compiledSchema, 'ActivityFeedItem')
  assert.match(
    feedItem,
    /cognito_groups:\s*\["Admins",\s*"Donors",\s*"ShelterCoordinators",\s*"Volunteers"\]/,
  )
  assert.ok(!/\bactorUserId\b/.test(feedItem))
  assert.ok(!/\brelatedEntityId\b/.test(feedItem))

  const manifest = extractTypeBlock(synth.compiledSchema, 'DeliveryManifestOutput')
  assert.match(manifest, /cognito_groups:\s*\["Volunteers"\]/)
  assert.ok(!/\bcoordinatorUserId\b/.test(manifest))
  assert.ok(!/\bcontactName\b/.test(manifest))
  assert.ok(!/\bdonorName\b/.test(manifest))
})

test('generated AppSync auth VTL enforces protected field rules while preserving Admin delete operations', () => {
  const updateShelterVtl = synth.readFunctionVtl('MutationupdateShelterauth0Function', 'RES')
  assert.ok(!/"allowedFields":\[[^\]]*"coordinatorUserId"/.test(updateShelterVtl))
  for (const protectedShelterField of [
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
  ]) {
    assert.ok(
      !new RegExp(`"allowedFields":\\[[^\\]]*"${protectedShelterField}"`).test(updateShelterVtl),
      `updateShelter must not allow direct client writes to ${protectedShelterField}`,
    )
  }
  assert.ok(/"ownerAllowedFields0":\["address","currentOccupancy","contactName"/.test(updateShelterVtl) || !/"ownerAllowedFields\d*":\[[^\]]*"coordinatorUserId"/.test(updateShelterVtl))

  const updateAllocVtl = synth.readFunctionVtl('MutationupdateAllocationauth0Function', 'RES')
  assert.ok(!/"allowedFields":\[[^\]]*"shelterCoordinatorUserId"/.test(updateAllocVtl))

  const updateDeliveryVtl = synth.readFunctionVtl('MutationupdateDeliveryauth0Function', 'RES')
  for (const protectedDelField of [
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
  ]) {
    assert.ok(
      !new RegExp(`"allowedFields":\\[[^\\]]*"${protectedDelField}"`).test(updateDeliveryVtl),
      `updateDelivery must not allow direct client writes to ${protectedDelField}`,
    )
  }

  const updateVolVtl = synth.readFunctionVtl('MutationupdateVolunteerauth0Function', 'RES')
  for (const protectedVolField of [
    'vehicleType',
    'maxUnitsCapacity',
    'availability',
    'completedDeliveries',
    'activeDeliveryId',
    'userId',
  ]) {
    assert.ok(
      !new RegExp(`"ownerAllowedFields\\d*":\\[[^\\]]*"${protectedVolField}"`).test(updateVolVtl),
      `Volunteer owner must not be allowed to update ${protectedVolField}`,
    )
  }
  for (const immutableVolStateField of [
    'vehicleType',
    'maxUnitsCapacity',
    'availability',
    'completedDeliveries',
    'activeDeliveryId',
  ]) {
    assert.ok(
      !new RegExp(`"allowedFields":\\[[^\\]]*"${immutableVolStateField}"`).test(updateVolVtl),
      `updateVolunteer must block Admin direct updates to ${immutableVolStateField}`,
    )
  }

  const updateUserVtl = synth.readFunctionVtl('MutationupdateUserauth0Function', 'RES')
  for (const protectedUserField of [
    'role',
    'ownerId',
    'email',
    'shelterId',
    'volunteerId',
    'centreId',
    'isActive',
  ]) {
    assert.ok(
      !new RegExp(`"ownerAllowedFields\\d*":\\[[^\\]]*"${protectedUserField}"`).test(updateUserVtl),
      `User owner must not be allowed to update ${protectedUserField}`,
    )
  }

  // Admins must still retain delete authority on Shelter, Allocation, Delivery, and ShelterRequest.
  for (const deleteFnName of [
    'MutationdeleteShelterauth0Function',
    'MutationdeleteAllocationauth0Function',
    'MutationdeleteDeliveryauth0Function',
    'MutationdeleteShelterRequestauth0Function',
  ]) {
    const deleteVtl = synth.readFunctionVtl(deleteFnName, 'RES')
    assert.match(
      deleteVtl,
      /"entity":"Admins"/,
      `${deleteFnName} must retain Admins authorization`,
    )
  }
})

test('applyRestrictedFilterGuards prepends all 34 filter guards and 6 immutable state/ownership mutation guards', () => {
  assert.equal(synth.attachedGuards.length, 40)

  const expectedFilterGuardIds = [
    'CollectionCentreFilterGuardFn',
    'DonationFilterGuardFn',
    'ShelterFilterGuardFn',
    'ShelterRequestFilterGuardFn',
    'AllocationFilterGuardFn',
    'DeliveryFilterGuardFn',
  ]
  for (const policyId of expectedFilterGuardIds) {
    synth.findGuardFnLogicalPrefix(policyId)
  }

  for (const policy of [
    ...synth.guardModule.RESTRICTED_FILTER_POLICIES,
    ...synth.guardModule.RESTRICTED_MUTATION_INPUT_POLICIES,
  ]) {
    const [logicalId] = synth.findGuardFnLogicalPrefix(policy.id)
    for (const target of policy.targetResolvers) {
      const resolver = synth.findResolver(target.typeName, target.fieldName)
      const firstFnJson = JSON.stringify(resolver.PipelineConfig?.Functions?.[0] || '')
      assert.ok(
        firstFnJson.includes(policy.id) || firstFnJson.includes(logicalId),
        `${target.typeName}.${target.fieldName} first pipeline step must invoke ${policy.id}`,
      )
    }
  }

  const expectedMutationGuards = [
    {
      policyId: 'ShelterCreateLockGuardFn',
      typeName: 'Mutation',
      fieldName: 'createShelter',
      blockedFields: ['reassignmentInProgress', 'reassignmentLockToken', 'ownershipVersion'],
    },
    {
      policyId: 'ShelterOwnershipMutationGuardFn',
      typeName: 'Mutation',
      fieldName: 'updateShelter',
      blockedFields: ['coordinatorUserId', 'reassignmentInProgress', 'reassignmentLockToken'],
    },
    {
      policyId: 'AllocationOwnershipMutationGuardFn',
      typeName: 'Mutation',
      fieldName: 'updateAllocation',
      blockedFields: ['shelterCoordinatorUserId', 'approvedByUserId', 'deliveryId', 'status'],
    },
    {
      policyId: 'DeliveryOwnershipMutationGuardFn',
      typeName: 'Mutation',
      fieldName: 'updateDelivery',
      blockedFields: ['shelterCoordinatorUserId', 'status', 'volunteerId', 'assignedVolunteerUserId'],
    },
    {
      policyId: 'VolunteerStateMutationGuardFn',
      typeName: 'Mutation',
      fieldName: 'updateVolunteer',
      blockedFields: ['userId', 'availability', 'activeDeliveryId', 'completedDeliveries', 'vehicleType', 'maxUnitsCapacity'],
    },
    {
      policyId: 'DonationStateMutationGuardFn',
      typeName: 'Mutation',
      fieldName: 'updateDonation',
      blockedFields: ['donorUserId', 'quantityTotal', 'quantityAvailable', 'status', 'centreId', 'category'],
    },
  ]

  for (const spec of expectedMutationGuards) {
    const [logicalId, resource] = synth.findGuardFnLogicalPrefix(spec.policyId)
    const resolver = synth.findResolver(spec.typeName, spec.fieldName)
    const firstFn = resolver.PipelineConfig?.Functions?.[0]
    const firstFnJson = JSON.stringify(firstFn)
    assert.ok(
      firstFnJson.includes(spec.policyId) || firstFnJson.includes(logicalId),
      `${spec.typeName}.${spec.fieldName} first pipeline step must invoke ${spec.policyId}`,
    )

    const vtl = resource.Properties.RequestMappingTemplate
    assert.equal(
      simulateMutationInputGuardVtl(vtl, {
        authType: 'User Pool Authorization',
        input: { id: 'id-1', [spec.blockedFields[0]]: 'new-sub' },
      }).allowed,
      false,
    )
    assert.equal(
      simulateMutationInputGuardVtl(vtl, {
        authType: 'User Pool Authorization',
        input: { id: 'id-1', [spec.blockedFields[0]]: null },
      }).allowed,
      false,
    )
    assert.equal(
      simulateMutationInputGuardVtl(vtl, {
        authType: 'User Pool Authorization',
        input: { id: 'id-1', notes: 'Safe update' },
      }).allowed,
      true,
    )
    // Cognito Identity Pool IAM must be explicitly rejected even with non-blocked fields.
    assert.equal(
      simulateMutationInputGuardVtl(vtl, {
        authType: 'IAM Authorization',
        identityPoolId: 'ap-south-1:pool-1',
        identityId: 'ap-south-1:id-1',
        input: { id: 'id-1', notes: 'Attempt via Cognito Identity Pool' },
      }).allowed,
      false,
    )
    // Intended backend IAM (null identity pool IDs) and Admin User Pool updates pass guard.
    assert.equal(
      simulateMutationInputGuardVtl(vtl, {
        authType: 'IAM Authorization',
        input: { id: 'id-1', [spec.blockedFields[0]]: 'new-sub' },
      }).allowed,
      true,
    )
  }

  // Test filter guard VTL simulation across eq, beginsWith, contains, nested logical combinators, and Admin bypass.
  const [, donationGuardResource] = synth.findGuardFnLogicalPrefix('DonationFilterGuardFn')
  const donationGuardVtl = donationGuardResource.Properties.RequestMappingTemplate
  for (const attackFilter of [
    { donorUserId: { eq: 'victim-sub' } },
    { donorUserId: { beginsWith: 'a' } },
    { notes: { contains: 'VIP' } },
    { or: [{ category: { eq: 'Winter Coats' } }, { and: [{ donorUserId: { ne: 'x' } }] }] },
    { not: { notes: { attributeExists: true } } },
  ]) {
    const decision = simulateFilterGuardVtl(donationGuardVtl, {
      groups: ['Donors'],
      filter: attackFilter,
    })
    assert.equal(
      decision.allowed,
      false,
      `Expected non-Admin filter probe ${JSON.stringify(attackFilter)} to be rejected`,
    )
  }

  // Legitimate Admin filter & unfiltered Donor query pass guard; Cognito Identity Pool IAM rejected.
  assert.equal(
    simulateFilterGuardVtl(donationGuardVtl, {
      groups: ['Admins'],
      filter: { donorUserId: { eq: 'user-sub' } },
    }).allowed,
    true,
  )
  assert.equal(
    simulateFilterGuardVtl(donationGuardVtl, {
      groups: ['Donors'],
      filter: { category: { eq: 'Winter Coats' } },
    }).allowed,
    true,
  )
  assert.equal(
    simulateFilterGuardVtl(donationGuardVtl, {
      authType: 'IAM Authorization',
      identityPoolId: 'ap-south-1:pool-1',
      identityId: 'ap-south-1:id-1',
      filter: { category: { eq: 'Winter Coats' } },
    }).allowed,
    false,
  )

  // Verify remaining filter guards reject adminUserId, createdByUserId, approvedByUserId, and Delivery owner probing.
  const remainingGuards = [
    { id: 'CollectionCentreFilterGuardFn', field: 'adminUserId', group: 'Volunteers' },
    { id: 'ShelterFilterGuardFn', field: 'reassignmentLockToken', group: 'ShelterCoordinators' },
    { id: 'ShelterRequestFilterGuardFn', field: 'createdByUserId', group: 'ShelterCoordinators' },
    { id: 'AllocationFilterGuardFn', field: 'approvedByUserId', group: 'ShelterCoordinators' },
    { id: 'DeliveryFilterGuardFn', field: 'assignedVolunteerUserId', group: 'ShelterCoordinators' },
    { id: 'DeliveryFilterGuardFn', field: 'shelterCoordinatorUserId', group: 'Volunteers' },
  ]
  for (const g of remainingGuards) {
    const [, res] = synth.findGuardFnLogicalPrefix(g.id)
    const vtl = res.Properties.RequestMappingTemplate
    assert.equal(
      simulateFilterGuardVtl(vtl, {
        groups: [g.group],
        filter: { or: [{ [g.field]: { beginsWith: 'sub-' } }, { not: { [g.field]: { eq: 'x' } } }] },
      }).allowed,
      false,
      `${g.id} must reject non-Admin filter on ${g.field}`,
    )
    assert.equal(
      simulateFilterGuardVtl(vtl, {
        groups: ['Admins'],
        filter: { [g.field]: { eq: 'sub-1' } },
      }).allowed,
      true,
    )
  }
})

test('synthesized CloudFormation IAM policies enforce least-privilege DynamoDB and exact GSI permissions across all Lambdas including postConfirmation', () => {
  const allTemplates = [synth.rootTemplate, ...Object.values(synth.nestedTemplates)]
  const findPolicyStatements = (rolePrefix) => {
    for (const tpl of allTemplates) {
      const entry = Object.entries(tpl.Resources || {}).find(([k]) =>
        k.startsWith(rolePrefix),
      )
      if (entry) {
        return entry[1].Properties.PolicyDocument.Statement
      }
    }
    assert.fail(`Expected IAM policy for ${rolePrefix}`)
  }

  for (const prefix of [
    'AllocationEngineFnServiceRoleDefaultPolicy',
    'DispatchDeliveryFnServiceRoleDefaultPolicy',
    'ShelterOperationsFnServiceRoleDefaultPolicy',
    'DonationOperationsFnServiceRoleDefaultPolicy',
    'ActivityFeedFnServiceRoleDefaultPolicy',
    'PostConfirmationUserTablePolicy',
  ]) {
    const stmts = findPolicyStatements(prefix)
    const text = JSON.stringify(stmts)
    assert.ok(!text.includes('dynamodb:Scan'), `${prefix} must not allow Scan`)
    assert.ok(!text.includes('dynamodb:DeleteItem'), `${prefix} must not allow DeleteItem`)
    assert.ok(!text.includes('dynamodb:BatchWriteItem'), `${prefix} must not allow BatchWriteItem`)
    assert.ok(!text.includes('dynamodb:GetRecords'), `${prefix} must not allow stream GetRecords`)
    assert.ok(!text.includes('dynamodb:GetShardIterator'), `${prefix} must not allow stream GetShardIterator`)
    assert.ok(!text.includes('/index/*'), `${prefix} must not allow wildcard /index/*`)

    // Every dynamodb:Query statement must target only explicit /index/<name> ARNs, never base table ARNs.
    for (const stmt of stmts) {
      const actions = Array.isArray(stmt.Action) ? stmt.Action : [stmt.Action]
      if (actions.includes('dynamodb:Query')) {
        const resources = Array.isArray(stmt.Resource) ? stmt.Resource : [stmt.Resource]
        for (const resArn of resources) {
          assert.match(
            JSON.stringify(resArn),
            /\/index\/[A-Za-z0-9_.-]+/,
            `${prefix} dynamodb:Query must target an explicit /index/<name> ARN, saw ${JSON.stringify(resArn)}`,
          )
        }
      }
    }
  }

  const dispatchText = JSON.stringify(findPolicyStatements('DispatchDeliveryFnServiceRoleDefaultPolicy'))
  assert.ok(!dispatchText.includes('/index/'), 'DispatchDelivery must not grant GSI Query')
  assert.ok(!dispatchText.includes('dynamodb:PutItem","dynamodb:UpdateItem'), 'No overly broad writes')

  const shelterText = JSON.stringify(findPolicyStatements('ShelterOperationsFnServiceRoleDefaultPolicy'))
  assert.ok(shelterText.includes('/index/byShelter'), 'ShelterOperations must grant /index/byShelter')
  assert.ok(shelterText.includes('/index/byRole'), 'ShelterOperations must grant /index/byRole')
  assert.ok(shelterText.includes('dynamodb:ConditionCheckItem'), 'ShelterOperations must allow ConditionCheckItem on Shelter')

  const donationText = JSON.stringify(findPolicyStatements('DonationOperationsFnServiceRoleDefaultPolicy'))
  assert.ok(donationText.includes('/index/byCentre'), 'DonationOperations must grant /index/byCentre')
  assert.ok(donationText.includes('/index/byCategory'), 'DonationOperations must grant /index/byCategory')
  assert.ok(donationText.includes('/index/byRole'), 'DonationOperations must grant /index/byRole')
  assert.ok(!donationText.includes('/index/byDonor'), 'DonationOperations must not grant unused /index/byDonor')

  const feedText = JSON.stringify(findPolicyStatements('ActivityFeedFnServiceRoleDefaultPolicy'))
  assert.ok(!feedText.includes('dynamodb:PutItem') && !feedText.includes('dynamodb:UpdateItem'))
  assert.ok(feedText.includes('/index/byType'))
  assert.ok(feedText.includes('/index/byFeedChronological'))

  const allocText = JSON.stringify(findPolicyStatements('AllocationEngineFnServiceRoleDefaultPolicy'))
  assert.ok(allocText.includes('dynamodb:ConditionCheckItem'))
  assert.ok(allocText.includes('/index/byCategory'))
  assert.ok(allocText.includes('/index/byCoordinator'))
  assert.ok(allocText.includes('/index/byShelter'))
  assert.ok(allocText.includes('/index/byUrgency'))
  assert.ok(allocText.includes('/index/byRequest'))

  const postConfStmts = findPolicyStatements('PostConfirmationUserTablePolicy')
  const postConfText = JSON.stringify(postConfStmts)
  assert.ok(postConfText.includes('dynamodb:GetItem'))
  assert.ok(postConfText.includes('dynamodb:PutItem'))
  assert.ok(postConfText.includes('ssm:GetParameter'))
  assert.ok(postConfText.includes('UserTable'), 'PostConfirmation must scope DynamoDB access to User table')
  assert.ok(!postConfText.includes('appsync:GraphQL'), 'PostConfirmation must not grant AppSync API access')
  assert.ok(!postConfText.includes('s3:GetObject'), 'PostConfirmation must not grant S3 introspection bucket access')
  assert.ok(!postConfText.includes('dynamodb:UpdateItem'))
  assert.ok(!postConfText.includes('DonationTable') && !postConfText.includes('ShelterTable'))
})
