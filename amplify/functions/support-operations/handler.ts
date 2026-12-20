import { randomUUID } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb'
import { buildActivityLogItem } from '../shared/auditLog.js'
import {
  encodeBoundCursor,
  executeTransactChunks,
  parseBoundCursor,
  requireActiveUserWithRole,
  type BoundCursorScope,
} from '../shared/ddb.js'
import {
  requireNonEmptyText,
  requirePositiveInteger,
} from '../shared/domainValidation.js'
import { sendNotificationEmail, type EmailTransport } from '../shared/emailService.js'
import {
  getCallerGroups,
  getRequiredEnv,
  normalizeStoredSub,
  requireCallerSub,
  resolveAppSyncFieldName,
  type AppSyncIdentity,
} from '../shared/identity.js'
import { tryWriteNotification, type NotificationEmailStatus } from '../shared/notifications.js'

export const VALID_SUPPORT_CATEGORIES = [
  'general',
  'donation',
  'role_access',
  'shelter',
  'delivery',
  'account',
] as const
export type SupportCategory = (typeof VALID_SUPPORT_CATEGORIES)[number]

export const VALID_SUPPORT_STATUSES = [
  'Open',
  'InProgress',
  'WaitingForUser',
  'Resolved',
  'Closed',
] as const
export type SupportStatus = (typeof VALID_SUPPORT_STATUSES)[number]

interface AppSyncEvent<TArgs> {
  info?: { fieldName?: string }
  fieldName?: string
  arguments?: TArgs
  identity?: AppSyncIdentity
}

interface SupportTicketRecord {
  id: string
  __typename: 'SupportTicket'
  recordType: 'ticket'
  requesterUserId: string
  requesterEmail: string
  requesterName: string
  requesterRole: string
  category: SupportCategory
  subject: string
  status: SupportStatus
  assignedAdminUserId?: string
  messageCount: number
  lastMessageAt: string
  adminScope: 'ALL'
  createdAt: string
  updatedAt: string
}

interface SupportMessageRecord {
  id: string
  __typename: 'SupportMessage'
  ticketId: string
  senderUserId: string
  senderName: string
  senderRole: 'user' | 'admin'
  body: string
  createdAt: string
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const ALL_GROUPS = ['Admins', 'Donors', 'ShelterCoordinators', 'Volunteers'] as const

function requireAnyAuthenticatedGroup(identity?: AppSyncIdentity): string[] {
  const groups = getCallerGroups(identity)
  if (!groups.some((group) => (ALL_GROUPS as readonly string[]).includes(group))) {
    throw new Error('Unauthorized: Authenticated WarmthGrid role group is required.')
  }
  return groups
}

function sanitizeMessageText(value: string | null | undefined, label: string, maxLength: number): string {
  const trimmed = requireNonEmptyText(value, label, maxLength)
  // Strip ASCII control characters except newlines and tabs.
  return [...trimmed]
    .filter((ch) => {
      const code = ch.charCodeAt(0)
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)
    })
    .join('')
    .trim()
}

function resolveRequesterRole(groups: string[]): string {
  if (groups.includes('Admins')) return 'admin'
  if (groups.includes('ShelterCoordinators')) return 'shelter_coordinator'
  if (groups.includes('Volunteers')) return 'volunteer'
  return 'donor'
}

