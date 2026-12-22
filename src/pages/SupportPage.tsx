import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { MessageSquare, Plus, RefreshCw, Send } from 'lucide-react'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge, type BadgeTone } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card, CardHeader } from '../components/ui/Card'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import { Modal } from '../components/ui/Modal'
import {
  createSupportRequest,
  getSupportConversation,
  listMySupportRequests,
  replySupportRequest,
  type SupportCategoryValue,
  type SupportStatusValue,
} from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'

interface TicketSummary {
  id: string
  category: string
  subject: string
  status: SupportStatusValue
  createdAt: string
  updatedAt: string
  lastMessageAt: string
}

interface ConversationMessage {
  id: string
  senderRole: string
  body: string
  createdAt: string
}

const CATEGORY_OPTIONS: { value: SupportCategoryValue; label: string }[] = [
  { value: 'general', label: 'General Question' },
  { value: 'donation', label: 'Donation Help' },
  { value: 'role_access', label: 'Role Access / Application' },
  { value: 'shelter', label: 'Shelter Operations' },
  { value: 'delivery', label: 'Delivery Coordination' },
  { value: 'account', label: 'Account & Profile' },
]

function statusTone(status: string): BadgeTone {
  if (status === 'Open') return 'amber'
  if (status === 'InProgress') return 'teal'
  if (status === 'WaitingForUser') return 'danger'
  if (status === 'Resolved') return 'forest'
  return 'neutral'
}

