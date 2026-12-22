import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { MessageSquare, RefreshCw, Search, Send } from 'lucide-react'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge, type BadgeTone } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card, CardHeader } from '../components/ui/Card'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import {
  adminListSupportRequests,
  adminListUsers,
  adminUpdateSupportStatus,
  getSupportConversation,
  replySupportRequest,
  type SupportCategoryValue,
  type SupportStatusValue,
} from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'

interface TicketRow {
  id: string
  requesterUserId: string
  requesterName: string
  requesterEmail: string
  requesterRole: string
  category: SupportCategoryValue
  subject: string
  status: SupportStatusValue
  assignedAdminUserId?: string | null
  lastMessageAt: string
}

interface ThreadMessage {
  id: string
  senderName: string
  senderRole: string
  body: string
  createdAt: string
}

interface AdminOption {
  id: string
  displayName: string
}

const STATUS_OPTIONS: SupportStatusValue[] = [
  'Open',
  'InProgress',
  'WaitingForUser',
  'Resolved',
  'Closed',
]

function statusTone(status: string): BadgeTone {
  if (status === 'Open') return 'amber'
  if (status === 'InProgress') return 'teal'
  if (status === 'WaitingForUser') return 'danger'
  if (status === 'Resolved') return 'forest'
  return 'neutral'
}

