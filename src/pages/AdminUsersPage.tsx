import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Megaphone, RefreshCw, Search, Shield, UserCheck, UserX } from 'lucide-react'
import { useAuth } from '../app/useAuth'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card, CardHeader } from '../components/ui/Card'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import { Modal } from '../components/ui/Modal'
import {
  adminCreateAnnouncement,
  adminListUsers,
  adminSetUserActiveStatus,
} from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'

interface UserRow {
  id: string
  email: string
  displayName: string
  role: string
  phoneMasked?: string | null
  isActive: boolean
  createdAt?: string | null
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrator',
  donor: 'Donor',
  shelter_coordinator: 'Shelter Coordinator',
  volunteer: 'Volunteer',
}

export function AdminUsersPage() {
  const { user: currentUser } = useAuth()
  const { isDemoDataMode, dataSourceVersion, setDataSourceMode } = useWarmthGrid()
  const [users, setUsers] = useState<UserRow[]>([])
  const [roleFilter, setRoleFilter] = useState('')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [announceTarget, setAnnounceTarget] = useState<UserRow | null>(null)
  const [announceTitle, setAnnounceTitle] = useState('')
  const [announceMessage, setAnnounceMessage] = useState('')
  const [announceLink, setAnnounceLink] = useState('/dashboard')
  const [announceBusy, setAnnounceBusy] = useState(false)
  const [announceError, setAnnounceError] = useState<string | null>(null)

  const loadUsers = useCallback(async () => {
    if (isDemoDataMode) {
      setUsers([])
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const rows = await adminListUsers(roleFilter || undefined)
      setUsers(
        rows
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .map((r) => ({
            id: r.id,
            email: r.email,
            displayName: r.displayName,
            role: r.role,
            phoneMasked: r.phoneMasked,
            isActive: r.isActive,
            createdAt: r.createdAt,
          })),
      )
    } catch (err) {
      setUsers([])
      setError(toUserFacingError(err, 'Could not load users from AWS.'))
    } finally {
      setLoading(false)
    }
  }, [isDemoDataMode, roleFilter])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) return loadUsers()
    })
    return () => {
      active = false
    }
  }, [loadUsers, dataSourceVersion])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q),
    )
  }, [users, query])

  const handleToggleActive = async (target: UserRow) => {
    if (target.id === currentUser?.id) return
    const nextActive = !target.isActive
    const confirmed = window.confirm(
      nextActive
        ? `Reactivate account for ${target.displayName} (${target.email})?`
        : `Deactivate account for ${target.displayName} (${target.email})? They will remain unable to perform protected operational actions until reactivated.`,
    )
    if (!confirmed) return

    setBusyId(target.id)
    setError(null)
    setNotice(null)
    try {
      const updated = await adminSetUserActiveStatus(target.id, nextActive)
      setUsers((prev) =>
        prev.map((row) =>
          row.id === updated.id ? { ...row, isActive: updated.isActive } : row,
        ),
      )
      setNotice(
        `${updated.displayName} is now ${updated.isActive ? 'active' : 'inactive'}.`,
      )
    } catch (err) {
      setError(toUserFacingError(err, 'Could not update user status.'))
    } finally {
      setBusyId(null)
    }
  }

  const handleSendAnnouncement = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!announceTarget) return
    setAnnounceError(null)
    if (!announceTitle.trim() || !announceMessage.trim()) {
      setAnnounceError('Title and message are required.')
      return
    }
    const trimmedLink = announceLink.trim()
    if (
      trimmedLink &&
      (!trimmedLink.startsWith('/') ||
        trimmedLink.startsWith('//') ||
        trimmedLink.includes('\\'))
    ) {
      setAnnounceError('Optional link path must start with a single "/" (internal route).')
      return
    }
    setAnnounceBusy(true)
    try {
      await adminCreateAnnouncement({
        recipientUserId: announceTarget.id,
        title: announceTitle.trim(),
        message: announceMessage.trim(),
        linkPath: trimmedLink || undefined,
      })
      setNotice(`In-app notification sent to ${announceTarget.displayName}.`)
      setAnnounceTarget(null)
      setAnnounceTitle('')
      setAnnounceMessage('')
      setAnnounceLink('/dashboard')
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
    } catch (err) {
      setAnnounceError(toUserFacingError(err, 'Could not send notification.'))
    } finally {
      setAnnounceBusy(false)
    }
  }

  if (isDemoDataMode) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="User Management"
          description="Inspect and manage Cognito-backed user accounts in Live AWS Mode."
          badgeLabel="DEMO · Live Action Paused"
          badgeTone="amber"
        />
        <DemoModePausedCard
          featureName="User Management"
          onSwitchToLive={() => setDataSourceMode('live')}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        description="Inspect registered user profiles, toggle active status, and send in-app notifications. Roles are read-only here and managed through approved role applications and Cognito groups."
        badgeLabel="Cognito Admins group required"
        badgeTone="forest"
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadUsers()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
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
          <p className="font-semibold">Could not load user directory</p>
          <p className="mt-1 text-xs">{error}</p>
        </div>
      ) : null}

      <Card>
        <CardHeader
          title="Registered Users"
          subtitle={`${filtered.length} shown`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-ink-subtle"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search users"
                  placeholder="Search name or email…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-9 rounded-xl border border-border-warm bg-canvas pr-3 pl-9 text-xs text-ink focus:border-forest-600 focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="h-9 rounded-xl border border-border-warm bg-canvas px-3 text-xs text-ink focus:border-forest-600 focus:outline-none"
              >
                <option value="">All roles</option>
                <option value="donor">Donors</option>
                <option value="volunteer">Volunteers</option>
                <option value="shelter_coordinator">Shelter Coordinators</option>
                <option value="admin">Admins</option>
              </select>
            </div>
          }
        />

        <div className="p-5">
          {loading ? (
            <LoadingSkeleton variant="table" rows={4} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Shield className="h-6 w-6" />}
              title="No matching users"
              description="No user records match the selected role filter or search query."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] text-left text-sm">
                <thead className="border-b border-border-warm bg-surface-muted/60 text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role (Read-only)</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-warm/80">
                  {filtered.map((row) => {
                    const isSelf = row.id === currentUser?.id
                    return (
                      <tr key={row.id}>
                        <td className="px-4 py-3.5">
                          <p className="font-semibold text-ink">{row.displayName}</p>
                          <p className="text-xs text-ink-muted">{row.email}</p>
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge tone={row.role === 'admin' ? 'forest' : 'teal'}>
                            {ROLE_LABELS[row.role] ?? row.role}
                          </Badge>
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge tone={row.isActive ? 'forest' : 'danger'} dot>
                            {row.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-ink-subtle">
                          {row.createdAt
                            ? new Date(row.createdAt).toLocaleDateString()
                            : '—'}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setAnnounceTarget(row)
                                setAnnounceError(null)
                              }}
                            >
                              <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                              Notify
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isSelf || busyId === row.id}
                              onClick={() => void handleToggleActive(row)}
                              title={isSelf ? 'You cannot deactivate your own account.' : undefined}
                            >
                              {row.isActive ? (
                                <>
                                  <UserX className="h-3.5 w-3.5 text-rose-700" aria-hidden="true" />
                                  Deactivate
                                </>
                              ) : (
                                <>
                                  <UserCheck className="h-3.5 w-3.5 text-forest-700" aria-hidden="true" />
                                  Reactivate
                                </>
                              )}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      <Modal
        isOpen={Boolean(announceTarget)}
        onClose={() => {
          if (!announceBusy) setAnnounceTarget(null)
        }}
        title="Send In-App Notification"
        subtitle={
          announceTarget
            ? `Recipient: ${announceTarget.displayName} (${announceTarget.email})`
            : undefined
        }
      >
        <form onSubmit={handleSendAnnouncement} noValidate className="space-y-4">
          {announceError ? (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              {announceError}
            </p>
          ) : null}

          <label className="block text-xs font-medium text-ink">
            Title *
            <input
              type="text"
              required
              maxLength={140}
              value={announceTitle}
              onChange={(e) => setAnnounceTitle(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
            />
          </label>
          <label className="block text-xs font-medium text-ink">
            Message *
            <textarea
              rows={3}
              required
              maxLength={600}
              value={announceMessage}
              onChange={(e) => setAnnounceMessage(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-border-warm bg-canvas p-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
            />
          </label>
          <label className="block text-xs font-medium text-ink">
            Internal Link Path (optional)
            <input
              type="text"
              maxLength={200}
              value={announceLink}
              onChange={(e) => setAnnounceLink(e.target.value)}
              placeholder="/dashboard"
              className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-border-warm pt-4">
            <Button
              variant="ghost"
              disabled={announceBusy}
              onClick={() => setAnnounceTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={announceBusy}>
              {announceBusy ? 'Sending…' : 'Send Notification'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
