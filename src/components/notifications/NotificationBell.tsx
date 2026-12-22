import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, CheckCheck, ExternalLink, RefreshCw } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../app/useAuth'
import { useWarmthGrid } from '../../app/useWarmthGrid'
import {
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../lib/api'
import { toUserFacingError } from '../../lib/apiErrors'

interface NotificationItem {
  id: string
  type: string
  title: string
  message: string
  linkPath?: string | null
  isRead: boolean
  createdAt: string
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return iso
  const diffSec = Math.floor((Date.now() - ts) / 1000)
  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return new Date(ts).toLocaleDateString()
}

function isSafeInternalLink(path?: string | null): path is string {
  return Boolean(path && path.startsWith('/') && !path.startsWith('//'))
}

export function NotificationBell() {
  const { user } = useAuth()
  const { isDemoDataMode, dataSourceVersion } = useWarmthGrid()
  const navigate = useNavigate()
  const containerRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<NotificationItem[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [mutating, setMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadedOnce, setLoadedOnce] = useState(false)

  const loadNotifications = useCallback(async () => {
    if (!user || isDemoDataMode) return
    setLoading(true)
    setError(null)
    try {
      const page = await listMyNotifications({ limit: 8 })
      const safeItems: NotificationItem[] = (page.items ?? [])
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .map((item) => ({
          id: item.id,
          type: item.type,
          title: item.title,
          message: item.message,
          linkPath: item.linkPath,
          isRead: item.isRead,
          createdAt: item.createdAt,
        }))
      setItems(safeItems)
      setUnreadCount(typeof page.unreadCount === 'number' ? page.unreadCount : 0)
    } catch (loadError) {
      setItems([])
      setUnreadCount(0)
      setError(
        toUserFacingError(
          loadError,
          'Unable to load notifications from AWS.',
        ),
      )
    } finally {
      setLoading(false)
      setLoadedOnce(true)
    }
  }, [user, isDemoDataMode])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      if (!user || isDemoDataMode) {
        setItems([])
        setUnreadCount(0)
        setLoadedOnce(false)
        setError(null)
        return
      }
      return loadNotifications()
    })
    return () => {
      active = false
    }
  }, [user, isDemoDataMode, dataSourceVersion, loadNotifications])

  useEffect(() => {
    const onRefresh = () => {
      if (!isDemoDataMode) void loadNotifications()
    }
    window.addEventListener('warmthgrid:refresh-notifications', onRefresh)
    return () =>
      window.removeEventListener('warmthgrid:refresh-notifications', onRefresh)
  }, [loadNotifications, isDemoDataMode])

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false)
      }
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const handleToggle = () => {
    const next = !open
    setOpen(next)
    if (next && user && !isDemoDataMode && (!loadedOnce || error)) {
      void loadNotifications()
    }
  }

  const handleMarkRead = async (item: NotificationItem) => {
    if (!item.isRead) {
      setMutating(true)
      try {
        await markNotificationRead(item.id)
        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id ? { ...row, isRead: true } : row,
          ),
        )
        setUnreadCount((count) => Math.max(0, count - 1))
        window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
      } catch (err) {
        setError(toUserFacingError(err, 'Could not mark notification as read.'))
        return
      } finally {
        setMutating(false)
      }
    }
    if (isSafeInternalLink(item.linkPath)) {
      setOpen(false)
      navigate(item.linkPath)
    }
  }

  const handleMarkAllRead = async () => {
    if (unreadCount === 0 || mutating) return
    setMutating(true)
    setError(null)
    try {
      await markAllNotificationsRead()
      setItems((prev) => prev.map((row) => ({ ...row, isRead: true })))
      setUnreadCount(0)
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
    } catch (err) {
      setError(
        toUserFacingError(err, 'Could not mark all notifications as read.'),
      )
    } finally {
      setMutating(false)
    }
  }

  if (!user) return null

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border-warm bg-surface text-ink-muted transition hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-forest-600"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-700 px-1 text-[10px] font-bold text-white"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Recent notifications"
          className="fixed top-16 right-4 left-4 z-50 w-auto overflow-hidden rounded-2xl border border-border-warm bg-surface shadow-xl sm:absolute sm:top-auto sm:left-auto sm:right-0 sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border-warm px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-ink">Notifications</p>
              <p className="text-[11px] text-ink-subtle">
                {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadNotifications()}
                disabled={loading}
                aria-label="Refresh notifications"
                className="rounded-lg p-1.5 text-ink-subtle hover:bg-surface-muted hover:text-ink disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {unreadCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  disabled={mutating}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-warm px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-surface-muted disabled:opacity-50"
                >
                  <CheckCheck className="h-3 w-3" aria-hidden="true" />
                  Mark all
                </button>
              ) : null}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto">
            {loading && !loadedOnce ? (
              <p role="status" className="px-4 py-6 text-center text-xs text-ink-subtle">
                Loading notifications…
              </p>
            ) : error ? (
              <div role="alert" className="space-y-1.5 p-4 text-xs text-amber-900">
                <p className="font-semibold">Notifications unavailable</p>
                <p className="leading-relaxed text-amber-800">{error}</p>
              </div>
            ) : isDemoDataMode ? (
              <p className="px-4 py-8 text-center text-xs text-amber-900">
                DEMO Mode active — live AWS notifications are paused to keep sample data isolated.
              </p>
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-ink-subtle">
                No notifications yet.
              </p>
            ) : (
              <ul className="divide-y divide-border-warm/80">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => void handleMarkRead(item)}
                      className={`w-full px-4 py-3 text-left transition hover:bg-forest-50/60 focus-visible:outline-2 focus-visible:outline-forest-600 ${
                        item.isRead ? 'bg-surface' : 'bg-amber-50/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-ink">
                          {!item.isRead ? (
                            <span
                              className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle"
                              aria-label="Unread"
                            />
                          ) : null}
                          {item.title}
                        </p>
                        <span className="shrink-0 text-[10px] text-ink-subtle">
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-ink-muted">
                        {item.message}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-border-warm bg-canvas/70 px-4 py-2.5">
            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-forest-700 hover:text-forest-800"
            >
              View all notifications
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  )
}
