import { CheckCircle2, Info, MapPin, RefreshCw, Scale, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../app/useAuth'
import { ITEM_CATEGORIES } from '../../data/categories'
import {
  getAllocationRecommendations,
  listAllOperationalDonations,
  listAuthorizedAllocations,
  listAuthorizedShelterRequests,
  listAuthorizedShelters,
  listOperationalCentres,
  stageOperationalAllocation,
} from '../../lib/api'
import { toUserFacingError } from '../../lib/apiErrors'
import { formatNumber } from '../../utils/formatters'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card, CardHeader } from '../ui/Card'
import { EmptyState } from '../ui/EmptyState'
import { LoadingSkeleton } from '../ui/LoadingSkeleton'
import { ProgressBar } from '../ui/ProgressBar'

type Recommendation = NonNullable<Awaited<ReturnType<typeof getAllocationRecommendations>>[number]>
type DonationRows = Awaited<ReturnType<typeof listAllOperationalDonations>>

export function OperationalAllocationPanel() {
  const { user } = useAuth()
  const isAdmin = user?.groups.includes('Admins') ?? false
  const roleKey = user?.groups.slice().sort().join(',') ?? ''
  const requestSequence = useRef(0)
  const [recommendations, setRecommendations] = useState<Recommendation[]>([])
  const [allocations, setAllocations] = useState<Awaited<ReturnType<typeof listAuthorizedAllocations>>>([])
  const [inventory, setInventory] = useState<DonationRows>([])
  const [requests, setRequests] = useState<Awaited<ReturnType<typeof listAuthorizedShelterRequests>>>([])
  const [shelters, setShelters] = useState<Awaited<ReturnType<typeof listAuthorizedShelters>>>([])
  const [centres, setCentres] = useState<Awaited<ReturnType<typeof listOperationalCentres>>>([])
  const [selectedRecId, setSelectedRecId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const sequence = ++requestSequence.current
    setLoading(true)
    setError(null)
    setRecommendations([])
    setAllocations([])
    setInventory([])
    setRequests([])
    setShelters([])
    setCentres([])
    try {
      const [recommendationRows, donationPage, requestRows, shelterRows, centreRows, allocationRows] = await Promise.all([
        getAllocationRecommendations(),
        listAllOperationalDonations({ onlyAvailable: true }),
        listAuthorizedShelterRequests(),
        listAuthorizedShelters(),
        listOperationalCentres(),
        listAuthorizedAllocations(),
      ])
      if (sequence !== requestSequence.current) return
      setRecommendations(recommendationRows.filter((item): item is Recommendation => Boolean(item)))
      setInventory(donationPage.filter((item): item is NonNullable<typeof item> => Boolean(item)))
      setRequests(requestRows.filter((item): item is NonNullable<typeof item> => Boolean(item)))
      setShelters(shelterRows.filter((item): item is NonNullable<typeof item> => Boolean(item)))
      setCentres(centreRows.filter((item): item is NonNullable<typeof item> => Boolean(item)))
      setAllocations(allocationRows.filter((item): item is NonNullable<typeof item> => Boolean(item)))
    } catch (loadError) {
      if (sequence !== requestSequence.current) return
      setError(toUserFacingError(loadError, 'Unable to load AWS allocation data.'))
    } finally {
      if (sequence === requestSequence.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    // Starts asynchronous AWS reads; state updates resolve after completion.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    return () => { requestSequence.current += 1 }
  }, [refresh, roleKey, user?.id])

  const stage = async (recommendation: Recommendation) => {
    setBusyId(recommendation.id)
    setNotice(null)
    setActionError(null)
    try {
      const result = await stageOperationalAllocation({
        requestId: recommendation.requestId,
        donationId: recommendation.donationId,
        units: recommendation.recommendedUnits,
      })
      setNotice(result.message)
      await refresh()
    } catch (stageError) {
      setActionError(toUserFacingError(stageError, 'Allocation staging failed.'))
    } finally {
      setBusyId(null)
    }
  }

  const shelterMap = useMemo(() => new Map(shelters.map((item) => [item.id, item])), [shelters])
  const centreMap = useMemo(() => new Map(centres.map((item) => [item.id, item])), [centres])
  const donationMap = useMemo(() => new Map(inventory.map((item) => [item.id, item])), [inventory])
  const requestMap = useMemo(() => new Map(requests.map((item) => [item.id, item])), [requests])

  const unmatchedRequests = useMemo(
    () =>
      requests.filter((req) => {
        if (req.urgency === 'fulfilled' || req.quantityFulfilled >= req.quantityRequested) return false
        return !recommendations.some((rec) => rec.requestId === req.id && rec.status === 'suggested')
      }),
    [requests, recommendations],
  )

  const supplyVsDemand = useMemo(
    () =>
      ITEM_CATEGORIES.map((category) => {
        const available = inventory
          .filter((d) => d.category === category)
          .reduce((sum, d) => sum + d.quantityAvailable, 0)
        const demand = requests
          .filter((r) => r.category === category && r.urgency !== 'fulfilled')
          .reduce((sum, r) => sum + Math.max(0, r.quantityRequested - r.quantityFulfilled), 0)
        return { category, available, demand, surplus: available - demand }
      }),
    [inventory, requests],
  )

  const selectedRecommendation = useMemo(() => {
    if (recommendations.length === 0) return null
    return recommendations.find((item) => item.id === selectedRecId) ?? recommendations[0]
  }, [recommendations, selectedRecId])

  const hasSupplyOrDemand = supplyVsDemand.some((row) => row.available > 0 || row.demand > 0)

  return (
    <div className="space-y-6" aria-label="AWS allocation recommendations">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          Deterministic rule-based pairings computed in AWS Lambda from authorized open requests and available inventory.
        </p>
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh Data
        </Button>
      </div>

      {notice ? (
        <div role="status" className="rounded-xl border border-forest-200 bg-forest-50 p-3 text-sm text-forest-800">
          {notice}
        </div>
      ) : null}

      {actionError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <span>{actionError}</span>
          <button
            type="button"
            className="text-xs font-semibold underline"
            onClick={() => setActionError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-semibold">Unable to load allocation recommendations</p>
          <p className="mt-1 text-xs">{error}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton variant="cards" rows={3} />
      ) : !error ? (
        <>
          <Card>
            <CardHeader
              title="Inventory vs. Open Shelter Demand"
              subtitle="Live balance computed from persisted AWS donations and shelter requests"
              action={
                <Badge tone="teal">
                  <Scale className="h-3 w-3" aria-hidden="true" />
                  Balance Check
                </Badge>
              }
            />
            {hasSupplyOrDemand ? (
              <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
                {supplyVsDemand.map((row) => (
                  <div
                    key={row.category}
                    className="rounded-xl border border-border-warm bg-canvas p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-ink">{row.category}</span>
                      <Badge tone={row.surplus >= 0 ? 'forest' : 'amber'}>
                        {row.surplus >= 0 ? `+${row.surplus} net` : `${row.surplus} gap`}
                      </Badge>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-surface p-2.5">
                        <p className="text-ink-subtle">Available Stock</p>
                        <p className="mt-0.5 text-base font-bold tabular-nums text-forest-800">
                          {formatNumber(row.available)}
                        </p>
                      </div>
                      <div className="rounded-lg bg-surface p-2.5">
                        <p className="text-ink-subtle">Shelter Demand</p>
                        <p className="mt-0.5 text-base font-bold tabular-nums text-amber-700">
                          {formatNumber(row.demand)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-5">
                <p role="status" className="text-sm text-ink-muted">
                  No available donation inventory or open shelter requests exist in AWS yet.
                </p>
              </div>
            )}
          </Card>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">
                  Allocation Recommendations ({recommendations.length})
                </h2>
                {recommendations.length > 0 ? (
                  <span className="text-xs text-ink-subtle">
                    Click a card to inspect score weights
                  </span>
                ) : null}
              </div>

              {recommendations.length === 0 ? (
                <EmptyState
                  icon={<Sparkles className="h-6 w-6" />}
                  title="No allocation pairings available"
                  description="Recommendations are generated once matching open shelter requests and available donation batches exist in AWS."
                />
              ) : (
                <ul className="space-y-3">
                  {recommendations.map((item) => {
                    const donation = donationMap.get(item.donationId)
                    const request = requestMap.get(item.requestId)
                    const centre = centreMap.get(item.centreId)
                    const shelter = shelterMap.get(item.shelterId)
                    const availableUnits = donation?.quantityAvailable ?? 0
                    const requiredGap = request
                      ? Math.max(0, request.quantityRequested - request.quantityFulfilled)
                      : item.recommendedUnits
                    const shortfall = Math.max(0, requiredGap - item.recommendedUnits)
                    const isSelected = selectedRecommendation?.id === item.id
                    return (
                      <li key={item.id}>
                        <Card
                          className={`p-5 transition-all ${
                            isSelected
                              ? 'border-forest-600 ring-2 ring-forest-600/20'
                              : 'hover:border-forest-200'
                          }`}
                        >
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedRecId(item.id)}
                            className="block w-full cursor-pointer rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-600"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge tone="teal">{item.category}</Badge>
                                  <Badge tone="amber">Priority Score {item.priorityScore}/100</Badge>
                                  {shortfall > 0 ? (
                                    <Badge tone="danger">Partial · {shortfall} short</Badge>
                                  ) : (
                                    <Badge tone="forest">Full Coverage</Badge>
                                  )}
                                </div>
                                <h3 className="mt-2.5 text-base font-semibold text-ink">
                                  {centre?.name ?? 'Authorized Centre'} → {shelter?.name ?? 'Authorized Shelter'}
                                </h3>
                              </div>
                              <div className="text-right">
                                <p className="text-xl font-bold tabular-nums text-forest-800">
                                  {item.recommendedUnits} units
                                </p>
                                <p className="text-xs text-ink-subtle">
                                  {item.distanceKm.toFixed(1)} km route
                                </p>
                              </div>
                            </div>
                            <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                              <div className="rounded-lg border border-border-warm bg-canvas p-2">
                                <span className="block text-[11px] text-ink-subtle">Available</span>
                                <span className="font-semibold tabular-nums text-ink">{formatNumber(availableUnits)}</span>
                              </div>
                              <div className="rounded-lg border border-border-warm bg-canvas p-2">
                                <span className="block text-[11px] text-ink-subtle">Required</span>
                                <span className="font-semibold tabular-nums text-amber-700">{formatNumber(requiredGap)}</span>
                              </div>
                              <div className="rounded-lg border border-border-warm bg-canvas p-2">
                                <span className="block text-[11px] text-ink-subtle">Recommended</span>
                                <span className="font-semibold tabular-nums text-forest-800">{formatNumber(item.recommendedUnits)}</span>
                              </div>
                            </div>
                            <p className="mt-2 text-xs text-ink-muted">
                              {item.rationale}
                            </p>
                          </button>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-warm/80 pt-3">
                            <span className="inline-flex items-center gap-1.5 text-xs text-ink-subtle">
                              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                              {centre?.district ?? 'Centre'} to {shelter?.district ?? 'Shelter'}
                            </span>
                            {isAdmin && item.status === 'suggested' ? (
                              <Button
                                size="sm"
                                disabled={
                                  busyId !== null ||
                                  !donation ||
                                  item.recommendedUnits > donation.quantityAvailable
                                }
                                onClick={() => void stage(item)}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {busyId === item.id ? 'Staging…' : 'Stage Allocation'}
                              </Button>
                            ) : isAdmin ? (
                              <span className="text-xs text-ink-subtle">
                                Status: {item.status}
                              </span>
                            ) : (
                              <span className="text-xs text-ink-subtle">
                                Staging requires Admin access
                              </span>
                            )}
                          </div>
                        </Card>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div className="lg:col-span-5">
              <Card className="sticky top-24">
                <CardHeader
                  title="Explainability Panel"
                  subtitle="Deterministic score breakdown from AWS Lambda"
                  action={<Badge tone="neutral">Rule-Based Engine</Badge>}
                />
                {selectedRecommendation ? (
                  <div className="space-y-5 p-5">
                    <div className="rounded-xl border border-border-warm bg-canvas p-3.5 text-xs leading-relaxed text-ink-muted">
                      <div className="flex items-start gap-2">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
                        <p>
                          Scores are calculated using deterministic backend rules
                          (urgency, proximity, inventory coverage fit, and
                          overnight temperature exposure), not ML forecasting.
                        </p>
                      </div>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                        Selected Pairing
                      </p>
                      <p className="mt-1 text-sm font-semibold text-ink">
                        {centreMap.get(selectedRecommendation.centreId)?.name ?? 'Authorized Centre'} →{' '}
                        {shelterMap.get(selectedRecommendation.shelterId)?.name ?? 'Authorized Shelter'}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {selectedRecommendation.recommendedUnits} units of {selectedRecommendation.category} · Total Score:{' '}
                        <strong className="text-forest-800">{selectedRecommendation.priorityScore}/100</strong>
                      </p>
                    </div>
                    <div className="space-y-3.5">
                      <ProgressBar
                        value={selectedRecommendation.urgencyWeight}
                        max={35}
                        tone="amber"
                        label={`Urgency Severity (${selectedRecommendation.urgencyWeight}/35 pts)`}
                        showPercent
                      />
                      <ProgressBar
                        value={selectedRecommendation.proximityScore}
                        max={25}
                        tone="teal"
                        label={`Route Proximity (${selectedRecommendation.proximityScore}/25 pts)`}
                        showPercent
                      />
                      <ProgressBar
                        value={selectedRecommendation.inventoryFit}
                        max={25}
                        tone="forest"
                        label={`Inventory Coverage Fit (${selectedRecommendation.inventoryFit}/25 pts)`}
                        showPercent
                      />
                      <ProgressBar
                        value={selectedRecommendation.weatherExposure}
                        max={15}
                        tone="amber"
                        label={`Overnight Cold Exposure (${selectedRecommendation.weatherExposure}/15 pts)`}
                        showPercent
                      />
                    </div>
                    <div className="rounded-xl border border-border-warm bg-canvas p-3.5 text-xs leading-relaxed text-ink-muted">
                      <p className="font-semibold text-ink">Decision Rationale</p>
                      <p className="mt-1">{selectedRecommendation.rationale}</p>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 text-center text-sm text-ink-muted">
                    Select an AWS recommendation to inspect its scoring breakdown and rationale.
                  </div>
                )}
              </Card>
            </div>
          </div>

          {unmatchedRequests.length > 0 ? (
            <Card>
              <CardHeader
                title={`Insufficient Stock / Unmatched Requests (${unmatchedRequests.length})`}
                subtitle="Open shelter needs with zero matching available stock in AWS right now"
              />
              <ul className="divide-y divide-border-warm px-5 pb-4">
                {unmatchedRequests.map((req) => {
                  const shelter = shelterMap.get(req.shelterId)
                  const remaining = Math.max(0, req.quantityRequested - req.quantityFulfilled)
                  return (
                    <li key={req.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <div>
                        <p className="font-medium text-ink">
                          {req.category} · {shelter?.name ?? 'Authorized Shelter'}
                        </p>
                        <p className="text-xs text-ink-muted">
                          Remaining gap: {formatNumber(remaining)} units · Needed by: {req.neededBy}
                        </p>
                      </div>
                      <Badge tone="danger">Insufficient stock</Badge>
                    </li>
                  )
                })}
              </ul>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title={`Staged Allocation History (${allocations.length})`}
              subtitle="Persisted allocation records created atomically in Amazon DynamoDB"
            />
            {allocations.length === 0 ? (
              <div className="p-5">
                <p className="text-sm text-ink-muted">
                  No allocations have been staged in AWS yet. Once an Admin stages a recommendation above, its delivery link and score breakdown appear here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="border-b border-border-warm bg-surface-muted/60 text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                    <tr>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Route</th>
                      <th className="px-4 py-3 text-right">Units</th>
                      <th className="px-4 py-3 text-right">Score</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-warm/80">
                    {allocations.map((alloc) => (
                      <tr key={alloc.id}>
                        <td className="px-4 py-3 font-medium text-ink">{alloc.category}</td>
                        <td className="px-4 py-3 text-xs text-ink-muted">
                          {centreMap.get(alloc.centreId)?.name ?? alloc.centreId} →{' '}
                          {shelterMap.get(alloc.shelterId)?.name ?? alloc.shelterId}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink">{formatNumber(alloc.recommendedUnits)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink-muted">{alloc.priorityScore}/100</td>
                        <td className="px-4 py-3">
                          <Badge tone={alloc.status === 'approved' ? 'forest' : alloc.status === 'dismissed' ? 'neutral' : 'amber'}>
                            {alloc.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}
    </div>
  )
}