export function SupportPage() {
  const { isDemoDataMode, dataSourceVersion, setDataSourceMode } = useWarmthGrid()
  const [tickets, setTickets] = useState<TicketSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedTicket, setSelectedTicket] = useState<TicketSummary | null>(null)
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [threadLoading, setThreadLoading] = useState(false)
  const [threadError, setThreadError] = useState<string | null>(null)

  const [replyBody, setReplyBody] = useState('')
  const [replyBusy, setReplyBusy] = useState(false)

  const [isNewOpen, setIsNewOpen] = useState(false)
  const [category, setCategory] = useState<SupportCategoryValue>('general')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const loadTickets = useCallback(async () => {
    if (isDemoDataMode) {
      setTickets([])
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
      const rows = await listMySupportRequests()
      const safe: TicketSummary[] = rows
        .filter((r): r is NonNullable<typeof r> => Boolean(r))
        .map((r) => ({
          id: r.id,
          category: r.category,
          subject: r.subject,
          status: r.status as SupportStatusValue,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          lastMessageAt: r.lastMessageAt,
        }))
      setTickets(safe)
      setSelectedId((current) => current ?? safe[0]?.id ?? null)
    } catch (err) {
      setError(toUserFacingError(err, 'Could not load your support conversations.'))
    } finally {
      setLoading(false)
    }
  }, [isDemoDataMode])

  const loadThread = useCallback(async (ticketId: string) => {
    if (isDemoDataMode) return
    setThreadLoading(true)
    setThreadError(null)
    try {
      const conv = await getSupportConversation(ticketId)
      setSelectedTicket({
        id: conv.ticket.id,
        category: conv.ticket.category,
        subject: conv.ticket.subject,
        status: conv.ticket.status as SupportStatusValue,
        createdAt: conv.ticket.createdAt,
        updatedAt: conv.ticket.updatedAt,
        lastMessageAt: conv.ticket.lastMessageAt,
      })
      setMessages(
        (conv.messages ?? [])
          .filter((m): m is NonNullable<typeof m> => Boolean(m))
          .map((m) => ({
            id: m.id,
            senderRole: m.senderRole,
            body: m.body,
            createdAt: m.createdAt,
          })),
      )
    } catch (err) {
      setThreadError(toUserFacingError(err, 'Could not load conversation messages.'))
    } finally {
      setThreadLoading(false)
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
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      if (isDemoDataMode) return
      if (selectedId) {
        return loadThread(selectedId)
      }
      setSelectedTicket(null)
      setMessages([])
    })
    return () => {
      active = false
    }
  }, [selectedId, loadThread, isDemoDataMode])

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    if (subject.trim().length < 3) {
      setFormError('Please enter a subject of at least 3 characters.')
      return
    }
    if (body.trim().length < 5) {
      setFormError('Please describe your question or issue (at least 5 characters).')
      return
    }

    setCreating(true)
    try {
      const clientRequestId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `req-${Date.now()}`
      const created = await createSupportRequest({
        category,
        subject: subject.trim(),
        message: body.trim(),
        clientRequestId,
      })
      setNotice('Support request submitted. An administrator will reply in this conversation.')
      setSubject('')
      setBody('')
      setCategory('general')
      setIsNewOpen(false)
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
      await loadTickets()
      setSelectedId(created.ticket.id)
    } catch (err) {
      setFormError(toUserFacingError(err, 'Could not submit your support request.'))
    } finally {
      setCreating(false)
    }
  }

  const handleReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedTicket || !replyBody.trim()) return
    setReplyBusy(true)
    setThreadError(null)
    try {
      const clientMessageId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `msg-${Date.now()}`
      await replySupportRequest({
        ticketId: selectedTicket.id,
        message: replyBody.trim(),
        clientMessageId,
      })
      setReplyBody('')
      await loadThread(selectedTicket.id)
      await loadTickets()
    } catch (err) {
      setThreadError(toUserFacingError(err, 'Could not send your reply.'))
    } finally {
      setReplyBusy(false)
    }
  }

  if (isDemoDataMode) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Support & Messages"
          description="Contact WarmthGrid AI administrators directly inside the app."
          badgeLabel="DEMO · Live Action Paused"
          badgeTone="amber"
        />
        <DemoModePausedCard
          featureName="Support & Messages"
          onSwitchToLive={() => setDataSourceMode('live')}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Support & Messages"
        description="Contact WarmthGrid AI administrators directly inside the app. In-app messaging is the primary verified support channel."
        badgeLabel="In-App Channel"
        badgeTone="teal"
        actions={
          <div className="flex gap-2">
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
            <Button
              size="sm"
              onClick={() => {
                setFormError(null)
                setIsNewOpen(true)
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New Request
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
          <p className="font-semibold">Support service unavailable</p>
          <p className="mt-1 text-xs">{error}</p>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="My Requests" subtitle="Select a thread to view replies." />
          <div className="p-3">
            {loading ? (
              <LoadingSkeleton variant="table" rows={3} />
            ) : tickets.length === 0 ? (
              <EmptyState
                icon={<MessageSquare className="h-6 w-6" />}
                title="No support requests"
                description="Start a conversation whenever you need help with donations, access, or coordination."
              />
            ) : (
              <ul className="space-y-1.5">
                {tickets.map((ticket) => (
                  <li key={ticket.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(ticket.id)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        selectedId === ticket.id
                          ? 'border-forest-600 bg-forest-50'
                          : 'border-border-warm bg-surface hover:bg-surface-muted'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-1 text-sm font-semibold text-ink">
                          {ticket.subject}
                        </p>
                        <Badge tone={statusTone(ticket.status)}>{ticket.status}</Badge>
                      </div>
                      <p className="mt-1 text-[11px] text-ink-subtle">
                        {ticket.category.replace('_', ' ')} ·{' '}
                        {new Date(ticket.lastMessageAt).toLocaleString()}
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
            title={selectedTicket ? selectedTicket.subject : 'Conversation'}
            subtitle={
              selectedTicket
                ? `Status: ${selectedTicket.status} · Category: ${selectedTicket.category.replace('_', ' ')}`
                : 'Select a support request on the left or create a new request.'
            }
          />
          <div className="space-y-4 p-5">
            {threadError ? (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
              >
                {threadError}
              </p>
            ) : null}

            {!selectedId ? (
              <p className="py-10 text-center text-sm text-ink-subtle">
                Choose a request to view the full message thread.
              </p>
            ) : threadLoading ? (
              <LoadingSkeleton variant="table" rows={3} />
            ) : (
              <>
                <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
                  {messages.map((msg) => {
                    const isAdmin = msg.senderRole === 'admin'
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-2xl border p-3.5 text-sm ${
                          isAdmin
                            ? 'border-forest-200 bg-forest-50/70'
                            : 'border-border-warm bg-canvas'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-ink">
                            {isAdmin ? 'WarmthGrid Administrator' : 'You'}
                          </span>
                          <span className="text-ink-subtle">
                            {new Date(msg.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-ink-muted">
                          {msg.body}
                        </p>
                      </div>
                    )
                  })}
                </div>

                {selectedTicket?.status === 'Closed' ? (
                  <p className="rounded-xl border border-border-warm bg-surface-muted p-3 text-xs text-ink-muted">
                    This conversation is closed. Create a new support request if you need further assistance.
                  </p>
                ) : (
                  <form onSubmit={handleReply} className="space-y-3 border-t border-border-warm pt-4">
                    <label className="block text-xs font-medium text-ink">
                      Reply
                      <textarea
                        rows={3}
                        maxLength={2000}
                        value={replyBody}
                        onChange={(e) => setReplyBody(e.target.value)}
                        placeholder="Write a follow-up message…"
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
                )}
              </>
            )}
          </div>
        </Card>
      </div>

      <Modal
        isOpen={isNewOpen}
        onClose={() => {
          if (!creating) setIsNewOpen(false)
        }}
        title="New Support Request"
        subtitle="Your message is visible only to you and WarmthGrid AI administrators."
      >
        <form onSubmit={handleCreate} noValidate className="space-y-4">
          {formError ? (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800"
            >
              {formError}
            </p>
          ) : null}

          <label className="block text-xs font-medium text-ink">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as SupportCategoryValue)}
              className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium text-ink">
            Subject *
            <input
              type="text"
              required
              maxLength={140}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Briefly summarize your request"
              className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
            />
          </label>

          <label className="block text-xs font-medium text-ink">
            Message *
            <textarea
              rows={4}
              required
              maxLength={2000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Share relevant details (do not include passwords or sensitive IDs)."
              className="mt-1.5 w-full rounded-xl border border-border-warm bg-canvas p-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-border-warm pt-4">
            <Button
              variant="ghost"
              disabled={creating}
              onClick={() => setIsNewOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? 'Submitting…' : 'Submit Request'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