function projectTicket(record: SupportTicketRecord) {
  return {
    id: record.id,
    requesterUserId: record.requesterUserId,
    requesterName: record.requesterName,
    requesterEmail: record.requesterEmail,
    requesterRole: record.requesterRole,
    category: record.category,
    subject: record.subject,
    status: record.status,
    assignedAdminUserId: record.assignedAdminUserId ?? null,
    messageCount: record.messageCount,
    lastMessageAt: record.lastMessageAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function projectMessage(record: SupportMessageRecord) {
  return {
    id: record.id,
    ticketId: record.ticketId,
    senderUserId: record.senderUserId,
    senderName: record.senderName,
    senderRole: record.senderRole,
    body: record.body,
    createdAt: record.createdAt,
  }
}

function getCallerDisplayInfo(identity?: AppSyncIdentity) {
  const claims = identity?.claims ?? {}
  const email = typeof claims.email === 'string' && claims.email.trim()
    ? claims.email.trim().toLowerCase()
    : 'unverified@example.invalid'
  const name = typeof claims.name === 'string' && claims.name.trim()
    ? claims.name.trim().slice(0, 120)
    : identity?.username?.trim().slice(0, 120) || 'WarmthGrid User'
  return { email, name }
}

function toSchemaEmailStatus(
  status: 'sent' | 'skipped_unconfigured' | 'skipped_duplicate' | 'failed',
): NotificationEmailStatus {
  return status === 'skipped_duplicate' ? 'not_applicable' : status
}

async function handleCreateSupportRequest(
  args: {
    category: string
    subject: string
    message: string
    clientRequestId?: string | null
  },
  identity?: AppSyncIdentity,
  emailTransport?: EmailTransport | null,
) {
  const groups = requireAnyAuthenticatedGroup(identity)
  const callerSub = requireCallerSub(identity)
  const ticketTable = getRequiredEnv('SUPPORT_TICKET_TABLE_NAME')
  const messageTable = getRequiredEnv('SUPPORT_MESSAGE_TABLE_NAME')
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')
  const notificationTable = process.env.NOTIFICATION_TABLE_NAME?.trim()

  const category = requireNonEmptyText(args.category, 'Category', 40)
  if (!(VALID_SUPPORT_CATEGORIES as readonly string[]).includes(category)) {
    throw new Error(`Invalid support category: ${category}`)
  }
  const subject = sanitizeMessageText(args.subject, 'Subject', 160)
  const body = sanitizeMessageText(args.message, 'Message', 4000)
  const clientRequestId = args.clientRequestId?.trim().slice(0, 100) || undefined
  const { email, name } = getCallerDisplayInfo(identity)
  const requesterRole = resolveRequesterRole(groups)

  const ticketId = `sup-${randomUUID()}`
  const messageId = `msg-${randomUUID()}`
  const nowIso = new Date().toISOString()

  const ticket: SupportTicketRecord = {
    id: ticketId,
    __typename: 'SupportTicket',
    recordType: 'ticket',
    requesterUserId: callerSub,
    requesterEmail: email,
    requesterName: name,
    requesterRole,
    category: category as SupportCategory,
    subject,
    status: 'Open',
    messageCount: 1,
    lastMessageAt: nowIso,
    adminScope: 'ALL',
    createdAt: nowIso,
    updatedAt: nowIso,
  }

  const initialMessage: SupportMessageRecord = {
    id: messageId,
    __typename: 'SupportMessage',
    ticketId,
    senderUserId: callerSub,
    senderName: name,
    senderRole: groups.includes('Admins') ? 'admin' : 'user',
    body,
    createdAt: nowIso,
  }

  const txItems = [
    {
      Put: {
        TableName: ticketTable,
        Item: ticket,
        ConditionExpression: 'attribute_not_exists(id)',
      },
    },
    {
      Put: {
        TableName: messageTable,
        Item: initialMessage,
        ConditionExpression: 'attribute_not_exists(id)',
      },
    },
    {
      Put: {
        TableName: activityTable,
        Item: buildActivityLogItem({
          type: 'request',
          title: `Support request opened (${category})`,
          detail: 'A support conversation was opened.',
          actorUserId: callerSub,
          relatedEntityId: ticketId,
          nowIso,
        }),
      },
    },
  ]

  if (clientRequestId) {
    txItems.push({
      Put: {
        TableName: ticketTable,
        Item: {
          id: `dedupe-${callerSub}-${clientRequestId}`,
          __typename: 'SupportTicket',
          recordType: 'dedupeLock',
          ticketId,
          createdAt: nowIso,
        } as unknown as SupportTicketRecord,
        ConditionExpression: 'attribute_not_exists(id)',
      },
    })
  }

  await executeTransactChunks(
    ddb,
    txItems as never,
    25,
    'Duplicate support request detected or request could not be saved. Please refresh before retrying.',
  )

  const adminNotifyEmail = process.env.SUPPORT_ADMIN_EMAIL?.trim()
  const emailResult = adminNotifyEmail
    ? await sendNotificationEmail(
        {
          eventType: 'support_submitted',
          toEmail: adminNotifyEmail,
          dedupeKey: `email-support-submitted-${ticketId}`,
          data: {
            recipientName: 'WarmthGrid Admin',
            ticketId,
            ticketSubject: subject,
            messagePreview: body.slice(0, 200),
          },
        },
        emailTransport,
      )
    : { status: 'skipped_unconfigured' as const }
  const emailStatus = toSchemaEmailStatus(emailResult.status)

  if (notificationTable) {
    await tryWriteNotification(
      ddb,
      {
        recipientUserId: callerSub,
        type: 'support_submitted',
        title: 'Support request submitted',
        message: `We received "${subject}". You can track replies in Support & Messages.`,
        linkPath: '/support',
        dedupeKey: `support-created-${ticketId}`,
        relatedEntityId: ticketId,
        emailStatus,
        nowIso,
      },
      notificationTable,
    )
  }

  return {
    ticket: projectTicket(ticket),
    message: projectMessage(initialMessage),
    emailStatus,
  }
}

async function handleListSupportRequests(
  args: {
    status?: string | null
    category?: string | null
    limit?: number | null
    nextToken?: string | null
  },
  identity: AppSyncIdentity | undefined,
  adminMode: boolean,
) {
  const groups = requireAnyAuthenticatedGroup(identity)
  if (adminMode && !groups.includes('Admins')) {
    throw new Error('Unauthorized: Only Admins can list all support requests.')
  }
  const callerSub = requireCallerSub(identity)
  const ticketTable = getRequiredEnv('SUPPORT_TICKET_TABLE_NAME')
  const limit = args.limit != null ? requirePositiveInteger(args.limit, 'limit', 100) : 50
  const statusFilter = args.status?.trim() || undefined
  const categoryFilter = args.category?.trim() || undefined

  if (statusFilter && !(VALID_SUPPORT_STATUSES as readonly string[]).includes(statusFilter)) {
    throw new Error(`Invalid support status filter: ${statusFilter}`)
  }
  if (categoryFilter && !(VALID_SUPPORT_CATEGORIES as readonly string[]).includes(categoryFilter)) {
    throw new Error(`Invalid support category filter: ${categoryFilter}`)
  }

  const scope: BoundCursorScope = adminMode
    ? {
        operation: 'adminListSupportRequests',
        indexName: 'byAdmin',
        partitionKey: 'adminScope',
        partitionValue: `ALL|${statusFilter ?? '*'}|${categoryFilter ?? '*'}`,
      }
    : {
        operation: 'listMySupportRequests',
        indexName: 'byRequester',
        partitionKey: 'requesterUserId',
        partitionValue: `${callerSub}|${statusFilter ?? '*'}|${categoryFilter ?? '*'}`,
      }
  const cursor = parseBoundCursor(args.nextToken, scope)

  const filters: string[] = ['recordType = :ticketType']
  const exprNames: Record<string, string> = {}
  const exprValues: Record<string, unknown> = {
    ':ticketType': 'ticket',
    ...(adminMode ? { ':scope': 'ALL' } : { ':sub': callerSub }),
  }
  if (statusFilter) {
    exprNames['#status'] = 'status'
    exprValues[':status'] = statusFilter
    filters.push('#status = :status')
  }
  if (categoryFilter) {
    exprValues[':category'] = categoryFilter
    filters.push('category = :category')
  }

  const page = await ddb.send(
    new QueryCommand({
      TableName: ticketTable,
      IndexName: adminMode ? 'byAdmin' : 'byRequester',
      KeyConditionExpression: adminMode ? 'adminScope = :scope' : 'requesterUserId = :sub',
      FilterExpression: filters.join(' AND '),
      ...(Object.keys(exprNames).length > 0 ? { ExpressionAttributeNames: exprNames } : {}),
      ExpressionAttributeValues: exprValues,
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: cursor?.eks,
    }),
  )

  return {
    items: ((page.Items ?? []) as SupportTicketRecord[]).map(projectTicket),
    nextToken: encodeBoundCursor(scope, page.LastEvaluatedKey as Record<string, unknown> | undefined),
  }
}

async function loadAuthorizedTicket(
  ticketTable: string,
  ticketId: string,
  callerSub: string,
  isAdmin: boolean,
): Promise<SupportTicketRecord> {
  const res = await ddb.send(new GetCommand({ TableName: ticketTable, Key: { id: ticketId } }))
  const ticket = res.Item as SupportTicketRecord | undefined
  if (!ticket || ticket.recordType !== 'ticket') {
    throw new Error('Unauthorized: Support conversation was not found or access is denied.')
  }
  if (!isAdmin && ticket.requesterUserId !== callerSub) {
    throw new Error('Unauthorized: You may access only your own support conversations.')
  }
  return ticket
}

async function handleGetSupportConversation(
  args: { ticketId: string },
  identity?: AppSyncIdentity,
) {
  const groups = requireAnyAuthenticatedGroup(identity)
  const callerSub = requireCallerSub(identity)
  const isAdmin = groups.includes('Admins')
  const ticketId = requireNonEmptyText(args.ticketId, 'ticketId', 120)
  const ticketTable = getRequiredEnv('SUPPORT_TICKET_TABLE_NAME')
  const messageTable = getRequiredEnv('SUPPORT_MESSAGE_TABLE_NAME')

  const ticket = await loadAuthorizedTicket(ticketTable, ticketId, callerSub, isAdmin)

  const messages: SupportMessageRecord[] = []
  let startKey: Record<string, unknown> | undefined
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: messageTable,
        IndexName: 'byTicket',
        KeyConditionExpression: 'ticketId = :ticketId',
        ExpressionAttributeValues: { ':ticketId': ticketId },
        ScanIndexForward: true,
        ExclusiveStartKey: startKey,
      }),
    )
    messages.push(...((res.Items ?? []) as SupportMessageRecord[]))
    startKey = res.LastEvaluatedKey as Record<string, unknown> | undefined
  } while (startKey)

  return {
    ticket: projectTicket(ticket),
    messages: messages.map(projectMessage),
  }
}

