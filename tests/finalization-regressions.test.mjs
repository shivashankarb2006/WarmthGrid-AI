import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { loadTsModule, withMockDdb } from './helpers/testHarness.mjs'

async function withEnv(vars, fn) {
  const prev = {}
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k]
    process.env[k] = v
  }
  try {
    return await fn()
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

const ADMIN_ID = {
  sub: '11111111-1111-4111-8111-111111111111',
  username: 'admin-user',
  groups: ['Admins'],
  claims: { sub: '11111111-1111-4111-8111-111111111111', 'cognito:groups': ['Admins'], email: 'admin@example.invalid', name: 'Admin' },
}

const DONOR_ID = {
  sub: '22222222-2222-4222-8222-222222222222',
  username: 'donor-user',
  groups: ['Donors'],
  claims: { sub: '22222222-2222-4222-8222-222222222222', 'cognito:groups': ['Donors'], email: 'donor@example.invalid', name: 'Donor' },
}

test('support-operations ignores AWS Lambda Context arg, redacts ticket subject from ActivityLog, and maps skipped_duplicate', async () => {
  const mod = await loadTsModule('amplify/functions/support-operations/handler.ts')
  try {
    await withEnv(
      {
        SUPPORT_TICKET_TABLE_NAME: 'SupportTicketTable',
        SUPPORT_MESSAGE_TABLE_NAME: 'SupportMessageTable',
        ACTIVITY_LOG_TABLE_NAME: 'ActivityLogTable',
        NOTIFICATION_TABLE_NAME: 'NotificationTable',
        SES_SENDER_EMAIL: 'sender@example.invalid',
        SUPPORT_ADMIN_EMAIL: 'ops@example.invalid',
      },
      async () => {
        const tickets = new Map()
        let activityItem = null
        let lastReplyCond = ''
        let lastReplyUpdateExpr = ''

        await withMockDdb(
          (cmd) => {
            const name = cmd.constructor.name
            if (name === 'TransactWriteCommand') {
              for (const item of cmd.input.TransactItems) {
                if (item.Put?.TableName === 'SupportTicketTable' && item.Put.Item.recordType === 'ticket') {
                  tickets.set(item.Put.Item.id, item.Put.Item)
                }
                if (item.Put?.TableName === 'ActivityLogTable') {
                  activityItem = item.Put.Item
                }
                if (item.Update?.TableName === 'SupportTicketTable') {
                  lastReplyCond = item.Update.ConditionExpression
                  lastReplyUpdateExpr = item.Update.UpdateExpression
                }
              }
              return {}
            }
            if (name === 'GetCommand') {
              return { Item: tickets.get(cmd.input.Key.id) }
            }
            return {}
          },
          async () => {
            // Pass a truthy Lambda Context object as 2nd parameter.
            const fakeLambdaContext = { awsRequestId: 'req-abc', functionName: 'support-ops' }
            const created = await mod.exports.handler(
              {
                fieldName: 'createSupportRequest',
                arguments: {
                  category: 'account',
                  subject: 'PRIVATE_USER_PHONE_99999',
                  message: 'Need help',
                },
                identity: DONOR_ID,
              },
              fakeLambdaContext,
            )
            assert.equal(created.emailStatus, 'skipped_unconfigured')
            assert.ok(activityItem)
            assert.ok(!activityItem.detail.includes('PRIVATE_USER_PHONE_99999'))

            // Non-admin reply ConditionExpression guards against concurrent close.
            await mod.exports.handler({
              fieldName: 'replySupportRequest',
              arguments: { ticketId: created.ticket.id, message: 'Follow-up' },
              identity: DONOR_ID,
            })
            assert.match(lastReplyCond, /#status <> :closed/)

            // Explicit empty string clears assignedAdminUserId.
            const unassigned = await mod.exports.handler({
              fieldName: 'adminUpdateSupportStatus',
              arguments: { ticketId: created.ticket.id, status: 'Open', assignedAdminUserId: '' },
              identity: ADMIN_ID,
            })
            assert.equal(unassigned.assignedAdminUserId, null)
            assert.match(lastReplyUpdateExpr, /REMOVE assignedAdminUserId/)
          },
        )

        // Failed reply transaction must NOT invoke emailTransport.
        let emailCalls = 0
        const customHandler = mod.exports.createSupportOperationsHandler({
          send: async () => {
            emailCalls += 1
            return { messageId: 'msg-1' }
          },
        })
        await withMockDdb(
          (cmd) => {
            if (cmd.constructor.name === 'GetCommand') {
              return {
                Item: {
                  id: 'sup-fail',
                  __typename: 'SupportTicket',
                  recordType: 'ticket',
                  requesterUserId: DONOR_ID.sub,
                  requesterEmail: 'donor@example.invalid',
                  requesterName: 'Donor',
                  requesterRole: 'donor',
                  category: 'general',
                  subject: 'Test',
                  status: 'Open',
                  messageCount: 1,
                  lastMessageAt: new Date().toISOString(),
                  adminScope: 'ALL',
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              }
            }
            if (cmd.constructor.name === 'TransactWriteCommand') {
              const err = new Error('conflict')
              err.name = 'TransactionCanceledException'
              throw err
            }
            return {}
          },
          async () => {
            await assert.rejects(() =>
              customHandler({
                fieldName: 'replySupportRequest',
                arguments: { ticketId: 'sup-fail', message: 'Admin note' },
                identity: ADMIN_ID,
              }),
            )
            assert.equal(emailCalls, 0)
          },
        )
      },
    )
  } finally {
    mod.cleanup()
  }
})

test('allocation-engine rejects non-allocatable donation statuses and updates Donation.status atomically', async () => {
  const mod = await loadTsModule('amplify/functions/allocation-engine/handler.ts')
  try {
    await withEnv(
      {
        DONATION_TABLE_NAME: 'DonationTable',
        SHELTER_REQUEST_TABLE_NAME: 'ShelterRequestTable',
        SHELTER_TABLE_NAME: 'ShelterTable',
        COLLECTION_CENTRE_TABLE_NAME: 'CentreTable',
        ALLOCATION_TABLE_NAME: 'AllocationTable',
        DELIVERY_TABLE_NAME: 'DeliveryTable',
        ACTIVITY_LOG_TABLE_NAME: 'ActivityLogTable',
      },
      async () => {
        const makeFixture = (donationStatus, qtyAvail = 10) => ({
          DonationTable: {
            'don-1': { id: 'don-1', category: 'Blankets', quantityTotal: 20, quantityAvailable: qtyAvail, centreId: 'ctr-1', status: donationStatus },
          },
          ShelterRequestTable: {
            'req-1': { id: 'req-1', shelterId: 'sh-1', category: 'Blankets', quantityRequested: 10, quantityFulfilled: 0, urgency: 'high' },
          },
          ShelterTable: {
            'sh-1': { id: 'sh-1', name: 'North Shelter', district: 'North', overnightTempC: 2, ownershipVersion: 1, reassignmentInProgress: false },
          },
          CentreTable: {
            'ctr-1': { id: 'ctr-1', name: 'Central Hub', district: 'Central' },
          },
        })

        // Reject uninspected / registered donation.
        const regFixture = makeFixture('registered')
        await withMockDdb(
          (cmd) => ({ Item: regFixture[cmd.input.TableName]?.[cmd.input.Key.id] }),
          async () => {
            await assert.rejects(
              () => mod.exports.handler({ fieldName: 'stageAllocation', arguments: { requestId: 'req-1', donationId: 'don-1', units: 5 }, identity: ADMIN_ID }),
              /cannot be allocated/i,
            )
          },
        )

        // Full remaining stock sets status to depleted; partial sets status to allocated.
        for (const [qtyAvail, units, expectedStatus] of [
          [10, 10, 'depleted'],
          [20, 5, 'allocated'],
        ]) {
          const fixture = makeFixture('available', qtyAvail)
          let donationUpdate = null
          await withMockDdb(
            (cmd) => {
              if (cmd.constructor.name === 'GetCommand') {
                return { Item: fixture[cmd.input.TableName]?.[cmd.input.Key.id] }
              }
              if (cmd.constructor.name === 'TransactWriteCommand') {
                donationUpdate = cmd.input.TransactItems.find((i) => i.Update?.TableName === 'DonationTable')?.Update
              }
              return {}
            },
            async () => {
              await mod.exports.handler({ fieldName: 'stageAllocation', arguments: { requestId: 'req-1', donationId: 'don-1', units }, identity: ADMIN_ID })
              assert.equal(donationUpdate.ExpressionAttributeValues[':nextDonationStatus'], expectedStatus)
              assert.match(donationUpdate.ConditionExpression, /#status IN \(:statusAvailable, :statusAllocated\)/)
            },
          )
        }
      },
    )
  } finally {
    mod.cleanup()
  }
})

test('shared volunteerCapacity rejects prototype keys and notifications sanitize linkPath and swallow transient errors', async () => {
  const capMod = await loadTsModule('amplify/functions/shared/volunteerCapacity.ts')
  const notifMod = await loadTsModule('amplify/functions/shared/notifications.ts')
  try {
    assert.throws(() => capMod.exports.assertVolunteerCapacityFits('toString', 10, 1), /Unsupported volunteer vehicle type/)
    assert.throws(() => capMod.exports.assertVolunteerCapacityFits('constructor', 10, 1), /Unsupported volunteer vehicle type/)

    const badLink = notifMod.exports.buildNotificationItem({
      recipientUserId: DONOR_ID.sub,
      type: 'admin_announcement',
      title: 'Update',
      message: 'Body',
      linkPath: '/\\evil.example',
    })
    assert.equal(badLink.linkPath, undefined)

    const ctrlLink = notifMod.exports.buildNotificationItem({
      recipientUserId: DONOR_ID.sub,
      type: 'admin_announcement',
      title: 'Update',
      message: 'Body',
      linkPath: '/dashboard\nHeader:x',
    })
    assert.equal(ctrlLink.linkPath, undefined)

    const ok = await notifMod.exports.tryWriteNotification(
      {
        send: async () => {
          const err = new Error('throttled')
          err.name = 'ThrottlingException'
          throw err
        },
      },
      { recipientUserId: DONOR_ID.sub, type: 'donation_registered', title: 'Hi', message: 'Saved' },
      'NotificationTable',
    )
    assert.equal(ok, false)
  } finally {
    capMod.cleanup()
    notifMod.cleanup()
  }
})

test('frontend finalization contracts preserve manifest wiring, responsive headers, AA contrast, and cancelled exclusion', () => {
  const landing = fs.readFileSync('src/pages/LandingPage.tsx', 'utf8')
  const brand = fs.readFileSync('src/components/layout/BrandMark.tsx', 'utf8')
  const delivery = fs.readFileSync('src/components/deliveries/OperationalDeliveryPanel.tsx', 'utf8')
  const analytics = fs.readFileSync('src/components/dashboard/OperationalAnalyticsPanel.tsx', 'utf8')
  const dashboard = fs.readFileSync('src/components/dashboard/OperationalDashboardPanel.tsx', 'utf8')
  const bell = fs.readFileSync('src/components/notifications/NotificationBell.tsx', 'utf8')
  const apps = fs.readFileSync('src/pages/AdminApplicationsPage.tsx', 'utf8')
  const css = fs.readFileSync('src/index.css', 'utf8')

  assert.match(landing, /className="hidden items-center gap-6 whitespace-nowrap text-sm font-medium text-ink-muted lg:flex"/)
  assert.match(landing, /className="hidden xl:inline-flex"/)
  assert.match(brand, /whitespace-nowrap/)
  assert.match(delivery, /getMyAssignedDeliveryManifest/)
  assert.match(delivery, /volunteerById\.has\(delivery\.volunteerId\)/)
  assert.match(delivery, /View Manifest/)
  assert.match(analytics, /row\.status !== 'cancelled'/)
  assert.match(dashboard, /item\.status !== 'cancelled'/)
  assert.match(bell, /fixed top-16 right-4 left-4/)
  assert.match(apps, /<Modal/)
  assert.match(apps, /reviewError/)
  assert.match(css, /--color-ink-subtle:\s*#596961/)

  const shelters = fs.readFileSync('src/pages/SheltersPage.tsx', 'utf8')
  const allocPanel = fs.readFileSync('src/components/allocation/OperationalAllocationPanel.tsx', 'utf8')
  const adminActivity = fs.readFileSync('src/pages/AdminActivityPage.tsx', 'utf8')
  assert.match(shelters, /Register Partner Shelter/)
  assert.match(shelters, /reassignShelterCoordinator/)
  assert.match(delivery, /Add Volunteer Profile/)
  assert.match(delivery, /Volunteer\.create/)
  assert.match(allocPanel, /listAuthorizedAllocations/)
  assert.match(allocPanel, /Staged Allocation History/)
  assert.match(allocPanel, /Insufficient Stock \/ Unmatched Requests/)
  assert.match(allocPanel, /Full Coverage/)
  assert.match(allocPanel, /Partial ·/)
  assert.match(adminActivity, /requestSequence/)
  assert.ok(fs.existsSync('AWS_ARCHITECTURE.md'))
  assert.ok(fs.existsSync('docs/diagrams/warmthgrid-aws-architecture.svg'))
})
