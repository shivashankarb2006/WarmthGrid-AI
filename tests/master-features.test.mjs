import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { loadTsModule, REPO_ROOT, withMockDdb } from './helpers/testHarness.mjs'

const require = createRequire(`${REPO_ROOT}/package.json`)
const { CognitoIdentityProviderClient } = require('@aws-sdk/client-cognito-identity-provider')

const ADMIN_ID = {
  sub: '11111111-1111-4111-8111-111111111111',
  username: 'admin-user',
  claims: {
    sub: '11111111-1111-4111-8111-111111111111',
    'cognito:groups': ['Admins'],
    email: 'admin@warmthgrid.example',
    name: 'Admin Tester',
  },
}

const DONOR_ID = {
  sub: '22222222-2222-4222-8222-222222222222',
  username: 'donor-user',
  claims: {
    sub: '22222222-2222-4222-8222-222222222222',
    'cognito:groups': ['Donors'],
    email: 'donor@warmthgrid.example',
    name: 'Donor Tester',
  },
}

const OTHER_DONOR_ID = {
  sub: '33333333-3333-4333-8333-333333333333',
  username: 'other-donor',
  claims: {
    sub: '33333333-3333-4333-8333-333333333333',
    'cognito:groups': ['Donors'],
    email: 'other@warmthgrid.example',
    name: 'Other Donor',
  },
}

function withEnv(vars, fn) {
  const previous = {}
  for (const [k, v] of Object.entries(vars)) {
    previous[k] = process.env[k]
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(previous)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    })
}

test('email templates render all 9 events safely with HTML escaping and CRLF stripping', async () => {
  const mod = await loadTsModule('amplify/functions/shared/emailTemplates.ts')
  try {
    const events = [
      'welcome',
      'application_submitted',
      'application_approved',
      'application_rejected',
      'donation_registered',
      'donation_status_changed',
      'support_submitted',
      'support_reply',
      'account_security',
    ]
    for (const eventType of events) {
      const rendered = mod.exports.renderEmailTemplate(eventType, {
        recipientName: '<script>alert(1)</script>\r\nInjected',
        applicationType: 'Volunteer',
        applicationId: 'app-1',
        remarks: '<b>Note</b>',
        donationId: 'don-1',
        category: 'Winter Coats',
        quantity: 10,
        centreName: 'North Hub',
        status: 'available',
        ticketId: 'sup-1',
        ticketSubject: 'Test\r\nSubject',
        messagePreview: '<img src=x onerror=alert(1)>',
        securityAction: 'Email updated',
        actionUrl: 'javascript:alert(1)',
      })
      assert.ok(rendered.subject.length > 0, `Missing subject for ${eventType}`)
      assert.ok(!rendered.subject.includes('\r') && !rendered.subject.includes('\n'))
      assert.ok(!rendered.html.includes('<script>'))
      assert.ok(!rendered.html.includes('javascript:alert'))
      assert.ok(!rendered.html.includes('<img src=x'))
      assert.ok(rendered.text.length > 0)
    }
  } finally {
    mod.cleanup()
  }
})

