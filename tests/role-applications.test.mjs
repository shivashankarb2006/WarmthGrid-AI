import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadTsModule, withMockDdb } from './helpers/testHarness.mjs'
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { marshall } from '@aws-sdk/util-dynamodb'

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('role application operations are schema-bound and restricted to Cognito groups', () => {
  const schema = src('amplify/data/resource.ts')
  assert.match(schema, /submitRoleApplication:[\s\S]*?allow\.group\('Donors'\)/)
  assert.match(schema, /listMyRoleApplications:[\s\S]*?allow\.groups\(\['Donors', 'Volunteers', 'ShelterCoordinators', 'Admins'\]\)/)
  assert.match(schema, /adminListRoleApplications:[\s\S]*?allow\.group\('Admins'\)/)
  assert.match(schema, /reviewRoleApplication:[\s\S]*?allow\.group\('Admins'\)/)
  const model = schema.slice(schema.indexOf('RoleApplication: a'), schema.indexOf('AllocationRecommendationOutput: a'))
  assert.match(model, /disableOperations\(\['create', 'update', 'delete', 'subscriptions'\]\)/)
  assert.match(model, /\.authorization\(\(allow\) => \[allow\.group\('Admins'\)\.to\(\['read'\]\)\]\)/)
})

test('donor submissions derive applicant identity and atomically guard duplicate requests', async () => {
  const loaded = await loadTsModule('amplify/functions/role-applications/handler.ts')
  const previous = { ...process.env }
  const originalCognitoSend = CognitoIdentityProviderClient.prototype.send
  process.env.ROLE_APPLICATION_TABLE_NAME = 'role-applications-test'
  process.env.ACTIVITY_LOG_TABLE_NAME = 'activity-test'
  process.env.USER_POOL_ID = 'ap-south-1_test'
  const commands = []
  let userAttributes = [
    { Name: 'sub', Value: 'cognito-sub-1' },
    { Name: 'email', Value: 'donor@example.test' },
    { Name: 'email_verified', Value: 'true' },
  ]
  CognitoIdentityProviderClient.prototype.send = async () => ({ UserAttributes: userAttributes })
  try {
    await withMockDdb(async (command) => { commands.push(command); return {} }, async () => {
      const result = await loaded.exports.handler({
        info: { fieldName: 'submitRoleApplication' },
        identity: { sub: 'cognito-sub-1', username: 'donor-username', claims: { 'cognito:groups': ['Donors'] } },
        arguments: { applicationType: 'Volunteer', applicantName: 'Test Applicant', phone: '5551234', address: '1 Example Road', city: 'Example City', district: 'North', availability: 'Weekends', preferredActivities: 'Delivery', skillsAndExperience: 'Driving', emergencyContact: '5550000', applicantUserId: 'attacker-controlled' },
      })
      assert.equal(result.status, 'Pending')
      assert.equal(result.applicantEmail, 'donor@example.test')
      assert.equal(result.applicantUserId, undefined)
      assert.equal(commands.length, 1)
      assert.equal(commands[0].constructor.name, 'TransactWriteCommand')
      const items = commands[0].input.TransactItems
      assert.equal(items.length, 2)
      assert.equal(items[0].Put.Item.applicantUserId, 'cognito-sub-1')
      assert.equal(items[0].Put.Item.applicantUsername, 'donor-username')
      assert.equal(items[1].Put.Item.recordType, 'activeLock')
    })
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'submitRoleApplication' }, identity: { sub: 'x', username: 'other-user', claims: { 'cognito:groups': ['Volunteers'] } }, arguments: { applicationType: 'Volunteer' } }), /Unauthorized/)
    const submitArgs = { applicationType: 'Volunteer', applicantName: 'Test Applicant', phone: '5551234', address: '1 Example Road', city: 'Example City', district: 'North', availability: 'Weekends', preferredActivities: 'Delivery', skillsAndExperience: 'Driving', emergencyContact: '5550000' }
    userAttributes = [{ Name: 'sub', Value: 'cognito-sub-1' }, { Name: 'email', Value: 'donor@example.test' }, { Name: 'email_verified', Value: 'false' }]
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'submitRoleApplication' }, identity: { sub: 'cognito-sub-1', username: 'donor-username', claims: { 'cognito:groups': ['Donors'] } }, arguments: submitArgs }), /verified Cognito email/)
    userAttributes = [{ Name: 'sub', Value: 'cognito-sub-1' }, { Name: 'email_verified', Value: 'true' }]
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'submitRoleApplication' }, identity: { sub: 'cognito-sub-1', username: 'donor-username', claims: { 'cognito:groups': ['Donors'] } }, arguments: submitArgs }), /verified Cognito email/)
    userAttributes = [{ Name: 'sub', Value: 'different-sub' }, { Name: 'email', Value: 'donor@example.test' }, { Name: 'email_verified', Value: 'true' }]
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'submitRoleApplication' }, identity: { sub: 'cognito-sub-1', username: 'donor-username', claims: { 'cognito:groups': ['Donors'] } }, arguments: submitArgs }), /authenticated Cognito user/)
    CognitoIdentityProviderClient.prototype.send = async () => { throw new Error('simulated Cognito service failure') }
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'submitRoleApplication' }, identity: { sub: 'cognito-sub-1', username: 'donor-username', claims: { 'cognito:groups': ['Donors'] } }, arguments: submitArgs }), /Unable to verify your Cognito email/)
  } finally {
    CognitoIdentityProviderClient.prototype.send = originalCognitoSend
    for (const key of ['ROLE_APPLICATION_TABLE_NAME', 'ACTIVITY_LOG_TABLE_NAME', 'USER_POOL_ID']) delete process.env[key]
    Object.assign(process.env, previous)
    loaded.cleanup()
  }
})

