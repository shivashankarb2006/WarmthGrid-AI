import { CheckCircle2, Info, MapPin, RefreshCw, RotateCcw, Scale, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../app/useAuth'
import { useWarmthGrid } from '../../app/useWarmthGrid'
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

type LiveRecommendation = NonNullable<Awaited<ReturnType<typeof getAllocationRecommendations>>[number]>
type DonationRows = Awaited<ReturnType<typeof listAllOperationalDonations>>

interface DisplayRecommendation {
  id: string
  requestId: string
  shelterId: string
  donationId: string
  centreId: string
  category: string
  recommendedUnits: number
  distanceKm: number
  priorityScore: number
  urgencyWeight: number
  proximityScore: number
  inventoryFit: number
  weatherExposure: number
  rationale: string
  status: string
  isDemo?: boolean
}

export function OperationalAllocationPanel() {
  const { user } = useAuth()
  const {
    isDemoDataMode,
    isDevAuthBypassDemo,
    dataSourceVersion,
    demoDataLoaded,
    recommendations: demoRecs,
    allocations: demoAllocations,
    donations: demoDonations,
    requests: demoRequests,
    shelters: demoShelters,
    centres: demoCentres,
    approveRecommendation,
    dismissRecommendation,
    restoreDismissedRecommendations,
    resetDemoState,
  } = useWarmthGrid()

  const isAdmin = (user?.groups.includes('Admins') ?? false) || (isDevAuthBypassDemo && !user)
  const roleKey = user?.groups.slice().sort().join(',') ?? ''
  const requestSequence = useRef(0)
  const [recommendations, setRecommendations] = useState<LiveRecommendation[]>([])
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
    if (isDemoDataMode) {
      setLoading(false)
      setError(null)
      setRecommendations([])
      setAllocations([])
      setInventory([])
      setRequests([])
      setShelters([])
      setCentres([])
      return
    }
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
      setRecommendations(recommendationRows.filter((item): item is LiveRecommendation => Boolean(item)))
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
  }, [isDemoDataMode])

  useEffect(() => {
    // Starts asynchronous AWS reads in Live AWS Mode only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    return () => { requestSequence.current += 1 }
  }, [refresh, roleKey, user?.id, isDemoDataMode, dataSourceVersion])

  const activeRecommendations = useMemo<DisplayRecommendation[]>(() => {
    if (isDemoDataMode) {
      return demoRecs.map((rec) => ({
        id: rec.id,
        requestId: rec.requestId,
        shelterId: rec.shelterId,
        donationId: rec.batchId,
        centreId: rec.centreId,
        category: rec.category,
        recommendedUnits: rec.recommendedUnits,
        distanceKm: rec.distanceKm,
        priorityScore: rec.priorityScore,
        urgencyWeight: rec.scoreBreakdown.urgencyWeight,
        proximityScore: rec.scoreBreakdown.proximityScore,
        inventoryFit: rec.scoreBreakdown.inventoryFit,
        weatherExposure: rec.scoreBreakdown.weatherExposure,
        rationale: rec.rationale,
        status: rec.status,
        isDemo: true,
      }))
    }
    return recommendations
  }, [isDemoDataMode, demoRecs, recommendations])

  const activeInventory = useMemo(
    () =>
      isDemoDataMode
        ? demoDonations.filter(
            (d) =>
              d.quantityAvailable > 0 &&
              (!d.status || d.status === 'available' || d.status === 'allocated'),
          )
        : inventory,
    [isDemoDataMode, demoDonations, inventory],
  )
  const activeRequests = isDemoDataMode ? demoRequests : requests
  const activeShelters = isDemoDataMode ? demoShelters : shelters
  const activeCentres = isDemoDataMode ? demoCentres : centres
  const activeAllocations = isDemoDataMode ? demoAllocations : allocations
  const effectiveLoading = isDemoDataMode ? !demoDataLoaded : loading
  const effectiveError = isDemoDataMode ? null : error

  const hasDismissedDemoRecs =
    isDemoDataMode && activeRecommendations.some((rec) => rec.status === 'dismissed')

  const stage = async (recommendation: DisplayRecommendation) => {
    setBusyId(recommendation.id)
    setNotice(null)
    setActionError(null)
    try {
      if (isDemoDataMode) {
        const outcome = approveRecommendation(recommendation.id)
        if (!outcome.ok) setActionError(outcome.message)
        else setNotice(outcome.message)
        return
      }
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

  const shelterMap = useMemo(() => new Map(activeShelters.map((item) => [item.id, item])), [activeShelters])
  const centreMap = useMemo(() => new Map(activeCentres.map((item) => [item.id, item])), [activeCentres])
  const donationMap = useMemo(() => new Map(activeInventory.map((item) => [item.id, item])), [activeInventory])
  const requestMap = useMemo(() => new Map(activeRequests.map((item) => [item.id, item])), [activeRequests])

  const unmatchedRequests = useMemo(
    () =>
      activeRequests.filter((req) => {
        if (req.urgency === 'fulfilled' || req.quantityFulfilled >= req.quantityRequested) return false
        return !activeRecommendations.some((rec) => rec.requestId === req.id && rec.status === 'suggested')
      }),
    [activeRequests, activeRecommendations],
  )

  const supplyVsDemand = useMemo(
    () =>
      ITEM_CATEGORIES.map((category) => {
        const available = activeInventory
          .filter((d) => d.category === category)
          .reduce((sum, d) => sum + d.quantityAvailable, 0)
        const demand = activeRequests
          .filter((r) => r.category === category && r.urgency !== 'fulfilled')
          .reduce((sum, r) => sum + Math.max(0, r.quantityRequested - r.quantityFulfilled), 0)
        return { category, available, demand, surplus: available - demand }
      }),
    [activeInventory, activeRequests],
  )

  const selectedRecommendation = useMemo(() => {
    if (activeRecommendations.length === 0) return null
    return activeRecommendations.find((item) => item.id === selectedRecId) ?? activeRecommendations[0]
  }, [activeRecommendations, selectedRecId])

  const hasSupplyOrDemand = supplyVsDemand.some((row) => row.available > 0 || row.demand > 0)

  return (
    <div
      className="space-y-6"
      aria-label={isDemoDataMode ? 'DEMO allocation recommendations' : 'AWS allocation recommendations'}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          {isDemoDataMode
            ? 'Deterministic rule-based pairings computed strictly in memory from isolated DEMO requests and stock.'
            : 'Deterministic rule-based pairings computed in AWS Lambda from authorized open requests and available inventory.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {hasDismissedDemoRecs && isAdmin ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const outcome = restoreDismissedRecommendations()
                if (outcome.ok) setNotice(outcome.message)
                else setActionError(outcome.message)
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Restore Dismissed
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() => (isDemoDataMode ? resetDemoState() : void refresh())}
            disabled={effectiveLoading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${effectiveLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            {isDemoDataMode ? 'Reset Demo Data' : 'Refresh Data'}
          </Button>
        </div>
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

      {effectiveError ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-semibold">Unable to load allocation recommendations</p>
          <p className="mt-1 text-xs">{effectiveError}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      ) : null}

      {effectiveLoading ? (
        <LoadingSkeleton variant="cards" rows={3} />
      ) : !effectiveError ? (
        <>
          <Card>
            <CardHeader
              title={isDemoDataMode ? 'Inventory vs. Open Shelter Demand (DEMO)' : 'Inventory vs. Open Shelter Demand'}
              subtitle={
                isDemoDataMode
                  ? 'Sample balance computed from isolated in-memory DEMO donations and requests'
                  : 'Live balance computed from persisted AWS donations and shelter requests'
              }
              action={
                <Badge tone={isDemoDataMode ? 'amber' : 'teal'}>
                  <Scale className="h-3 w-3" aria-hidden="true" />
                  {isDemoDataMode ? 'DEMO Balance Check' : 'Balance Check'}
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
                  No available donation inventory or open shelter requests exist yet.
                </p>
              </div>
            )}
          </Card>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">
                  {isDemoDataMode ? 'Allocation Recommendations (DEMO)' : 'Allocation Recommendations'} ({activeRecommendations.length})
                </h2>
                {activeRecommendations.length > 0 ? (
                  <span className="text-xs text-ink-subtle">
                    Click a card to inspect score weights
                  </span>
                ) : null}
              </div>

              {activeRecommendations.length === 0 ? (
                <EmptyState
                  icon={<Sparkles className="h-6 w-6" />}
                  title="No allocation pairings available"
                  description="Recommendations are generated once matching open shelter requests and available donation batches exist."
                />
              ) : (
                <ul className="space-y-3">
                  {activeRecommendations.map((item) => {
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
                                  {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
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
                              <div className="flex flex-wrap items-center gap-2">
                                {isDemoDataMode ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={busyId !== null}
                                    onClick={() => {
                                      const outcome = dismissRecommendation(item.id)
                                      if (outcome.ok) setNotice(outcome.message)
                                      else setActionError(outcome.message)
                                    }}
                                  >
                                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                                    Dismiss
                                  </Button>
                                ) : null}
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
                                  {busyId === item.id
                                    ? 'Staging…'
                                    : isDemoDataMode
                                      ? 'Stage Allocation (DEMO)'
                                      : 'Stage Allocation'}
                                </Button>
                              </div>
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
                  subtitle={
                    isDemoDataMode
                      ? 'Deterministic score breakdown (DEMO local preview)'
                      : 'Deterministic score breakdown from AWS Lambda'
                  }
                  action={<Badge tone={isDemoDataMode ? 'amber' : 'neutral'}>{isDemoDataMode ? 'DEMO Rules' : 'Rule-Based Engine'}</Badge>}
                />
                {selectedRecommendation ? (
                  <div className="space-y-5 p-5">
                    <div className="rounded-xl border border-border-warm bg-canvas p-3.5 text-xs leading-relaxed text-ink-muted">
                      <div className="flex items-start gap-2">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
                        <p>
                          Scores are calculated using deterministic rules (urgency,
                          proximity, inventory coverage fit, and overnight
                          temperature exposure), not ML forecasting.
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
                    Select a recommendation to inspect its scoring breakdown and rationale.
                  </div>
                )}
              </Card>
            </div>
          </div>

          {unmatchedRequests.length > 0 ? (
            <Card>
              <CardHeader
                title={`Insufficient Stock / Unmatched Requests (${unmatchedRequests.length})`}
                subtitle="Open shelter needs with zero matching available stock right now"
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
              title={`Staged Allocation History (${activeAllocations.length})`}
              subtitle={
                isDemoDataMode
                  ? 'Isolated DEMO staged allocations (in-memory only — not persisted to DynamoDB)'
                  : 'Persisted allocation records created atomically in Amazon DynamoDB'
              }
            />
            {activeAllocations.length === 0 ? (
              <div className="p-5">
                <p className="text-sm text-ink-muted">
                  No allocations have been staged yet. Once an Admin stages a recommendation above, its delivery link and score breakdown appear here.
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
                    {activeAllocations.map((alloc) => (
                      <tr key={alloc.id}>
                        <td className="px-4 py-3 font-medium text-ink">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{alloc.category}</span>
                            {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
                          </div>
                        </td>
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