export function AdminSupportPage() {
  const { isDemoDataMode, dataSourceVersion, setDataSourceMode } = useWarmthGrid()
  const [tickets, setTickets] = useState<TicketRow[]>([])
  const [admins, setAdmins] = useState<AdminOption[]>([])
  const [statusFilter, setStatusFilter] = useState<SupportStatusValue | ''>('')
  const [categoryFilter, setCategoryFilter] = useState<SupportCategoryValue | ''>('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedTicket, setSelectedTicket] = useState<TicketRow | null>(null)
  const [messages, setMessages] = useState<ThreadMessage[]>([])
  const [threadLoading, setThreadLoading] = useState(false)

  const [nextStatus, setNextStatus] = useState<SupportStatusValue>('Open')
  const [assignedAdminId, setAssignedAdminId] = useState('')
  const [updatingStatus, setUpdatingStatus] = useState(false)

  const [replyBody, setReplyBody] = useState('')
  const [replyBusy, setReplyBusy] = useState(false)

  const ticketsSequence = useRef(0)
  const threadSequence = useRef(0)

  const loadTickets = useCallback(async () => {
    const seq = ++ticketsSequence.current
    if (isDemoDataMode) {
      setTickets([])
      setAdmins([])
      setSelectedId(null)
      setSelectedTicket(null)
      setMessages([])
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [ticketsOutcome, adminsOutcome] = await Promise.allSettled([
        adminListSupportRequests({
          status: statusFilter || undefined,
          category: categoryFilter || undefined,
        }),
        adminListUsers('admin'),
      ])
      if (seq !== ticketsSequence.current) return
      if (ticketsOutcome.status === 'rejected') {
        setTickets([])
        setError(toUserFacingError(ticketsOutcome.reason, 'Could not load support queue.'))
        return
      }
      const safe: TicketRow[] = ticketsOutcome.value
        .filter((r): r is NonNullable<typeof r> => Boolean(r))
        .map((r) => ({
          id: r.id,
          requesterUserId: r.requesterUserId,
          requesterName: r.requesterName,
          requesterEmail: r.requesterEmail,
          requesterRole: r.requesterRole,
          category: r.category as SupportCategoryValue,
          subject: r.subject,
          status: r.status as SupportStatusValue,
          assignedAdminUserId: r.assignedAdminUserId,
          lastMessageAt: r.lastMessageAt,
        }))
      setTickets(safe)
      if (adminsOutcome.status === 'fulfilled') {
        setAdmins(
          adminsOutcome.value
            .filter((a): a is NonNullable<typeof a> => Boolean(a))
            .map((a) => ({ id: a.id, displayName: a.displayName })),
        )
      } else {
        setAdmins([])
        setNotice('Support queue loaded, but admin assignee list could not be fetched.')
      }
    } finally {
      if (seq === ticketsSequence.current) setLoading(false)
    }
  }, [isDemoDataMode, statusFilter, categoryFilter])

  const loadThread = useCallback(async (ticketId: string) => {
    if (isDemoDataMode) return
    const seq = ++threadSequence.current
    setThreadLoading(true)
    setError(null)
    try {
      const conv = await getSupportConversation(ticketId)
      if (seq !== threadSequence.current) return
      const ticket: TicketRow = {
        id: conv.ticket.id,
        requesterUserId: conv.ticket.requesterUserId,
        requesterName: conv.ticket.requesterName,
        requesterEmail: conv.ticket.requesterEmail,
        requesterRole: conv.ticket.requesterRole,
        category: conv.ticket.category as SupportCategoryValue,
        subject: conv.ticket.subject,
        status: conv.ticket.status as SupportStatusValue,
        assignedAdminUserId: conv.ticket.assignedAdminUserId,
        lastMessageAt: conv.ticket.lastMessageAt,
      }
      setSelectedTicket(ticket)
      setNextStatus(ticket.status)
      setAssignedAdminId(ticket.assignedAdminUserId ?? '')
      setMessages(
        (conv.messages ?? [])
          .filter((m): m is NonNullable<typeof m> => Boolean(m))
          .map((m) => ({
            id: m.id,
            senderName: m.senderName,
            senderRole: m.senderRole,
            body: m.body,
            createdAt: m.createdAt,
          })),
      )
    } catch (err) {
      if (seq !== threadSequence.current) return
      setError(toUserFacingError(err, 'Could not load conversation thread.'))
    } finally {
      if (seq === threadSequence.current) setThreadLoading(false)
    }
  }, [isDemoDataMode])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) return loadTickets()
    })
    return () => {
      active = false
    }
  }, [loadTickets, dataSourceVersion])

  useEffect(() => {
    if (!selectedId || isDemoDataMode) return
    let active = true
    void Promise.resolve().then(() => {
      if (active) return loadThread(selectedId)
    })
    return () => {
      active = false
    }
  }, [selectedId, isDemoDataMode, loadThread])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return tickets
    return tickets.filter(
      (t) =>
        t.subject.toLowerCase().includes(q) ||
        t.requesterName.toLowerCase().includes(q) ||
        t.requesterEmail.toLowerCase().includes(q),
    )
  }, [tickets, search])

  const handleUpdateStatus = async () => {
    if (!selectedTicket) return
    setUpdatingStatus(true)
    setError(null)
    setNotice(null)
    try {
      await adminUpdateSupportStatus({
        ticketId: selectedTicket.id,
        status: nextStatus,
        assignedAdminUserId: assignedAdminId || '',
      })
      setNotice(`Support ticket status updated to ${nextStatus}.`)
      await loadThread(selectedTicket.id)
      await loadTickets()
    } catch (err) {
      setError(toUserFacingError(err, 'Could not update ticket status.'))
    } finally {
      setUpdatingStatus(false)
    }
  }

  const handleReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedTicket || !replyBody.trim()) return
    setReplyBusy(true)
    setError(null)
    setNotice(null)
    try {
      const clientMessageId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `adm-msg-${Date.now()}`
      const res = await replySupportRequest({
        ticketId: selectedTicket.id,
        message: replyBody.trim(),
        clientMessageId,
      })
      setReplyBody('')
      setNotice(
        res.emailStatus === 'sent'
          ? 'Reply sent in-app and via email.'
          : 'Reply saved in-app (notification created). Email delivery is not configured.',
      )
      await loadThread(selectedTicket.id)
      await loadTickets()
    } catch (err) {
      setError(toUserFacingError(err, 'Could not send admin reply.'))
    } finally {
      setReplyBusy(false)
    }
  }

  if (isDemoDataMode) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Support Management"
          description="Review user support requests, reply directly in-app, assign administrators, and update conversation status."
          badgeLabel="DEMO · Live Action Paused"
          badgeTone="amber"
        />
        <DemoModePausedCard
          featureName="Support Management"
          onSwitchToLive={() => setDataSourceMode('live')}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Support Management"
        description="Review user support requests, reply directly in-app, assign administrators, and update conversation status."
        badgeLabel="Cognito Admins group required"
        badgeTone="forest"
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadTickets()}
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
        <p role="status" className="rounded-xl border border-forest-200 bg-forest-50 px-4 py-3 text-sm text-forest-800">
          {notice}
        </p>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-semibold">Support management error</p>
          <p className="mt-1 text-xs">{error}</p>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Support Queue" subtitle={`${filtered.length} tickets`} />
          <div className="space-y-3 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-ink-subtle" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search support tickets"
                placeholder="Search subject or user…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 w-full rounded-xl border border-border-warm bg-canvas pr-3 pl-9 text-xs text-ink focus:border-forest-600 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as SupportStatusValue | '')}
                className="h-9 rounded-xl border border-border-warm bg-canvas px-2 text-xs text-ink focus:border-forest-600 focus:outline-none"
              >
                <option value="">All statuses</option>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as SupportCategoryValue | '')}
                className="h-9 rounded-xl border border-border-warm bg-canvas px-2 text-xs text-ink focus:border-forest-600 focus:outline-none"
              >
                <option value="">All categories</option>
                <option value="general">General</option>
                <option value="donation">Donation</option>
                <option value="role_access">Role Access</option>
                <option value="shelter">Shelter</option>
                <option value="delivery">Delivery</option>
                <option value="account">Account</option>
              </select>
            </div>

            {loading ? (
              <LoadingSkeleton variant="table" rows={3} />
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<MessageSquare className="h-6 w-6" />}
                title="No support tickets"
                description="Incoming user requests will appear in this queue."
              />
            ) : (
              <ul className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
                {filtered.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(t.id)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        selectedId === t.id
                          ? 'border-forest-600 bg-forest-50'
                          : 'border-border-warm bg-surface hover:bg-surface-muted'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-1 text-xs font-semibold text-ink">{t.subject}</p>
                        <Badge tone={statusTone(t.status)}>{t.status}</Badge>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-ink-muted">
                        {t.requesterName} ({t.requesterRole})
                      </p>
                      <p className="mt-0.5 text-[10px] text-ink-subtle">
                        {new Date(t.lastMessageAt).toLocaleString()}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title={selectedTicket ? selectedTicket.subject : 'Ticket Conversation'}
            subtitle={
              selectedTicket
                ? `${selectedTicket.requesterName} · ${selectedTicket.requesterEmail}`
                : 'Select a ticket from the queue to review and reply.'
            }
          />
          <div className="space-y-4 p-5">
            {!selectedId ? (
              <p className="py-10 text-center text-sm text-ink-subtle">
                Select a ticket on the left to inspect its conversation.
              </p>
            ) : threadLoading ? (
              <LoadingSkeleton variant="table" rows={3} />
            ) : selectedTicket ? (
              <>
                <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border-warm bg-canvas p-3">
                  <label className="text-xs font-medium text-ink">
                    Status
                    <select
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value as SupportStatusValue)}
                      className="mt-1 block h-9 rounded-lg border border-border-warm bg-surface px-2.5 text-xs text-ink"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="text-xs font-medium text-ink">
                    Assigned Admin
                    <select
                      value={assignedAdminId}
                      onChange={(e) => setAssignedAdminId(e.target.value)}
                      className="mt-1 block h-9 rounded-lg border border-border-warm bg-surface px-2.5 text-xs text-ink"
                    >
                      <option value="">Unassigned</option>
                      {admins.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.displayName}
                        </option>
                      ))}
                    </select>
                  </label>

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={updatingStatus}
                    onClick={() => void handleUpdateStatus()}
                  >
                    {updatingStatus ? 'Saving…' : 'Update Ticket'}
                  </Button>
                </div>

                <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-2xl border p-3.5 text-sm ${
                        msg.senderRole === 'admin'
                          ? 'border-forest-200 bg-forest-50/70'
                          : 'border-border-warm bg-canvas'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-ink">
                          {msg.senderName} ({msg.senderRole})
                        </span>
                        <span className="text-ink-subtle">
                          {new Date(msg.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-ink-muted">{msg.body}</p>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleReply} className="space-y-3 border-t border-border-warm pt-4">
                  <label className="block text-xs font-medium text-ink">
                    Admin Reply
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      placeholder="Reply to the user (saves in-app and notifies them)…"
                      className="mt-1.5 w-full rounded-xl border border-border-warm bg-canvas p-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                    />
                  </label>
                  <div className="flex justify-end">
                    <Button type="submit" disabled={replyBusy || !replyBody.trim()}>
                      <Send className="h-4 w-4" aria-hidden="true" />
                      {replyBusy ? 'Sending…' : 'Send Reply'}
                    </Button>
                  </div>
                </form>
              </>
            ) : null}
          </div>
        </Card>
      </div>
    </div>
  )
}