test('Demo Mode role application operation is local-only and marked as demonstration data', () => {
  const page = src('src/pages/RequestAccessPage.tsx')
  const context = src('src/app/RoleApplicationsContext.tsx')
  assert.match(page, /if \(demo\) result = addDemoApplication/)
  assert.match(page, /else \{\s*result = await submitRoleApplication/)
  assert.match(page, /Local Demo Mode/)
  assert.match(context, /if \(!isLocalDemoMode\(\)\) throw/)
  assert.match(context, /DEMO-\$\{crypto\.randomUUID\(\)\}/)
  assert.doesNotMatch(context, /localStorage|client\.mutations|submitRoleApplication/)
})

test('only an Admin can approve; verified approval assigns the application-matched non-Admin group', async () => {
  const loaded = await loadTsModule('amplify/functions/role-applications/handler.ts')
  const originalCognitoSend = CognitoIdentityProviderClient.prototype.send
  const previous = { ...process.env }
  process.env.ROLE_APPLICATION_TABLE_NAME = 'role-applications-test'
  process.env.ACTIVITY_LOG_TABLE_NAME = 'activity-test'
  process.env.USER_POOL_ID = 'us-east-1_test'
  const cognitoInputs = []
  const commands = []
  CognitoIdentityProviderClient.prototype.send = async function mockSend(command) {
    cognitoInputs.push(command.input)
    if (command.constructor.name === 'AdminGetUserCommand') return { UserAttributes: [{ Name: 'sub', Value: 'cognito-applicant-1' }] }
    return {}
  }
  const record = {
    id: 'roleapp-test', recordType: 'application', applicationType: 'Volunteer', status: 'Pending',
    applicantUserId: 'cognito-applicant-1', applicantUsername: 'donor-1', applicantName: 'Applicant', applicantEmail: 'applicant@example.test',
    phone: '5551000', address: '1 Example', city: 'Example', district: 'North', reviewHistoryJson: '[]', createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z', createdAtLabel: '2025-01-01T00:00:00.000Z', adminScope: 'ALL',
  }
  try {
    let ddbCalls = 0
    await withMockDdb(async (command) => {
      commands.push(command)
      ddbCalls += 1
      if (command.constructor.name === 'UpdateCommand') return { Attributes: { ...record, reviewLockToken: 'claimed', reviewLockAt: Date.now() } }
      return {}
    }, async () => {
      await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'reviewRoleApplication' }, identity: { sub: 'donor-sub', claims: { 'cognito:groups': ['Donors'] } }, arguments: { applicationId: record.id, decision: 'Approve' } }), /Unauthorized/)
      assert.equal(ddbCalls, 0)
      const result = await loaded.exports.handler({ info: { fieldName: 'reviewRoleApplication' }, identity: { sub: 'admin-sub', claims: { 'cognito:groups': ['Admins'] } }, arguments: { applicationId: record.id, decision: 'Approve' } })
      assert.equal(result.status, 'Approved')
      assert.equal(cognitoInputs.length, 2)
      assert.equal(cognitoInputs[1].GroupName, 'Volunteers')
      assert.notEqual(cognitoInputs[1].GroupName, 'Admins')
      assert.equal(commands.at(-1).input.TransactItems.length, 3)
    })
  } finally {
    CognitoIdentityProviderClient.prototype.send = originalCognitoSend
    for (const key of ['ROLE_APPLICATION_TABLE_NAME', 'ACTIVITY_LOG_TABLE_NAME', 'USER_POOL_ID']) delete process.env[key]
    Object.assign(process.env, previous)
    loaded.cleanup()
  }
})