test('sendNotificationEmail reports skipped_unconfigured honestly, deduplicates, and masks sandbox errors', async () => {
  const mod = await loadTsModule('amplify/functions/shared/emailService.ts')
  try {
    await withEnv(
      { SES_SENDER_EMAIL: undefined, SES_SANDBOX_MODE: 'true' },
      async () => {
        const unconf = await mod.exports.sendNotificationEmail({
          eventType: 'welcome',
          toEmail: 'user@example.org',
          data: { recipientName: 'Alice' },
        })
        assert.equal(unconf.status, 'skipped_unconfigured')
      },
    )

    await withEnv(
      { SES_SENDER_EMAIL: 'noreply@warmthgrid.example', SES_SANDBOX_MODE: 'true' },
      async () => {
        mod.exports.resetEmailDedupeCacheForTests()
        let sendCalls = 0
        const okTransport = {
          send: async () => {
            sendCalls += 1
            return { messageId: 'ses-msg-1' }
          },
        }
        const sent = await mod.exports.sendNotificationEmail(
          {
            eventType: 'donation_registered',
            toEmail: 'donor@example.org',
            dedupeKey: 'don-1',
            data: { donationId: 'don-1', category: 'Blankets', quantity: 5 },
          },
          okTransport,
        )
        assert.equal(sent.status, 'sent')
        assert.equal(sent.messageId, 'ses-msg-1')

        const dup = await mod.exports.sendNotificationEmail(
          {
            eventType: 'donation_registered',
            toEmail: 'donor@example.org',
            dedupeKey: 'don-1',
            data: { donationId: 'don-1' },
          },
          okTransport,
        )
        assert.equal(dup.status, 'skipped_duplicate')
        assert.equal(sendCalls, 1)

        const badEmail = await mod.exports.sendNotificationEmail(
          {
            eventType: 'welcome',
            toEmail: 'not-an-email\r\nbcc:x@y.z',
            data: {},
          },
          okTransport,
        )
        assert.equal(badEmail.status, 'failed')

        const fail = await mod.exports.sendNotificationEmail(
          {
            eventType: 'welcome',
            toEmail: 'unverified@example.org',
            data: {},
          },
          {
            send: async () => {
              throw new Error('MessageRejected')
            },
          },
        )
        assert.equal(fail.status, 'failed')
        assert.match(fail.reason, /sandbox/i)
      },
    )
  } finally {
    mod.cleanup()
  }
})