async function handleReplySupportRequest(
  args: { ticketId: string; message: string; clientMessageId?: string | null },
  identity?: AppSyncIdentity,
  emailTransport?: EmailTransport | null,
) {
  const groups = requireAnyAuthenticatedGroup(identity)
  const callerSub = requireCallerSub(identity)
  const isAdmin = groups.includes('Admins')
  const ticketId = requireNonEmptyText(args.ticketId, 'ticketId', 120)
  const body = sanitizeMessageText(args.message, 'Reply message', 4000)
  const clientMessageId = args.clientMessageId?.trim().slice(0, 100) || undefined
  const { name } = getCallerDisplayInfo(identity)
  const ticketTable = getRequiredEnv('SUPPORT_TICKET_TABLE_NAME')
  const messageTable = getRequiredEnv('SUPPORT_MESSAGE_TABLE_NAME')
  const notificationTable = process.env.NOTIFICATION_TABLE_NAME?.trim()

  const ticket = await loadAuthorizedTicket(ticketTable, ticketId, callerSub, isAdmin)
  if (ticket.status === 'Closed' && !isAdmin) {
    throw new Error('This support conversation is closed. Open a new support request if you still need help.')
  }

  const nowIso = new Date().toISOString()
  const messageId = clientMessageId ? `msg-${callerSub}-${clientMessageId}` : `msg-${randomUUID()}`
  const nextStatus: SupportStatus = isAdmin ? 'WaitingForUser' : 'Open'

  const reply: SupportMessageRecord = {
    id: messageId,
    __typename: 'SupportMessage',
    ticketId,
    senderUserId: callerSub,
    senderName: isAdmin ? `${name} (Admin)` : name,
    senderRole: isAdmin ? 'admin' : 'user',
    body,
    createdAt: nowIso,
  }

  const replyConditionExpr = isAdmin
    ? 'attribute_exists(id) AND messageCount = :expectedCount'
    : 'attribute_exists(id) AND messageCount = :expectedCount AND #status <> :closed'

  const txItems: Array<Record<string, unknown>> = [
    {
      Put: {
        TableName: messageTable,
        Item: reply,
        ConditionExpression: 'attribute_not_exists(id)',
      },
    },
    {
      Update: {
        TableName: ticketTable,
        Key: { id: ticketId },
        UpdateExpression:
          'SET #status = :nextStatus, messageCount = messageCount + :one, lastMessageAt = :now, updatedAt = :now',
        ConditionExpression: replyConditionExpr,
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':nextStatus': nextStatus,
          ':one': 1,
          ':expectedCount': ticket.messageCount,
          ':now': nowIso,
          ...(isAdmin ? {} : { ':closed': 'Closed' }),
        },
      },
    },
  ]

  await executeTransactChunks(
    ddb,
    txItems as never,
    25,
    'This reply could not be saved because the conversation updated concurrently or this message was already submitted.',
  )

  const emailResult =
    isAdmin && ticket.requesterEmail
      ? await sendNotificationEmail(
          {
            eventType: 'support_reply',
            toEmail: ticket.requesterEmail,
            dedupeKey: `email-support-reply-${messageId}`,
            data: {
              recipientName: ticket.requesterName,
              ticketId,
              ticketSubject: ticket.subject,
              messagePreview: body.slice(0, 200),
            },
          },
          emailTransport,
        )
      : { status: 'skipped_unconfigured' as const }
  const emailStatus = toSchemaEmailStatus(emailResult.status)

  if (isAdmin && notificationTable) {
    await tryWriteNotification(
      ddb,
      {
        recipientUserId: ticket.requesterUserId,
        type: 'support_reply',
        title: 'Admin replied to your support request',
        message: `New reply on "${ticket.subject}". Open Support & Messages to respond.`,
        linkPath: '/support',
        dedupeKey: `notif-support-reply-${messageId}`,
        relatedEntityId: ticketId,
        emailStatus,
        nowIso,
      },
      notificationTable,
    )
  }

  return {
    ticket: projectTicket({
      ...ticket,
      status: nextStatus,
      messageCount: ticket.messageCount + 1,
      lastMessageAt: nowIso,
      updatedAt: nowIso,
    }),
    message: projectMessage(reply),
    emailStatus,
  }
}