test('role application pages retain donor and Admin route protection', () => {
  const router = src('src/app/router.tsx')
  assert.match(router, /allowedGroups=\{\['Donors'\]\} pageName="role access requests"/)
  assert.match(router, /path: '\/my-applications'/)
  const adminBlock = router.slice(router.indexOf('element: <AdminRoute \/>'))
  assert.match(adminBlock, /path: '\/admin\/applications'/)
})

test('My Applications API query name matches its schema field and Lambda dispatcher', () => {
  const schema = src('amplify/data/resource.ts')
  const api = src('src/lib/api.ts')
  const handler = src('amplify/functions/role-applications/handler.ts')
  const page = src('src/pages/MyApplicationsPage.tsx')
  assert.match(schema, /listMyRoleApplications:\s*a[\s\S]*?\.query\(\)[\s\S]*?\.arguments\(\{\s*limit: a\.integer\(\), nextToken: a\.string\(\)\s*\}\)[\s\S]*?\.handler\(a\.handler\.function\(roleApplications\)\)/)
  assert.match(api, /client\.queries\.listMyRoleApplications\(\{ limit: 100, nextToken \}\)/)
  assert.match(handler, /case 'listMyRoleApplications':[\s\S]*?listApplications\(args as ListArgs, event\.identity, false\)/)
  assert.match(page, /listMyRoleApplications\(\)/)
})

test('own-application lookup keys the database query to authenticated Cognito sub, never client identity arguments', () => {
  const handler = src('amplify/functions/role-applications/handler.ts')
  const scope = handler.slice(handler.indexOf('function getApplicantScope'), handler.indexOf('function getAdminScope'))
  const listing = handler.slice(handler.indexOf('async function listApplications'), handler.indexOf('async function releaseReviewLock'))
  assert.match(scope, /partitionValue: sub/)
  assert.match(handler, /const sub = requireCallerSub\(identity\)/)
  assert.match(listing, /applicantUserId = :sub/)
  assert.match(listing, /':sub': \{ S: sub \}/)
  assert.match(handler, /requireRoleGroup\(event\.identity, \['Donors', 'Volunteers', 'ShelterCoordinators', 'Admins'\]\)/)
  assert.doesNotMatch(schemaArgumentsForMyApplications(), /applicantUserId|userId|username|email/)
})

function schemaArgumentsForMyApplications() {
  const schema = src('amplify/data/resource.ts')
  return schema.slice(schema.indexOf('listMyRoleApplications: a'), schema.indexOf('adminListRoleApplications: a'))
}

test('applicant query uses typed DynamoDB values and validates cursor keys before pagination', async () => {
  const loaded = await loadTsModule('amplify/functions/role-applications/handler.ts')
  const originalSend = DynamoDBClient.prototype.send
  const previous = { ...process.env }
  process.env.ROLE_APPLICATION_TABLE_NAME = 'role-applications-test'
  process.env.ACTIVITY_LOG_TABLE_NAME = 'activity-test'
  const inputs = []
  const app = { id: 'app-1', recordType: 'application', applicationType: 'Volunteer', status: 'Pending', applicantUserId: 'caller-sub', applicantName: 'A', applicantEmail: 'a@example.test', phone: '555', address: '1 road', city: 'City', district: 'North', reviewHistoryJson: '[]', createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z', createdAtLabel: '2025-01-01', adminScope: 'ALL' }
  DynamoDBClient.prototype.send = async function mockQuery(command) {
    inputs.push(command.input)
    return inputs.length === 1
      ? { Items: [marshall(app)], LastEvaluatedKey: marshall({ id: 'app-1', applicantUserId: 'caller-sub', createdAtSortKey: 'sort-1' }) }
      : { Items: [marshall({ ...app, id: 'app-2' })] }
  }
  try {
    await loaded.exports.handler({ info: { fieldName: 'listMyRoleApplications' }, identity: { sub: 'caller-sub', claims: { 'cognito:groups': ['Donors'] } }, arguments: { limit: 1 } })
    assert.equal(inputs.length, 1)
    assert.deepEqual(inputs[0].ExpressionAttributeValues[':sub'], { S: 'caller-sub' })
    const result = await loaded.exports.handler({ info: { fieldName: 'listMyRoleApplications' }, identity: { sub: 'caller-sub', claims: { 'cognito:groups': ['Donors'] } }, arguments: { limit: 1, nextToken: Buffer.from(JSON.stringify({ v: 1, scope: { operation: 'listMyRoleApplications', indexName: 'byApplicant', partitionKey: 'applicantUserId', partitionValue: 'caller-sub', onlyAvailable: false }, eks: { id: 'app-1', applicantUserId: 'caller-sub', createdAtSortKey: 'sort-1' } })).toString('base64url') } })
    assert.equal(result.items.length, 1)
    assert.deepEqual(inputs[1].ExclusiveStartKey, { id: { S: 'app-1' }, applicantUserId: { S: 'caller-sub' }, createdAtSortKey: { S: 'sort-1' } })
    await loaded.exports.handler({ info: { fieldName: 'adminListRoleApplications' }, identity: { sub: 'admin-sub', claims: { 'cognito:groups': ['Admins'] } }, arguments: { limit: 1, applicationType: 'Volunteer', status: 'Pending' } })
    assert.deepEqual(inputs[2].ExpressionAttributeValues[':applicationType'], { S: 'Volunteer' })
    assert.deepEqual(inputs[2].ExpressionAttributeValues[':status'], { S: 'Pending' })
    const malformed = Buffer.from(JSON.stringify({ v: 1, scope: { operation: 'listMyRoleApplications', indexName: 'byApplicant', partitionKey: 'applicantUserId', partitionValue: 'caller-sub', onlyAvailable: false }, eks: { id: { S: 'invalid' }, applicantUserId: 'caller-sub', createdAtSortKey: 'sort-1' } })).toString('base64url')
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'listMyRoleApplications' }, identity: { sub: 'caller-sub', claims: { 'cognito:groups': ['Donors'] } }, arguments: { nextToken: malformed } }), /pagination key structure/i)
  } finally {
    DynamoDBClient.prototype.send = originalSend
    for (const key of ['ROLE_APPLICATION_TABLE_NAME', 'ACTIVITY_LOG_TABLE_NAME']) delete process.env[key]
    Object.assign(process.env, previous)
    loaded.cleanup()
  }
})