test('userOperations enforces ownership, blocks role escalation, verifies Cognito email, and guards Admin operations', async () => {
  const mod = await loadTsModule('amplify/functions/user-operations/handler.ts')
  const origCognitoSend = CognitoIdentityProviderClient.prototype.send
  try {
    await withEnv(
      {
        USER_TABLE_NAME: 'UserTable',
        ACTIVITY_LOG_TABLE_NAME: 'ActivityTable',
        USER_POOL_ID: 'ap-south-1_TESTPOOL',
        NOTIFICATION_TABLE_NAME: 'NotificationTable',
      },
      async () => {
        const userRecord = {
          id: DONOR_ID.sub,
          ownerId: DONOR_ID.sub,
          email: 'donor@warmthgrid.example',
          displayName: 'Donor Tester',
          role: 'donor',
          isActive: true,
          createdAt: '2026-12-01T00:00:00.000Z',
        }

        const calls = []
        await withMockDdb(
          (cmd) => {
            calls.push(cmd)
            const name = cmd.constructor.name
            if (name === 'GetCommand') {
              if (cmd.input.Key.id === DONOR_ID.sub) return { Item: userRecord }
              if (cmd.input.Key.id === OTHER_DONOR_ID.sub) return { Item: { ...userRecord, id: OTHER_DONOR_ID.sub } }
              return { Item: undefined }
            }
            if (name === 'UpdateCommand') {
              if (cmd.input.Key.id === DONOR_ID.sub) {
                return {
                  Attributes: {
                    ...userRecord,
                    displayName: cmd.input.ExpressionAttributeValues[':displayName'] ?? userRecord.displayName,
                    email: cmd.input.ExpressionAttributeValues[':email'] ?? userRecord.email,
                    phoneMasked: cmd.input.ExpressionAttributeValues[':phone'] ?? userRecord.phoneMasked,
                  },
                }
              }
              return {
                Attributes: {
                  ...userRecord,
                  id: cmd.input.Key.id,
                  isActive: cmd.input.ExpressionAttributeValues[':active'],
                },
              }
            }
            if (name === 'QueryCommand') {
              assert.equal(cmd.input.IndexName, 'byRole')
              return { Items: cmd.input.ExpressionAttributeValues[':role'] === 'donor' ? [userRecord] : [] }
            }
            return {}
          },
          async () => {
            // Top-level fieldName compatibility.
            const profile = await mod.exports.handler({
              fieldName: 'getMyProfile',
              identity: DONOR_ID,
            })
            assert.equal(profile.id, DONOR_ID.sub)
            assert.equal(profile.role, 'donor')

            // Forbidden field escalation must fail closed.
            for (const badField of ['role', 'email', 'isActive', 'ownerId', 'shelterId', 'volunteerId', 'centreId', 'groups', 'id']) {
              await assert.rejects(
                () =>
                  mod.exports.handler({
                    fieldName: 'updateMyProfile',
                    arguments: { displayName: 'Safe Name', [badField]: 'admin' },
                    identity: DONOR_ID,
                  }),
                /cannot be modified directly/i,
              )
            }

            const updated = await mod.exports.handler({
              fieldName: 'updateMyProfile',
              arguments: { displayName: 'Updated Donor', phoneMasked: '+91 90000 00001' },
              identity: DONOR_ID,
            })
            assert.equal(updated.displayName, 'Updated Donor')

            // syncMyVerifiedEmail must reject unverified email and sub mismatch.
            CognitoIdentityProviderClient.prototype.send = async () => ({
              UserAttributes: [
                { Name: 'sub', Value: DONOR_ID.sub },
                { Name: 'email', Value: 'new@warmthgrid.example' },
                { Name: 'email_verified', Value: 'false' },
              ],
            })
            await assert.rejects(
              () => mod.exports.handler({ fieldName: 'syncMyVerifiedEmail', identity: DONOR_ID }),
              /verified in Cognito/i,
            )

            CognitoIdentityProviderClient.prototype.send = async () => ({
              UserAttributes: [
                { Name: 'sub', Value: OTHER_DONOR_ID.sub },
                { Name: 'email', Value: 'new@warmthgrid.example' },
                { Name: 'email_verified', Value: 'true' },
              ],
            })
            await assert.rejects(
              () => mod.exports.handler({ fieldName: 'syncMyVerifiedEmail', identity: DONOR_ID }),
              /identity mismatch/i,
            )

            CognitoIdentityProviderClient.prototype.send = async () => ({
              UserAttributes: [
                { Name: 'sub', Value: DONOR_ID.sub },
                { Name: 'email', Value: 'verified@warmthgrid.example' },
                { Name: 'email_verified', Value: 'true' },
              ],
            })
            const synced = await mod.exports.handler({
              fieldName: 'syncMyVerifiedEmail',
              identity: DONOR_ID,
            })
            assert.equal(synced.email, 'verified@warmthgrid.example')

            // Non-Admin rejected from adminListUsers & adminSetUserActiveStatus.
            await assert.rejects(
              () => mod.exports.handler({ fieldName: 'adminListUsers', arguments: {}, identity: DONOR_ID }),
              /Only Admins/i,
            )
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'adminSetUserActiveStatus',
                  arguments: { userId: OTHER_DONOR_ID.sub, isActive: false },
                  identity: DONOR_ID,
                }),
              /Only Admins/i,
            )

            // Admin cannot deactivate self.
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'adminSetUserActiveStatus',
                  arguments: { userId: ADMIN_ID.sub, isActive: false },
                  identity: ADMIN_ID,
                }),
              /own account/i,
            )

            const listed = await mod.exports.handler({
              fieldName: 'adminListUsers',
              arguments: {},
              identity: ADMIN_ID,
            })
            assert.equal(listed.length, 1)

            const toggled = await mod.exports.handler({
              fieldName: 'adminSetUserActiveStatus',
              arguments: { userId: OTHER_DONOR_ID.sub, isActive: false },
              identity: ADMIN_ID,
            })
            assert.equal(toggled.isActive, false)
            assert.ok(calls.some((c) => c.constructor.name === 'TransactWriteCommand'))
          },
        )
      },
    )
  } finally {
    CognitoIdentityProviderClient.prototype.send = origCognitoSend
    mod.cleanup()
  }
})