async function handleAdminUpdateSupportStatus(
  args: { ticketId: string; status: string; assignedAdminUserId?: string | null },
  identity?: AppSyncIdentity,
) {
  const groups = getCallerGroups(identity)
  if (!groups.includes('Admins')) {
    throw new Error('Unauthorized: Only Admins can update support request status.')
  }
  const callerSub = requireCallerSub(identity)
  const ticketId = requireNonEmptyText(args.ticketId, 'ticketId', 120)
  const nextStatus = requireNonEmptyText(args.status, 'status', 40)
  if (!(VALID_SUPPORT_STATUSES as readonly string[]).includes(nextStatus)) {
    throw new Error(`Invalid support status: ${nextStatus}`)
  }

  const ticketTable = getRequiredEnv('SUPPORT_TICKET_TABLE_NAME')
  const userTable = process.env.USER_TABLE_NAME?.trim()
  const shouldClearAssignee =
    Object.hasOwn(args, 'assignedAdminUserId') &&
    (args.assignedAdminUserId === '' || args.assignedAdminUserId === null)
  const assignedAdmin = shouldClearAssignee
    ? undefined
    : normalizeStoredSub(args.assignedAdminUserId)
  if (assignedAdmin && userTable) {
    await requireActiveUserWithRole(ddb, userTable, assignedAdmin, 'admin', 'assignedAdminUserId')
  }

  const existingRes = await ddb.send(new GetCommand({ TableName: ticketTable, Key: { id: ticketId } }))
  const existing = existingRes.Item as SupportTicketRecord | undefined
  if (!existing || existing.recordType !== 'ticket') {
    throw new Error('Support request was not found.')
  }

  const nowIso = new Date().toISOString()
  const updateExpr = assignedAdmin
    ? 'SET #status = :status, assignedAdminUserId = :assignedAdmin, updatedAt = :now'
    : shouldClearAssignee
      ? 'SET #status = :status, updatedAt = :now REMOVE assignedAdminUserId'
      : 'SET #status = :status, updatedAt = :now'
  const activityTable = getRequiredEnv('ACTIVITY_LOG_TABLE_NAME')

  await executeTransactChunks(ddb, [
    {
      Update: {
        TableName: ticketTable,
        Key: { id: ticketId },
        UpdateExpression: updateExpr,
        ConditionExpression: 'attribute_exists(id) AND recordType = :ticketType',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':status': nextStatus,
          ':ticketType': 'ticket',
          ':now': nowIso,
          ...(assignedAdmin ? { ':assignedAdmin': assignedAdmin } : {}),
        },
      },
    },
    {
      Put: {
        TableName: activityTable,
        Item: buildActivityLogItem({
          type: 'request',
          title: `Support request status set to ${nextStatus}`,
          detail: 'Support ticket updated by administrator.',
          actorUserId: callerSub,
          relatedEntityId: ticketId,
          nowIso,
        }),
      },
    },
  ])

  const updated: SupportTicketRecord = {
    ...existing,
    status: nextStatus as SupportStatus,
    assignedAdminUserId: shouldClearAssignee
      ? undefined
      : (assignedAdmin ?? existing.assignedAdminUserId),
    updatedAt: nowIso,
  }
  return projectTicket(updated)
}

