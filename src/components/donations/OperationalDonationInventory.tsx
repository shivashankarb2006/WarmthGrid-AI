import { Eye, Package, RefreshCw, Search, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../../app/useAuth'
import {
  adminUpdateDonationStatus,
  cancelMyDonation,
  listAllOperationalDonations,
  listMyDonations,
  listOperationalCentres,
  type DonationStatusValue,
} from '../../lib/api'
import { toUserFacingError } from '../../lib/apiErrors'
import { formatNumber } from '../../utils/formatters'
import { Badge, type BadgeTone } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card, CardHeader } from '../ui/Card'
import { EmptyState } from '../ui/EmptyState'
import { LoadingSkeleton } from '../ui/LoadingSkeleton'
import { Modal } from '../ui/Modal'

interface DonationRow {
  id: string
  donorLabel: string
  category: string
  itemLabel: string
  quantityTotal: number
  quantityAvailable: number
  unit: string
  condition: string
  sizeSummary?: string
  centreId: string
  dropoffDetails?: string | null
  notes?: string | null
  cancelledAt?: string | null
  cancellationReason?: string | null
  isOwn?: boolean
  status: DonationStatusValue
  loggedAt: string
}

const STATUS_OPTIONS: DonationStatusValue[] = [
  'registered',
  'inspected',
  'available',
  'allocated',
  'depleted',
  'cancelled',
]

function deriveStatus(
  rawStatus: string | null | undefined,
  quantityAvailable: number,
  quantityTotal: number,
): DonationStatusValue {
  if (rawStatus === 'available' && quantityAvailable <= 0) return 'depleted'
  if (
    rawStatus === 'registered' ||
    rawStatus === 'inspected' ||
    rawStatus === 'available' ||
    rawStatus === 'allocated' ||
    rawStatus === 'depleted' ||
    rawStatus === 'cancelled'
  ) {
    return rawStatus
  }
  if (quantityAvailable <= 0) return 'depleted'
  if (quantityAvailable < quantityTotal) return 'allocated'
  return 'available'
}

function statusTone(status: DonationStatusValue): BadgeTone {
  if (status === 'available') return 'forest'
  if (status === 'allocated') return 'teal'
  if (status === 'registered' || status === 'inspected') return 'amber'
  if (status === 'cancelled') return 'danger'
  return 'neutral'
}

function formatStatusLabel(status: DonationStatusValue): string {
  return status.charAt(0).toUpperCase() + status.slice(1)
}