test('supportOperations enforces ownership, sanitization, dedupe lock, and Closed-ticket rules', async () => {
  const mod = await loadTsModule('amplify/functions/support-operations/handler.ts')
  try {
    await withEnv(
      {
        SUPPORT_TICKET_TABLE_NAME: 'SupportTicketTable',
        SUPPORT_MESSAGE_TABLE_NAME: 'SupportMessageTable',
        ACTIVITY_LOG_TABLE_NAME: 'ActivityTable',
        NOTIFICATION_TABLE_NAME: 'NotificationTable',
      },
      async () => {
        const tickets = new Map()
        const messages = []
        const notifications = []
        let lastTx = null

        await withMockDdb(
          (cmd) => {
            const name = cmd.constructor.name
            if (name === 'TransactWriteCommand') {
              lastTx = cmd.input.TransactItems
              for (const item of cmd.input.TransactItems) {
                if (item.Put?.TableName === 'SupportTicketTable' && item.Put.Item.recordType === 'ticket') {
                  tickets.set(item.Put.Item.id, item.Put.Item)
                }
                if (item.Put?.TableName === 'SupportMessageTable') {
                  messages.push(item.Put.Item)
                }
                if (item.Update?.TableName === 'SupportTicketTable') {
                  const t = tickets.get(item.Update.Key.id)
                  if (t) {
                    const vals = item.Update.ExpressionAttributeValues
                    t.status = vals[':nextStatus'] ?? vals[':status']
                    if (vals[':one']) t.messageCount += 1
                    if (vals[':assignedAdmin']) {
                      t.assignedAdminUserId = vals[':assignedAdmin']
                    } else if (item.Update.UpdateExpression?.includes('REMOVE assignedAdminUserId')) {
                      delete t.assignedAdminUserId
                    }
                  }
                }
              }
              return {}
            }
            if (name === 'PutCommand' && cmd.input.TableName === 'NotificationTable') {
              notifications.push(cmd.input.Item)
              return {}
            }
            if (name === 'GetCommand') {
              return { Item: tickets.get(cmd.input.Key.id) }
            }
            if (name === 'QueryCommand') {
              if (cmd.input.TableName === 'SupportMessageTable') {
                return { Items: messages.filter((m) => m.ticketId === cmd.input.ExpressionAttributeValues[':ticketId']) }
              }
              const sub = cmd.input.ExpressionAttributeValues[':sub']
              const items = [...tickets.values()].filter((t) => (sub ? t.requesterUserId === sub : true))
              return { Items: items }
            }
            if (name === 'UpdateCommand') {
              const t = tickets.get(cmd.input.Key.id)
              t.status = cmd.input.ExpressionAttributeValues[':status']
              return { Attributes: t }
            }
            return {}
          },
          async () => {
            const created = await mod.exports.handler({
              fieldName: 'createSupportRequest',
              arguments: {
                category: 'donation',
                subject: 'Need\u0007 help with drop-off',
                message: 'Can I bring coats after 6pm?\u0000',
                clientRequestId: 'req-123',
              },
              identity: DONOR_ID,
            })
            assert.equal(created.ticket.status, 'Open')
            assert.equal(created.emailStatus, 'skipped_unconfigured')
            assert.ok(!created.ticket.subject.includes('\u0007'))
            assert.ok(!created.message.body.includes('\u0000'))
            assert.ok(lastTx.some((i) => i.Put?.Item?.recordType === 'dedupeLock'))
            assert.ok(notifications.some((n) => n.type === 'support_submitted' && n.emailStatus === 'skipped_unconfigured'))

            // Cross-user access denied.
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'getSupportConversation',
                  arguments: { ticketId: created.ticket.id },
                  identity: OTHER_DONOR_ID,
                }),
              /only your own support conversations/i,
            )

            // Non-Admin rejected from adminListSupportRequests & adminUpdateSupportStatus.
            await assert.rejects(
              () => mod.exports.handler({ fieldName: 'adminListSupportRequests', arguments: {}, identity: DONOR_ID }),
              /Only Admins/i,
            )
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'adminUpdateSupportStatus',
                  arguments: { ticketId: created.ticket.id, status: 'Closed' },
                  identity: DONOR_ID,
                }),
              /Only Admins/i,
            )

            // Admin reply transitions ticket to WaitingForUser.
            const adminReply = await mod.exports.handler({
              fieldName: 'replySupportRequest',
              arguments: { ticketId: created.ticket.id, message: 'Yes, until 8pm.', clientMessageId: 'm1' },
              identity: ADMIN_ID,
            })
            assert.equal(adminReply.ticket.status, 'WaitingForUser')

            // Donor reply transitions ticket back to Open.
            const donorReply = await mod.exports.handler({
              fieldName: 'replySupportRequest',
              arguments: { ticketId: created.ticket.id, message: 'Thank you!', clientMessageId: 'm2' },
              identity: DONOR_ID,
            })
            assert.equal(donorReply.ticket.status, 'Open')

            // Closing ticket blocks non-Admin replies.
            await mod.exports.handler({
              fieldName: 'adminUpdateSupportStatus',
              arguments: { ticketId: created.ticket.id, status: 'Closed' },
              identity: ADMIN_ID,
            })
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'replySupportRequest',
                  arguments: { ticketId: created.ticket.id, message: 'Late reply' },
                  identity: DONOR_ID,
                }),
              /conversation is closed/i,
            )
          },
        )
      },
    )
  } finally {
    mod.cleanup()
  }
})