export function createSupportOperationsHandler(
  emailTransport?: EmailTransport | null,
) {
  return async (event: AppSyncEvent<Record<string, unknown>>) => {
    const fieldName = resolveAppSyncFieldName(event)
    if (!fieldName) {
      throw new Error('Invalid AppSync event: resolver fieldName is missing.')
    }
    const args = event?.arguments ?? {}

    switch (fieldName) {
      case 'createSupportRequest':
        return handleCreateSupportRequest(
          args as Parameters<typeof handleCreateSupportRequest>[0],
          event.identity,
          emailTransport,
        )
      case 'listMySupportRequests':
        return handleListSupportRequests(
          args as Parameters<typeof handleListSupportRequests>[0],
          event.identity,
          false,
        )
      case 'adminListSupportRequests':
        return handleListSupportRequests(
          args as Parameters<typeof handleListSupportRequests>[0],
          event.identity,
          true,
        )
      case 'getSupportConversation':
        return handleGetSupportConversation(
          args as Parameters<typeof handleGetSupportConversation>[0],
          event.identity,
        )
      case 'replySupportRequest':
        return handleReplySupportRequest(
          args as Parameters<typeof handleReplySupportRequest>[0],
          event.identity,
          emailTransport,
        )
      case 'adminUpdateSupportStatus':
        return handleAdminUpdateSupportStatus(
          args as Parameters<typeof handleAdminUpdateSupportStatus>[0],
          event.identity,
        )
      default:
        throw new Error(`Unsupported operation: ${fieldName}`)
    }
  }
}

// Never accept AWS Lambda's 2nd Context argument as an EmailTransport.
export const handler = createSupportOperationsHandler(null)