export function OperationalDonationInventory({
  refreshKey = 0,
  mode = 'overview',
}: {
  refreshKey?: number
  mode?: 'overview' | 'history' | 'tracking'
}) {
  const { user } = useAuth()
  const isAdmin = user?.groups.includes('Admins') ?? false
  const isOperationalRole =
    user?.groups.some((group) => ['Admins', 'ShelterCoordinators'].includes(group)) ??
    false
  const isDonor = (user?.groups.includes('Donors') ?? false) && !isAdmin
  const isDualDonorAndCoordinator = isDonor && isOperationalRole
  const [scopeMode, setScopeMode] = useState<'operational' | 'own'>(
    isOperationalRole ? 'operational' : 'own',
  )
  const useOperationalView = isOperationalRole && (!isDualDonorAndCoordinator || scopeMode === 'operational')
  const requestSequence = useRef(0)

  const [rows, setRows] = useState<DonationRow[]>([])
  const [centreNames, setCentreNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [centresWarning, setCentresWarning] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<DonationStatusValue | ''>('')

  const [detailRow, setDetailRow] = useState<DonationRow | null>(null)
  const [statusTarget, setStatusTarget] = useState<DonationRow | null>(null)
  const [nextStatus, setNextStatus] = useState<DonationStatusValue>('available')
  const [statusNotes, setStatusNotes] = useState('')
  const [mutating, setMutating] = useState(false)
  const [mutationError, setMutationError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const sequence = ++requestSequence.current
    setLoading(true)
    setError(null)
    setCentresWarning(null)
    try {
      const [centresOutcome, donationsOutcome] = await Promise.allSettled([
        listOperationalCentres(),
        useOperationalView
          ? listAllOperationalDonations({ onlyAvailable: false })
          : listMyDonations(),
      ])
      if (sequence !== requestSequence.current) return

      if (centresOutcome.status === 'fulfilled') {
        setCentreNames(
          new Map(
            centresOutcome.value
              .filter((item): item is NonNullable<typeof item> => Boolean(item))
              .map((item) => [item.id, item.name]),
          ),
        )
      } else {
        setCentreNames(new Map())
        setCentresWarning(
          toUserFacingError(
            centresOutcome.reason,
            'Collection centre names could not be resolved right now; showing centre IDs instead.',
          ),
        )
      }

      if (donationsOutcome.status === 'rejected') {
        setRows([])
        setError(
          toUserFacingError(
            donationsOutcome.reason,
            'Unable to load AWS donation records.',
          ),
        )
        return
      }

      if (useOperationalView) {
        const page = donationsOutcome.value as Awaited<
          ReturnType<typeof listAllOperationalDonations>
        >
        setRows(
          page
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .map((item) => ({
              id: item.id,
              donorLabel: item.donorDisplayLabel,
              category: item.category,
              itemLabel: item.itemLabel,
              quantityTotal: item.quantityTotal,
              quantityAvailable: item.quantityAvailable,
              unit: item.unit ?? 'units',
              condition: item.condition,
              sizeSummary: item.sizeSummary,
              centreId: item.centreId,
              isOwn: false,
              status: deriveStatus(
                item.status,
                item.quantityAvailable,
                item.quantityTotal,
              ),
              loggedAt: item.loggedAt,
            })),
        )
      } else {
        const ownRows = donationsOutcome.value as Awaited<
          ReturnType<typeof listMyDonations>
        >
        setRows(
          ownRows
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .map((item) => ({
              id: item.id,
              donorLabel: item.donorName ?? '',
              category: item.category,
              itemLabel: item.itemLabel,
              quantityTotal: item.quantityTotal,
              quantityAvailable: item.quantityAvailable,
              unit: item.unit ?? 'units',
              condition: item.condition,
              sizeSummary: item.sizeSummary,
              centreId: item.centreId,
              dropoffDetails: item.dropoffDetails,
              notes: item.notes,
              cancelledAt: item.cancelledAt,
              cancellationReason: item.cancellationReason,
              isOwn: true,
              status: deriveStatus(
                item.status,
                item.quantityAvailable,
                item.quantityTotal,
              ),
              loggedAt: item.loggedAt,
            })),
        )
      }
    } finally {
      if (sequence === requestSequence.current) setLoading(false)
    }
  }, [useOperationalView])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) return refresh()
    })
    return () => {
      active = false
      requestSequence.current += 1
    }
  }, [refresh, user?.id, refreshKey])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (statusFilter && row.status !== statusFilter) return false
      if (!q) return true
      const centreName = (centreNames.get(row.centreId) ?? row.centreId).toLowerCase()
      return (
        row.itemLabel.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q) ||
        row.donorLabel.toLowerCase().includes(q) ||
        centreName.includes(q)
      )
    })
  }, [rows, search, statusFilter, centreNames])

  const handleCancelDonation = async (row: DonationRow) => {
    const ok = window.confirm(
      `Cancel donation "${row.itemLabel}" (${row.quantityTotal} ${row.unit})? This releases the reserved collection centre capacity if still unallocated.`,
    )
    if (!ok) return
    setMutating(true)
    setActionError(null)
    setNotice(null)
    try {
      const res = await cancelMyDonation(row.id, 'Cancelled by donor')
      setNotice(res.message || 'Donation cancelled.')
      await refresh()
      window.dispatchEvent(new Event('warmthgrid:refresh-centres'))
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
    } catch (err) {
      setActionError(toUserFacingError(err, 'Could not cancel donation.'))
    } finally {
      setMutating(false)
    }
  }

  const handleAdminStatusSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!statusTarget) return
    setMutationError(null)
    setMutating(true)
    try {
      const updatedToCancelled = nextStatus === 'cancelled'
      const res = await adminUpdateDonationStatus({
        donationId: statusTarget.id,
        status: nextStatus,
        notes: statusNotes.trim() || undefined,
      })
      setNotice(res.message || `Status updated to ${nextStatus}.`)
      setStatusTarget(null)
      setStatusNotes('')
      await refresh()
      if (updatedToCancelled) {
        window.dispatchEvent(new Event('warmthgrid:refresh-centres'))
      }
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
    } catch (err) {
      setMutationError(
        toUserFacingError(err, 'Could not update donation status.'),
      )
    } finally {
      setMutating(false)
    }
  }

  const title =
    mode === 'history'
      ? useOperationalView
        ? 'Donation History'
        : 'My Donation History'
      : mode === 'tracking'
        ? useOperationalView
          ? 'Donation Status Tracking'
          : 'My Donation Tracking'
        : useOperationalView
          ? 'Operational Donation Inventory'
          : 'My Donation Records'

  const subtitle = useOperationalView
    ? 'Authorized AWS inventory. Individual donor names are masked by the backend where required.'
    : 'Verified donations owned by your signed-in donor account.'

  return (
    <Card aria-label="AWS donation records">
      <CardHeader
        title={title}
        subtitle={subtitle}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {isDualDonorAndCoordinator ? (
              <div role="group" aria-label="Switch donation scope" className="inline-flex rounded-lg border border-border-warm bg-canvas p-0.5 text-xs">
                <button
                  type="button"
                  aria-pressed={scopeMode === 'operational'}
                  onClick={() => setScopeMode('operational')}
                  className={`rounded-md px-2.5 py-1 font-medium ${scopeMode === 'operational' ? 'bg-forest-700 text-white' : 'text-ink-muted hover:text-ink'}`}
                >
                  Operational
                </button>
                <button
                  type="button"
                  aria-pressed={scopeMode === 'own'}
                  onClick={() => setScopeMode('own')}
                  className={`rounded-md px-2.5 py-1 font-medium ${scopeMode === 'own' ? 'bg-forest-700 text-white' : 'text-ink-muted hover:text-ink'}`}
                >
                  My Donations
                </button>
              </div>
            ) : null}
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-ink-subtle"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search donations"
                placeholder="Search item, category, centre…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 rounded-lg border border-border-warm bg-canvas pr-3 pl-8 text-xs text-ink focus:border-forest-600 focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter by donation status"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as DonationStatusValue | '')
              }
              className="h-8 rounded-lg border border-border-warm bg-canvas px-2 text-xs text-ink focus:border-forest-600 focus:outline-none"
            >
              <option value="">All statuses</option>
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {formatStatusLabel(s)}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refresh()}
              disabled={loading}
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

      <div className="p-5">
        {notice ? (
          <p
            role="status"
            className="mb-4 rounded-xl border border-forest-200 bg-forest-50 px-4 py-2.5 text-xs text-forest-800"
          >
            {notice}
          </p>
        ) : null}

        {actionError ? (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"
          >
            <span>{actionError}</span>
            <button
              type="button"
              className="font-semibold underline"
              onClick={() => setActionError(null)}
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {centresWarning && !error ? (
          <p
            role="status"
            className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
          >
            {centresWarning}
          </p>
        ) : null}

        {loading ? (
          <LoadingSkeleton variant="table" rows={3} />
        ) : error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <p className="font-semibold">Could not load AWS donation records</p>
            <p className="mt-1 text-xs">{error}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void refresh()}
            >
              Retry
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Package className="h-6 w-6" />}
            title={
              rows.length === 0
                ? 'No donation records yet'
                : 'No donations match your filters'
            }
            description={
              rows.length === 0
                ? isOperationalRole
                  ? 'No donation batches have been registered in AWS yet.'
                  : 'Donations you submit against a registered collection centre will appear here.'
                : 'Try clearing the search query or selecting a different status filter.'
            }
          />
        ) : mode === 'tracking' ? (
          <ul className="space-y-3">
            {filtered.map((row) => {
              const allocatedUnits = Math.max(
                0,
                row.quantityTotal - row.quantityAvailable,
              )
              const pct =
                row.quantityTotal > 0
                  ? Math.round((allocatedUnits / row.quantityTotal) * 100)
                  : 0
              return (
                <li
                  key={row.id}
                  className="rounded-xl border border-border-warm bg-canvas p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-ink">
                        {row.itemLabel}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {row.category} · {centreNames.get(row.centreId) ?? row.centreId} ·{' '}
                        {row.loggedAt}
                      </p>
                    </div>
                    <Badge tone={statusTone(row.status)} dot>
                      {formatStatusLabel(row.status)}
                    </Badge>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                    <span>
                      Available: <strong className="text-ink">{formatNumber(row.quantityAvailable)}</strong>{' '}
                      / {formatNumber(row.quantityTotal)} {row.unit} ({pct}% allocated/dispatched)
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDetailRow(row)}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Details
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="border-b border-border-warm bg-surface-muted/60 text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                <tr>
                  <th className="px-4 py-3">Item &amp; Donor</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Collection Centre</th>
                  <th className="px-4 py-3 text-right">Available / Total</th>
                  <th className="px-4 py-3 text-right">Registered</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-warm/80">
                {filtered.map((row) => {
                  const canCancel =
                    isDonor &&
                    Boolean(row.isOwn) &&
                    row.status !== 'cancelled' &&
                    row.status !== 'allocated' &&
                    row.status !== 'depleted' &&
                    row.quantityAvailable === row.quantityTotal
                  return (
                    <tr key={row.id}>
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-ink">{row.itemLabel}</p>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {row.donorLabel}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone="teal">{row.category}</Badge>
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone={statusTone(row.status)} dot>
                          {formatStatusLabel(row.status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-ink-muted">
                        {centreNames.get(row.centreId) ?? row.centreId}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className="font-semibold text-forest-800">
                          {formatNumber(row.quantityAvailable)}
                        </span>
                        <span className="text-ink-subtle">
                          {' '}
                          / {formatNumber(row.quantityTotal)} {row.unit}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right text-xs text-ink-subtle">
                        {row.loggedAt}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDetailRow(row)}
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            View
                          </Button>
                          {isAdmin ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setStatusTarget(row)
                                setNextStatus(row.status)
                                setStatusNotes('')
                                setMutationError(null)
                              }}
                            >
                              Status
                            </Button>
                          ) : null}
                          {canCancel ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={mutating}
                              onClick={() => void handleCancelDonation(row)}
                            >
                              <XCircle
                                className="h-3.5 w-3.5 text-rose-700"
                                aria-hidden="true"
                              />
                              Cancel
                            </Button>
                          ) : null}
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

      <Modal
        isOpen={Boolean(detailRow)}
        onClose={() => setDetailRow(null)}
        title="Donation Details"
        subtitle={detailRow ? `Donation ID: ${detailRow.id}` : undefined}
      >
        {detailRow ? (
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Item</dt>
              <dd className="mt-0.5 text-ink">{detailRow.itemLabel}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Status</dt>
              <dd className="mt-0.5">
                <Badge tone={statusTone(detailRow.status)} dot>
                  {formatStatusLabel(detailRow.status)}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Donor</dt>
              <dd className="mt-0.5 text-ink">{detailRow.donorLabel}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Category</dt>
              <dd className="mt-0.5 text-ink">{detailRow.category}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Condition</dt>
              <dd className="mt-0.5 text-ink">{detailRow.condition}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Quantity</dt>
              <dd className="mt-0.5 text-ink">
                {formatNumber(detailRow.quantityAvailable)} available /{' '}
                {formatNumber(detailRow.quantityTotal)} {detailRow.unit}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Centre</dt>
              <dd className="mt-0.5 text-ink">
                {centreNames.get(detailRow.centreId) ?? detailRow.centreId}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Registered</dt>
              <dd className="mt-0.5 text-ink">{detailRow.loggedAt}</dd>
            </div>
            {detailRow.sizeSummary ? (
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Sizes</dt>
                <dd className="mt-0.5 text-ink">{detailRow.sizeSummary}</dd>
              </div>
            ) : null}
            {detailRow.dropoffDetails ? (
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Drop-off Details
                </dt>
                <dd className="mt-0.5 text-ink-muted">{detailRow.dropoffDetails}</dd>
              </div>
            ) : null}
            {detailRow.notes ? (
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Notes
                </dt>
                <dd className="mt-0.5 text-ink-muted">{detailRow.notes}</dd>
              </div>
            ) : null}
            {detailRow.cancelledAt || detailRow.cancellationReason ? (
              <div className="sm:col-span-2 rounded-xl border border-rose-200 bg-rose-50 p-3">
                <dt className="text-xs font-semibold uppercase text-rose-800">
                  Cancellation Details
                </dt>
                {detailRow.cancelledAt ? (
                  <dd className="mt-0.5 text-xs text-rose-900">
                    Cancelled at: {new Date(detailRow.cancelledAt).toLocaleString()}
                  </dd>
                ) : null}
                {detailRow.cancellationReason ? (
                  <dd className="mt-0.5 text-xs text-rose-900">
                    Reason: {detailRow.cancellationReason}
                  </dd>
                ) : null}
              </div>
            ) : null}
          </dl>
        ) : null}
      </Modal>

      <Modal
        isOpen={Boolean(statusTarget)}
        onClose={() => {
          if (!mutating) setStatusTarget(null)
        }}
        title="Update Donation Status"
        subtitle={
          statusTarget
            ? `${statusTarget.itemLabel} (${statusTarget.quantityAvailable}/${statusTarget.quantityTotal} ${statusTarget.unit})`
            : undefined
        }
      >
        <form onSubmit={handleAdminStatusSubmit} className="space-y-4">
          {mutationError ? (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
            >
              {mutationError}
            </p>
          ) : null}
          <label className="block text-xs font-medium text-ink">
            New Status
            <select
              value={nextStatus}
              onChange={(e) =>
                setNextStatus(e.target.value as DonationStatusValue)
              }
              className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink"
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {formatStatusLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-ink">
            Admin Notes (Optional)
            <textarea
              rows={2}
              maxLength={400}
              value={statusNotes}
              onChange={(e) => setStatusNotes(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-border-warm bg-canvas p-3 text-sm text-ink"
            />
          </label>
          <div className="flex justify-end gap-2 border-t border-border-warm pt-4">
            <Button
              variant="ghost"
              disabled={mutating}
              onClick={() => setStatusTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={mutating}>
              {mutating ? 'Saving…' : 'Update Status'}
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  )
}