test('notificationOperations enforces deterministic dedupe, caller scoping, and Admin-only announcements', async () => {
  const notifShared = await loadTsModule('amplify/functions/shared/notifications.ts')
  const mod = await loadTsModule('amplify/functions/notification-operations/handler.ts')
  try {
    const a = notifShared.exports.buildNotificationItem({
      recipientUserId: DONOR_ID.sub,
      type: 'donation_registered',
      title: 'Registered',
      message: 'Body',
      dedupeKey: 'same-key',
      linkPath: '//evil.example/phish',
    })
    const b = notifShared.exports.buildNotificationItem({
      recipientUserId: DONOR_ID.sub,
      type: 'donation_registered',
      title: 'Registered',
      message: 'Body',
      dedupeKey: 'same-key',
      linkPath: '/donations',
    })
    assert.equal(a.id, b.id)
    assert.equal(a.linkPath, undefined)
    assert.equal(b.linkPath, '/donations')

    await withEnv({ NOTIFICATION_TABLE_NAME: 'NotificationTable' }, async () => {
      const store = new Map([[b.id, { ...b }]])
      await withMockDdb(
        (cmd) => {
          const name = cmd.constructor.name
          if (name === 'QueryCommand') {
            const sub = cmd.input.ExpressionAttributeValues[':sub']
            const onlyUnread = cmd.input.FilterExpression?.includes('isRead')
            const items = [...store.values()].filter(
              (n) => n.recipientUserId === sub && (!onlyUnread || !n.isRead),
            )
            return { Items: items }
          }
          if (name === 'UpdateCommand') {
            const item = store.get(cmd.input.Key.id)
            if (!item || item.recipientUserId !== cmd.input.ExpressionAttributeValues[':sub']) {
              const err = new Error('Cond failed')
              err.name = 'ConditionalCheckFailedException'
              throw err
            }
            item.isRead = true
            return { Attributes: item }
          }
          if (name === 'PutCommand') {
            store.set(cmd.input.Item.id, cmd.input.Item)
            return {}
          }
          return {}
        },
        async () => {
          const page = await mod.exports.handler({
            fieldName: 'listMyNotifications',
            arguments: { limit: 10 },
            identity: DONOR_ID,
          })
          assert.equal(page.items.length, 1)
          assert.equal(page.unreadCount, 1)

          await assert.rejects(
            () =>
              mod.exports.handler({
                fieldName: 'markNotificationRead',
                arguments: { notificationId: b.id },
                identity: OTHER_DONOR_ID,
              }),
            /does not belong to your account/i,
          )

          await assert.rejects(
            () =>
              mod.exports.handler({
                fieldName: 'adminCreateAnnouncement',
                arguments: { recipientUserId: DONOR_ID.sub, title: 'Hi', message: 'Test' },
                identity: DONOR_ID,
              }),
            /Only Admins/i,
          )

          const marked = await mod.exports.handler({
            fieldName: 'markAllNotificationsRead',
            identity: DONOR_ID,
          })
          assert.equal(marked.updatedCount, 1)
          assert.equal(marked.unreadCount, 0)

          const announced = await mod.exports.handler({
            fieldName: 'adminCreateAnnouncement',
            arguments: {
              recipientUserId: DONOR_ID.sub,
              title: 'Centre Opening',
              message: 'New winter hub is open.',
              linkPath: '/donations',
            },
            identity: ADMIN_ID,
          })
          assert.equal(announced.type, 'admin_announcement')
        },
      )
    })
  } finally {
    notifShared.cleanup()
    mod.cleanup()
  }
})

