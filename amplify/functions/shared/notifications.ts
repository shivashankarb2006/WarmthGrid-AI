import { createHash, randomUUID } from 'node:crypto'
import { PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { normalizeStoredSub } from './identity.js'

export type NotificationType =
  | 'donation_registered'
  | 'donation_status_changed'
  | 'application_submitted'
  | 'application_approved'
  | 'application_rejected'
  | 'support_submitted'
  | 'support_reply'
  | 'admin_announcement'
  | 'account_security'

export type NotificationEmailStatus =
  | 'sent'
  | 'skipped_unconfigured'
  | 'failed'
  | 'not_applicable'

export interface NotificationInput {
  recipientUserId: string
  type: NotificationType
  title: string
  message: string
  linkPath?: string
  dedupeKey?: string
  relatedEntityId?: string
  emailStatus?: NotificationEmailStatus
  nowIso?: string
}

export interface NotificationRecord {
  id: string
  __typename: 'Notification'
  recipientUserId: string
  type: NotificationType
  title: string
  message: string
  linkPath?: string
  isRead: boolean
  dedupeKey?: string
  relatedEntityId?: string
  emailStatus: NotificationEmailStatus
  createdAt: string
  updatedAt: string
}

function deterministicNotificationId(dedupeKey: string): string {
  return `ntf-${createHash('sha256').update(dedupeKey).digest('hex').slice(0, 24)}`
}

export function buildNotificationItem(
  input: NotificationInput,
): NotificationRecord {
  const recipientSub = normalizeStoredSub(input.recipientUserId)
  if (!recipientSub) {
    throw new Error('Notification requires a valid bare Cognito sub recipientUserId.')
  }
  const title = input.title.trim().slice(0, 140)
  const message = input.message.trim().slice(0, 600)
  if (!title || !message) {
    throw new Error('Notification requires non-empty title and message.')
  }
  const nowIso = input.nowIso ?? new Date().toISOString()
  const dedupeKey = input.dedupeKey?.trim() || undefined
  const id = dedupeKey ? deterministicNotificationId(dedupeKey) : `ntf-${randomUUID()}`
  const safeLink =
    input.linkPath &&
    input.linkPath.startsWith('/') &&
    !input.linkPath.startsWith('//') &&
    !input.linkPath.includes('\\') &&
    ![...input.linkPath].some((ch) => {
      const code = ch.charCodeAt(0)
      return code < 32 || code === 127
    })
      ? input.linkPath.slice(0, 200)
      : undefined

  return {
    id,
    __typename: 'Notification',
    recipientUserId: recipientSub,
    type: input.type,
    title,
    message,
    ...(safeLink ? { linkPath: safeLink } : {}),
    isRead: false,
    ...(dedupeKey ? { dedupeKey } : {}),
    ...(input.relatedEntityId?.trim() ? { relatedEntityId: input.relatedEntityId.trim() } : {}),
    emailStatus: input.emailStatus ?? 'not_applicable',
    createdAt: nowIso,
    updatedAt: nowIso,
  }
}

/**
 * Best-effort idempotent write into the Notification table when configured.
 * Duplicate dedupeKey collisions are silently ignored.
 */
export async function tryWriteNotification(
  ddb: DynamoDBDocumentClient,
  input: NotificationInput,
  tableNameOverride?: string,
): Promise<boolean> {
  const tableName = tableNameOverride ?? process.env.NOTIFICATION_TABLE_NAME?.trim()
  if (!tableName) return false

  const item = buildNotificationItem(input)
  try {
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: item,
        ConditionExpression: 'attribute_not_exists(id)',
      }),
    )
    return true
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      return false
    }
    const errName = err instanceof Error ? err.name : 'UnknownError'
    console.error(`[WarmthGrid notification] best-effort write skipped: ${errName}`)
    return false
  }
}