test('resolver event permits an authenticated own-list query with omitted arguments and rejects missing metadata or identity', async () => {
  const loaded = await loadTsModule('amplify/functions/role-applications/handler.ts')
  const originalSend = DynamoDBClient.prototype.send
  const previous = { ...process.env }
  process.env.ROLE_APPLICATION_TABLE_NAME = 'role-applications-test'
  process.env.ACTIVITY_LOG_TABLE_NAME = 'activity-test'
  let queryInput
  DynamoDBClient.prototype.send = async function mockQuery(command) {
    queryInput = command.input
    return { Items: [] }
  }
  try {
    const result = await loaded.exports.handler({
      info: { fieldName: 'listMyRoleApplications' },
      identity: { sub: 'authenticated-applicant-sub', claims: { 'cognito:groups': ['Donors'] } },
    })
    assert.deepEqual(result.items, [])
    assert.deepEqual(queryInput.ExpressionAttributeValues[':sub'], { S: 'authenticated-applicant-sub' })
    await assert.rejects(() => loaded.exports.handler({ arguments: {} }), /operation metadata is missing/i)
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'listMyRoleApplications' }, arguments: {} }), /Cognito group/i)
    await assert.rejects(() => loaded.exports.handler({ info: { fieldName: 'reviewRoleApplication' }, identity: { sub: 'admin-sub', claims: { 'cognito:groups': ['Admins'] } } }), /mutation arguments are missing/i)
  } finally {
    DynamoDBClient.prototype.send = originalSend
    for (const key of ['ROLE_APPLICATION_TABLE_NAME', 'ACTIVITY_LOG_TABLE_NAME']) delete process.env[key]
    Object.assign(process.env, previous)
    loaded.cleanup()
  }
})

test('Cognito email verification display accepts boolean and string claims without trusting form fields', () => {
  const auth = src('src/app/AuthContext.tsx')
  const handler = src('amplify/functions/role-applications/handler.ts')
  assert.match(auth, /emailVerifiedClaim === true \|\| emailVerifiedClaim === 'true'/)
  assert.match(handler, /new AdminGetUserCommand\(\{ UserPoolId: userPoolId, Username: applicantUsername \}\)/)
  assert.match(handler, /attribute\.Name === 'email_verified'/)
  assert.match(handler, /emailVerified\?\.toLowerCase\(\) !== 'true'/)
  const schema = src('amplify/data/resource.ts')
  const submitArgs = schema.slice(schema.indexOf('submitRoleApplication: a'), schema.indexOf('listMyRoleApplications: a'))
  assert.doesNotMatch(submitArgs, /email_verified|emailVerified/)
  assert.doesNotMatch(src('src/lib/api.ts').slice(src('src/lib/api.ts').indexOf('export async function submitRoleApplication'), src('src/lib/api.ts').indexOf('export async function listMyRoleApplications')), /email_verified|emailVerified|applicantUserId/)
})