test('donationOperations supports cancelMyDonation atomically and blocks unauthorized status updates', async () => {
  const mod = await loadTsModule('amplify/functions/donation-operations/handler.ts')
  try {
    await withEnv(
      {
        DONATION_TABLE_NAME: 'DonationTable',
        COLLECTION_CENTRE_TABLE_NAME: 'CentreTable',
        ACTIVITY_LOG_TABLE_NAME: 'ActivityTable',
        USER_TABLE_NAME: 'UserTable',
      },
      async () => {
        const donation = {
          id: 'don-1',
          donorUserId: DONOR_ID.sub,
          donorName: 'Donor Tester',
          donorDisplayLabel: 'Individual Donor',
          donorType: 'Individual',
          category: 'Winter Coats',
          itemLabel: 'Parkas',
          quantityTotal: 10,
          quantityAvailable: 10,
          condition: 'New',
          sizeSummary: 'Adult M-L',
          centreId: 'ctr-1',
          status: 'available',
          unit: 'coats',
          loggedAt: '2026-12-19',
        }
        const centre = {
          id: 'ctr-1',
          capacityUsed: 20,
          capacityMax: 100,
          status: 'open',
        }
        let txItems = null
        await withMockDdb(
          (cmd) => {
            const name = cmd.constructor.name
            if (name === 'GetCommand') {
              if (cmd.input.TableName === 'DonationTable') return { Item: { ...donation } }
              if (cmd.input.TableName === 'CentreTable') return { Item: { ...centre } }
            }
            if (name === 'TransactWriteCommand') {
              txItems = cmd.input.TransactItems
              return {}
            }
            return {}
          },
          async () => {
            // Cross-donor cancel must fail.
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'cancelMyDonation',
                  arguments: { donationId: 'don-1', reason: 'test' },
                  identity: OTHER_DONOR_ID,
                }),
              /only your own donations/i,
            )

            // Non-Admin adminUpdateDonationStatus must fail.
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'adminUpdateDonationStatus',
                  arguments: { donationId: 'don-1', status: 'inspected' },
                  identity: DONOR_ID,
                }),
              /Only Admins/i,
            )

            // Owner cancel succeeds atomically and decrements centre capacity.
            const cancelled = await mod.exports.handler({
              fieldName: 'cancelMyDonation',
              arguments: { donationId: 'don-1', reason: 'Mistake' },
              identity: DONOR_ID,
            })
            assert.equal(cancelled.status, 'cancelled')
            assert.ok(txItems.some((i) => i.Update?.TableName === 'CentreTable'))
            assert.ok(txItems.some((i) => i.Put?.TableName === 'ActivityTable'))

            // Admin update status succeeds on non-cancelled donation.
            const updated = await mod.exports.handler({
              fieldName: 'adminUpdateDonationStatus',
              arguments: { donationId: 'don-1', status: 'inspected', notes: 'Checked at desk' },
              identity: ADMIN_ID,
            })
            assert.equal(updated.status, 'inspected')

            // Allocated donation cannot be cancelled by donor.
            donation.quantityAvailable = 5
            await assert.rejects(
              () =>
                mod.exports.handler({
                  fieldName: 'cancelMyDonation',
                  arguments: { donationId: 'don-1' },
                  identity: DONOR_ID,
                }),
              /partially or fully allocated cannot be cancelled/i,
            )
          },
        )
      },
    )
  } finally {
    mod.cleanup()
  }
})
