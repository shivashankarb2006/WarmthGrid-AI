import {
  Building2,
  ClipboardList,
  HeartHandshake,
  Info,
  PackageCheck,
  RefreshCw,
  Truck,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../app/useAuth'
import { useWarmthGrid } from '../../app/useWarmthGrid'
import {
  listAllOperationalDonations,
  listAuthorizedAllocations,
  listAuthorizedDeliveries,
  listAuthorizedShelterRequests,
  listAuthorizedVolunteers,
} from '../../lib/api'
import { toUserFacingError } from '../../lib/apiErrors'
import { formatNumber } from '../../utils/formatters'
import { CategoryBarChart, type BarDatum } from '../charts/CategoryBarChart'
import { DonutChart, type DonutSlice } from '../charts/DonutChart'
import { Button } from '../ui/Button'
import { Card, CardHeader } from '../ui/Card'
import { EmptyState } from '../ui/EmptyState'
import { LoadingSkeleton } from '../ui/LoadingSkeleton'
import { StatCard } from '../ui/StatCard'

interface AnalyticsMetric {
  label: string
  value: string
  detail: string
  tone: 'forest' | 'teal' | 'amber'
  icon: typeof HeartHandshake
}

const SLICE_COLORS = [
  '#1B4332',
  '#2D6A4F',
  '#2A646F',
  '#3A7D89',
  '#D97706',
  '#B45309',
]

export function OperationalAnalyticsPanel() {
  const { user } = useAuth()
  const {
    isDemoDataMode,
    isDevAuthBypassDemo,
    dataSourceVersion,
    demoDataLoaded,
    donations: demoDonations,
    requests: demoRequests,
    allocations: demoAllocations,
    deliveries: demoDeliveries,
    volunteers: demoVolunteers,
    resetDemoState,
  } = useWarmthGrid()

  const isAdmin = (user?.groups.includes('Admins') ?? false) || (isDevAuthBypassDemo && !user)

  const [metrics, setMetrics] = useState<AnalyticsMetric[]>([])
  const [categorySlices, setCategorySlices] = useState<DonutSlice[]>([])
  const [deliveryBars, setDeliveryBars] = useState<BarDatum[]>([])
  const [volunteerBars, setVolunteerBars] = useState<BarDatum[]>([])
  const [inventoryLoaded, setInventoryLoaded] = useState(false)
  const [deliveriesLoaded, setDeliveriesLoaded] = useState(false)
  const [volunteersLoaded, setVolunteersLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [unavailableSources, setUnavailableSources] = useState<string[]>([])
  const requestSequence = useRef(0)

  const demoComputed = useMemo(() => {
    if (!isDemoDataMode || !demoDataLoaded || !isAdmin) return null
    const activeInventory = demoDonations.filter((row) => row.status !== 'cancelled')
    const cancelledCount = demoDonations.length - activeInventory.length
    const totalUnits = activeInventory.reduce((sum, row) => sum + row.quantityTotal, 0)
    const availableUnits = activeInventory.reduce((sum, row) => sum + row.quantityAvailable, 0)
    const requested = demoRequests.reduce((sum, row) => sum + row.quantityRequested, 0)
    const staged = demoRequests.reduce((sum, row) => sum + row.quantityFulfilled, 0)
    const pending = demoDeliveries.filter((row) => row.status === 'pending').length
    const assigned = demoDeliveries.filter((row) => row.status === 'assigned').length
    const completed = demoDeliveries.filter((row) => row.status === 'completed').length

    const categories = new Map<string, number>()
    for (const row of activeInventory) {
      categories.set(row.category, (categories.get(row.category) ?? 0) + row.quantityTotal)
    }

    return {
      metrics: [
        { label: 'Donation Batches (DEMO)', value: formatNumber(activeInventory.length), detail: cancelledCount > 0 ? `Active sample (${cancelledCount} cancelled)` : 'Active DEMO donation batches', tone: 'forest' as const, icon: HeartHandshake },
        { label: 'Units Donated (DEMO)', value: formatNumber(totalUnits), detail: 'Sample total (excludes cancelled)', tone: 'forest' as const, icon: PackageCheck },
        { label: 'Units Available (DEMO)', value: formatNumber(availableUnits), detail: 'Unallocated sample stock on hand', tone: 'teal' as const, icon: PackageCheck },
        { label: 'Shelter Requests (DEMO)', value: formatNumber(demoRequests.length), detail: `${formatNumber(Math.max(0, requested - staged))} sample units remaining`, tone: 'amber' as const, icon: Building2 },
        { label: 'Units Staged (DEMO)', value: formatNumber(staged), detail: `Of ${formatNumber(requested)} sample units requested`, tone: 'teal' as const, icon: ClipboardList },
        { label: 'Staged Allocations (DEMO)', value: formatNumber(demoAllocations.filter((row) => row.status === 'approved').length), detail: `${formatNumber(demoAllocations.length)} total sample records`, tone: 'teal' as const, icon: PackageCheck },
        { label: 'Simulated Complete (DEMO)', value: formatNumber(completed), detail: `${pending} pending · ${assigned} assigned (no real runs)`, tone: 'forest' as const, icon: Truck },
        { label: 'Demo Volunteers', value: formatNumber(demoVolunteers.length), detail: `${demoVolunteers.filter((row) => row.availability === 'available').length} available in sample`, tone: 'teal' as const, icon: Users },
      ],
      categorySlices: [...categories.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([label, value], idx) => ({
          label,
          value,
          color: SLICE_COLORS[idx % SLICE_COLORS.length],
        })),
      deliveryBars: demoDeliveries.length > 0
        ? [
            { label: 'Simulated Complete (DEMO)', value: completed, tone: 'forest' as const },
            { label: 'Assigned / Simulated Transit', value: assigned, tone: 'teal' as const },
            { label: 'Pending Dispatch', value: pending, tone: 'amber' as const },
          ]
        : [],
      volunteerBars: [...demoVolunteers]
        .sort((a, b) => b.completedDeliveries - a.completedDeliveries)
        .slice(0, 8)
        .map((vol, idx) => ({
          label: `${vol.name} (${vol.vehicleType})`,
          value: vol.completedDeliveries,
          secondaryLabel: `${vol.zone} · simulated`,
          tone: (idx % 3 === 0 ? 'forest' : idx % 3 === 1 ? 'teal' : 'amber') as 'forest' | 'teal' | 'amber',
        })),
    }
  }, [
    isDemoDataMode,
    demoDataLoaded,
    isAdmin,
    demoDonations,
    demoRequests,
    demoAllocations,
    demoDeliveries,
    demoVolunteers,
  ])

  const refresh = useCallback(async () => {
    const sequence = ++requestSequence.current
    setMetrics([])
    setCategorySlices([])
    setDeliveryBars([])
    setVolunteerBars([])
    setInventoryLoaded(false)
    setDeliveriesLoaded(false)
    setVolunteersLoaded(false)
    setErrors([])
    setUnavailableSources([])
    if (!isAdmin || isDemoDataMode) {
      setLoading(false)
      return
    }

    setLoading(true)
    const sources = await Promise.all([
      listAllOperationalDonations({ onlyAvailable: false })
        .then((value) => ({ key: 'Donation inventory', value, error: null as string | null }))
        .catch((reason: unknown) => ({
          key: 'Donation inventory',
          value: null,
          error: toUserFacingError(reason, 'Inventory request failed.'),
        })),
      listAuthorizedShelterRequests()
        .then((value) => ({ key: 'Shelter requests', value, error: null as string | null }))
        .catch((reason: unknown) => ({
          key: 'Shelter requests',
          value: null,
          error: toUserFacingError(reason, 'Shelter request list failed.'),
        })),
      listAuthorizedAllocations()
        .then((value) => ({ key: 'Allocations', value, error: null as string | null }))
        .catch((reason: unknown) => ({
          key: 'Allocations',
          value: null,
          error: toUserFacingError(reason, 'Allocation list failed.'),
        })),
      listAuthorizedDeliveries()
        .then((value) => ({ key: 'Deliveries', value, error: null as string | null }))
        .catch((reason: unknown) => ({
          key: 'Deliveries',
          value: null,
          error: toUserFacingError(reason, 'Delivery list failed.'),
        })),
      listAuthorizedVolunteers()
        .then((value) => ({ key: 'Volunteers', value, error: null as string | null }))
        .catch((reason: unknown) => ({
          key: 'Volunteers',
          value: null,
          error: toUserFacingError(reason, 'Volunteer list failed.'),
        })),
    ])

    if (sequence !== requestSequence.current) return
    const byKey = new Map(sources.map((source) => [source.key, source]))
    const nextMetrics: AnalyticsMetric[] = []

    const inventory = byKey.get('Donation inventory')?.value as Awaited<ReturnType<typeof listAllOperationalDonations>> | null
    if (inventory) {
      setInventoryLoaded(true)
      const activeInventory = inventory.filter((row) => row.status !== 'cancelled')
      const cancelledCount = inventory.length - activeInventory.length
      const totalUnits = activeInventory.reduce((sum, row) => sum + row.quantityTotal, 0)
      const availableUnits = activeInventory.reduce((sum, row) => sum + row.quantityAvailable, 0)
      nextMetrics.push(
        { label: 'Donation Batches', value: formatNumber(activeInventory.length), detail: cancelledCount > 0 ? `Active batches (${cancelledCount} cancelled excluded)` : 'Active AWS donation records', tone: 'forest', icon: HeartHandshake },
        { label: 'Units Donated', value: formatNumber(totalUnits), detail: 'Excludes cancelled batches', tone: 'forest', icon: PackageCheck },
        { label: 'Units Available', value: formatNumber(availableUnits), detail: 'Unallocated stock on hand', tone: 'teal', icon: PackageCheck },
      )
      const categories = new Map<string, number>()
      for (const row of activeInventory) {
        categories.set(row.category, (categories.get(row.category) ?? 0) + row.quantityTotal)
      }
      setCategorySlices(
        [...categories.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([label, value], idx) => ({
            label,
            value,
            color: SLICE_COLORS[idx % SLICE_COLORS.length],
          })),
      )
    }

    const requests = byKey.get('Shelter requests')?.value as Awaited<ReturnType<typeof listAuthorizedShelterRequests>> | null
    if (requests) {
      const requested = requests.reduce((sum, row) => sum + row.quantityRequested, 0)
      const fulfilled = requests.reduce((sum, row) => sum + row.quantityFulfilled, 0)
      nextMetrics.push(
        { label: 'Shelter Requests', value: formatNumber(requests.length), detail: `${formatNumber(Math.max(0, requested - fulfilled))} units unfulfilled`, tone: 'amber', icon: Building2 },
        { label: 'Units Fulfilled', value: formatNumber(fulfilled), detail: `Of ${formatNumber(requested)} units requested`, tone: 'teal', icon: ClipboardList },
      )
    }

    const allocations = byKey.get('Allocations')?.value as Awaited<ReturnType<typeof listAuthorizedAllocations>> | null
    if (allocations) {
      nextMetrics.push({
        label: 'Approved Allocations',
        value: formatNumber(allocations.filter((row) => row.status === 'approved').length),
        detail: `${formatNumber(allocations.length)} total allocation records`,
        tone: 'teal',
        icon: PackageCheck,
      })
    }

    const deliveries = byKey.get('Deliveries')?.value as Awaited<ReturnType<typeof listAuthorizedDeliveries>> | null
    if (deliveries) {
      setDeliveriesLoaded(true)
      const pending = deliveries.filter((row) => row.status === 'pending').length
      const assigned = deliveries.filter((row) => row.status === 'assigned').length
      const completed = deliveries.filter((row) => row.status === 'completed').length
      nextMetrics.push({
        label: 'Completed Deliveries',
        value: formatNumber(completed),
        detail: `${pending} pending · ${assigned} assigned`,
        tone: 'forest',
        icon: Truck,
      })
      if (deliveries.length > 0) {
        setDeliveryBars([
          { label: 'Completed Deliveries', value: completed, tone: 'forest' },
          { label: 'Assigned / In Transit', value: assigned, tone: 'teal' },
          { label: 'Pending Dispatch', value: pending, tone: 'amber' },
        ])
      }
    }

    const volunteers = byKey.get('Volunteers')?.value as Awaited<ReturnType<typeof listAuthorizedVolunteers>> | null
    if (volunteers) {
      setVolunteersLoaded(true)
      nextMetrics.push({
        label: 'Volunteer Profiles',
        value: formatNumber(volunteers.length),
        detail: `${volunteers.filter((row) => row.availability === 'available').length} currently available`,
        tone: 'teal',
        icon: Users,
      })
      if (volunteers.length > 0) {
        setVolunteerBars(
          [...volunteers]
            .sort((a, b) => b.completedDeliveries - a.completedDeliveries)
            .slice(0, 8)
            .map((vol, idx) => ({
              label: `${vol.name} (${vol.vehicleType})`,
              value: vol.completedDeliveries,
              secondaryLabel: vol.zone,
              tone: idx % 3 === 0 ? 'forest' : idx % 3 === 1 ? 'teal' : 'amber',
            })),
        )
      }
    }

    setMetrics(nextMetrics)
    const failed = sources.filter((source) => source.error)
    setUnavailableSources(failed.map((source) => source.key))
    setErrors(failed.map((source) => `${source.key}: ${source.error}`))
    setLoading(false)
  }, [isAdmin, isDemoDataMode])

  useEffect(() => {
    // Starts authorized read-only queries in Live AWS Mode only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    return () => { requestSequence.current += 1 }
  }, [refresh, user?.id, isDemoDataMode, dataSourceVersion])

  if (!isAdmin) return null

  const effectiveLoading = isDemoDataMode ? !demoDataLoaded : loading
  const activeMetrics = isDemoDataMode ? (demoComputed?.metrics ?? []) : metrics
  const activeSlices = isDemoDataMode ? (demoComputed?.categorySlices ?? []) : categorySlices
  const activeDeliveryBars = isDemoDataMode ? (demoComputed?.deliveryBars ?? []) : deliveryBars
  const activeVolunteerBars = isDemoDataMode ? (demoComputed?.volunteerBars ?? []) : volunteerBars
  const activeInventoryLoaded = isDemoDataMode ? demoDataLoaded : inventoryLoaded
  const activeDeliveriesLoaded = isDemoDataMode ? demoDataLoaded : deliveriesLoaded
  const activeVolunteersLoaded = isDemoDataMode ? demoDataLoaded : volunteersLoaded
  const activeErrors = isDemoDataMode ? [] : errors

  return (
    <div className="space-y-6" aria-label={isDemoDataMode ? 'DEMO sample analytics' : 'Live AWS analytics'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          {isDemoDataMode
            ? 'Computed dynamically from isolated DEMO sample records. No real-world deliveries are claimed.'
            : 'Computed live from persisted AWS records. Failed sources are shown as unavailable and never reported as zero.'}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => (isDemoDataMode ? resetDemoState() : void refresh())}
          disabled={effectiveLoading}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${effectiveLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isDemoDataMode ? 'Reset Demo Data' : 'Refresh Metrics'}
        </Button>
      </div>

      {activeErrors.length > 0 ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-semibold">Some AWS analytics sources could not be loaded</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-rose-800">
            {activeErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
          {unavailableSources.length > 0 ? (
            <p className="mt-2 text-xs text-rose-800">
              Unavailable sources omitted: {unavailableSources.join(', ')}.
            </p>
          ) : null}
        </div>
      ) : null}

      {effectiveLoading ? (
        <LoadingSkeleton variant="cards" rows={3} />
      ) : activeMetrics.length > 0 ? (
        <section aria-label="Operational summary metrics" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {activeMetrics.map((metric) => {
            const Icon = metric.icon
            return (
              <StatCard
                key={metric.label}
                label={metric.label}
                value={metric.value}
                hint={metric.detail}
                icon={<Icon className="h-5 w-5" />}
                tone={metric.tone}
              />
            )
          })}
        </section>
      ) : activeErrors.length === 0 ? (
        <EmptyState
          title="No AWS operational records yet"
          description="Totals will populate automatically once collection centres, donations, requests, and deliveries exist."
        />
      ) : null}

      {!effectiveLoading ? (
        <section className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-6">
            <CardHeader
              title={isDemoDataMode ? 'Donations by Winter Category (DEMO)' : 'Donations by Winter Category'}
              subtitle={
                isDemoDataMode
                  ? 'Distribution of sample DEMO donation batch totals'
                  : 'Distribution of persisted donation batch totals'
              }
            />
            <div className="p-5">
              {!activeInventoryLoaded ? (
                <p className="text-sm text-rose-800">
                  Donation inventory metrics are currently unavailable.
                </p>
              ) : activeSlices.length > 0 ? (
                <DonutChart
                  slices={activeSlices}
                  centerLabel={isDemoDataMode ? 'DEMO Units' : 'Total Units'}
                  ariaLabel={
                    isDemoDataMode
                      ? 'Sample donated winter units by category'
                      : 'Persisted donated winter units by category'
                  }
                />
              ) : (
                <EmptyState
                  icon={<HeartHandshake className="h-5 w-5" />}
                  title="No donation records yet"
                  description="Category distribution appears once donations are registered."
                />
              )}
            </div>
          </Card>

          <Card className="lg:col-span-6">
            <CardHeader
              title={isDemoDataMode ? 'Delivery Queue Mix (DEMO)' : 'Delivery Queue Mix'}
              subtitle={
                isDemoDataMode
                  ? 'Simulated sample delivery status breakdown (zero pre-seeded completions)'
                  : 'Current status breakdown of persisted AWS deliveries'
              }
            />
            <div className="p-5">
              {!activeDeliveriesLoaded ? (
                <p className="text-sm text-rose-800">
                  Delivery status metrics are currently unavailable.
                </p>
              ) : activeDeliveryBars.length > 0 ? (
                <CategoryBarChart items={activeDeliveryBars} unitSuffix="deliveries" />
              ) : (
                <EmptyState
                  icon={<Truck className="h-5 w-5" />}
                  title="No delivery records yet"
                  description="Queue breakdown appears once allocations are staged into deliveries."
                />
              )}
            </div>
          </Card>
        </section>
      ) : null}

      {!effectiveLoading ? (
        <Card>
          <CardHeader
            title={isDemoDataMode ? 'Volunteer Simulation Runs (DEMO)' : 'Volunteer Contributions'}
            subtitle={
              isDemoDataMode
                ? 'Starts at 0 simulated completed deliveries — no real-world runs claimed'
                : 'Completed AWS delivery runs per volunteer profile'
            }
            action={<Users className="h-4 w-4 text-ink-subtle" aria-hidden="true" />}
          />
          <div className="p-5">
            {!activeVolunteersLoaded ? (
              <p className="text-sm text-rose-800">
                Volunteer contribution metrics are currently unavailable.
              </p>
            ) : activeVolunteerBars.length > 0 ? (
              <CategoryBarChart items={activeVolunteerBars} unitSuffix="runs" />
            ) : (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="No volunteer profiles yet"
                description="Completed delivery totals appear once approved volunteers have profiles."
              />
            )}
          </div>
        </Card>
      ) : null}

      <div className="flex items-start gap-2.5 rounded-2xl border border-border-warm bg-canvas p-4 text-xs leading-relaxed text-ink-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
        <p>
          {isDemoDataMode
            ? 'DEMO Mode displays dynamically computed sample totals strictly from in-memory records. No fake historical trends, beneficiary estimates, or real-world completed deliveries are claimed.'
            : 'These metrics reflect current stored AWS operational state only. Historical date-range trend charts, average turnaround metrics, estimated beneficiary counts, and CSV/PDF reporting exports are not currently implemented in the backend API.'}
        </p>
      </div>
    </div>
  )
}
