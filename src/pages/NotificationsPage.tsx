import { useCallback, useEffect, useState } from 'react'
import { Bell, Check, CheckCheck, ExternalLink, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card, CardHeader } from '../components/ui/Card'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import {
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'

interface NotificationRecord {
  id: string
  type: string
  title: string
  message: string
  linkPath?: string | null
  isRead: boolean
  emailStatus?: string | null
  createdAt: string
}

const TYPE_LABELS: Record<string, string> = {
  donation_registered: 'Donation Registered',
  donation_status_changed: 'Donation Update',
  application_submitted: 'Application Submitted',
  application_approved: 'Application Approved',
  application_rejected: 'Application Rejected',
  support_submitted: 'Support Request',
  support_reply: 'Support Reply',
  admin_announcement: 'Announcement',
  account_security: 'Account Security',
}

function isSafeLink(path?: string | null): path is string {
  return Boolean(path && path.startsWith('/') && !path.startsWith('//'))
}

export function NotificationsPage() {
  const { isDemoDataMode, dataSourceVersion, setDataSourceMode } = useWarmthGrid()
  const [items, setItems] = useState<NotificationRecord[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [nextToken, setNextToken] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [markingAll, setMarkingAll] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const loadPage = useCallback(async (token?: string, append = false) => {
    if (isDemoDataMode) {
      setItems([])
      setUnreadCount(0)
      setNextToken(null)
      setError(null)
      setLoading(false)
      setLoadingMore(false)
      return
    }
    if (append) setLoadingMore(true)
    else {
      setLoading(true)
      setError(null)
    }
    try {
      const page = await listMyNotifications({ limit: 25, nextToken: token })
      const safe: NotificationRecord[] = (page.items ?? [])
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .map((row) => ({
          id: row.id,
          type: row.type,
          title: row.title,
          message: row.message,
          linkPath: row.linkPath,
          isRead: row.isRead,
          emailStatus: row.emailStatus,
          createdAt: row.createdAt,
        }))
      setItems((prev) => (append ? [...prev, ...safe] : safe))
      setUnreadCount(typeof page.unreadCount === 'number' ? page.unreadCount : 0)
      setNextToken(page.nextToken ?? null)
    } catch (err) {
      setError(toUserFacingError(err, 'Could not load notifications from AWS.'))
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }, [isDemoDataMode])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) return loadPage()
    })
    return () => {
      active = false
    }
  }, [loadPage, dataSourceVersion])

  if (isDemoDataMode) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Notifications"
          description="In-app updates for donations, role applications, support replies, and announcements."
          badgeLabel="DEMO · Live Action Paused"
          badgeTone="amber"
        />
        <DemoModePausedCard
          featureName="Notifications"
          onSwitchToLive={() => setDataSourceMode('live')}
        />
      </div>
    )
  }

  const handleMarkRead = async (id: string) => {
    setBusyId(id)
    setNotice(null)
    setError(null)
    try {
      await markNotificationRead(id)
      setItems((prev) =>
        prev.map((row) => (row.id === id ? { ...row, isRead: true } : row)),
      )
      setUnreadCount((count) => Math.max(0, count - 1))
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
    } catch (err) {
      setError(toUserFacingError(err, 'Could not mark notification as read.'))
    } finally {
      setBusyId(null)
    }
  }

  const handleMarkAll = async () => {
    setMarkingAll(true)
    setNotice(null)
    setError(null)
    try {
      const result = await markAllNotificationsRead()
      setItems((prev) => prev.map((row) => ({ ...row, isRead: true })))
      setUnreadCount(0)
      setNotice(
        result.updatedCount > 0
          ? `Marked ${result.updatedCount} notifications as read.`
          : 'All notifications are already read.',
      )
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
    } catch (err) {
      setError(toUserFacingError(err, 'Could not mark all notifications as read.'))
    } finally {
      setMarkingAll(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="In-app updates for donations, role applications, support replies, and announcements."
        badgeLabel={`${unreadCount} unread`}
        badgeTone={unreadCount > 0 ? 'amber' : 'forest'}
        actions={
          <div className="flex flex-wrap gap-2">
            {unreadCount > 0 ? (
              <Button
                variant="outline"
                size="sm"
                disabled={markingAll}
                onClick={() => void handleMarkAll()}
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {markingAll ? 'Updating…' : 'Mark all read'}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void loadPage()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
        }
      />

      {notice ? (
        <p
          role="status"
          className="rounded-xl border border-forest-200 bg-forest-50 px-4 py-3 text-sm text-forest-800"
        >
          {notice}
        </p>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <p className="font-semibold">Could not load notifications</p>
          <p className="mt-1 text-xs">{error}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void loadPage()}
          >
            Retry
          </Button>
        </div>
      ) : null}

      <Card>
        <CardHeader
          title="Notification Feed"
          subtitle="Scoped strictly to your signed-in account."
        />
        <div className="p-5">
          {loading ? (
            <LoadingSkeleton variant="table" rows={4} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Bell className="h-6 w-6" />}
              title="No notifications yet"
              description="Updates on your donations, applications, support tickets, and system announcements will appear here."
            />
          ) : (
            <ul className="space-y-3">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`rounded-xl border p-4 transition ${
                    item.isRead
                      ? 'border-border-warm bg-surface'
                      : 'border-amber-200 bg-amber-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={item.isRead ? 'neutral' : 'amber'} dot={!item.isRead}>
                        {TYPE_LABELS[item.type] ?? item.type}
                      </Badge>
                      <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                    </div>
                    <span className="text-xs text-ink-subtle">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-ink-muted">{item.message}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {isSafeLink(item.linkPath) ? (
                      <Link
                        to={item.linkPath}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-forest-700 hover:text-forest-800 hover:underline"
                      >
                        Open related page
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    ) : null}
                    {!item.isRead ? (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleMarkRead(item.id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        {busyId === item.id ? 'Saving…' : 'Mark as read'}
                      </button>
                    ) : (
                      <span className="text-xs text-ink-subtle">Read</span>
                    )}
                    {item.emailStatus === 'skipped_unconfigured' ? (
                      <span className="text-[11px] text-ink-subtle">
                        In-app only (email delivery not configured)
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {nextToken ? (
            <div className="mt-5 flex justify-center">
              <Button
                variant="outline"
                size="sm"
                disabled={loadingMore}
                onClick={() => void loadPage(nextToken, true)}
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          ) : null}
        </div>
      </Card>
    </div>
  )
}
