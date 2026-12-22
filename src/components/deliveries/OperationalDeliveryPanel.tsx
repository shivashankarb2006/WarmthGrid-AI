import { CheckCircle2, Clock, FileText, Info, RefreshCw, Truck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../app/useAuth'
import { useWarmthGrid } from '../../app/useWarmthGrid'
import {
  adminListUsers,
  assignOperationalDelivery,
  client,
  completeOperationalDelivery,
  getMyAssignedDeliveryManifest,
  listAuthorizedDeliveries,
  listAuthorizedShelters,
  listAuthorizedVolunteers,
  listOperationalCentres,
  setOperationalVolunteerAvailability,
  unassignOperationalDelivery,
} from '../../lib/api'
import { throwApiErrors, toUserFacingError } from '../../lib/apiErrors'
import type { DeliveryStatus, Volunteer } from '../../types/domain'
import { scopeDemoStateForActor } from '../../utils/demoOperations'
import { deliveryStatusLabelMap } from '../../utils/formatters'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card, CardHeader } from '../ui/Card'
import { EmptyState } from '../ui/EmptyState'
import { LoadingSkeleton } from '../ui/LoadingSkeleton'
import { Modal } from '../ui/Modal'
import { StatCard } from '../ui/StatCard'

type DeliveryRows = Awaited<ReturnType<typeof listAuthorizedDeliveries>>
type VolunteerRows = Awaited<ReturnType<typeof listAuthorizedVolunteers>>
type DeliveryManifest = Awaited<ReturnType<typeof getMyAssignedDeliveryManifest>>
type VehicleType = NonNullable<
  Parameters<typeof setOperationalVolunteerAvailability>[0]['vehicleType']
>

const VEHICLE_BOUNDS: Record<VehicleType, { min: number; max: number; label: string }> = {
  ECargoBike: { min: 1, max: 40, label: 'E-cargo bike' },
  Hatchback: { min: 1, max: 60, label: 'Hatchback' },
  SUV: { min: 1, max: 100, label: 'SUV' },
  CargoVan: { min: 1, max: 250, label: 'Cargo van' },
}

function toVehicleEnum(raw: string): VehicleType {
  if (raw === 'Cargo Van' || raw === 'CargoVan') return 'CargoVan'
  if (raw === 'E-Cargo Bike' || raw === 'ECargoBike') return 'ECargoBike'
  if (raw === 'SUV') return 'SUV'
  return 'Hatchback'
}

function toDemoVehicleLabel(raw: VehicleType): Volunteer['vehicleType'] {
  if (raw === 'CargoVan') return 'Cargo Van'
  if (raw === 'ECargoBike') return 'E-Cargo Bike'
  if (raw === 'SUV') return 'SUV'
  return 'Hatchback'
}

const DELIVERY_BADGE: Record<DeliveryStatus, 'amber' | 'teal' | 'forest'> = {
  pending: 'amber',
  assigned: 'teal',
  completed: 'forest',
}

const STEPS: { key: DeliveryStatus; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'completed', label: 'Completed' },
]

export function OperationalDeliveryPanel() {
  const { user } = useAuth()
  const {
    isDemoDataMode,
    isDevAuthBypassDemo,
    dataSourceVersion,
    demoDataLoaded,
    centres: demoCentres,
    donations: demoDonations,
    shelters: demoShelters,
    requests: demoRequests,
    volunteers: demoVolunteers,
    deliveries: demoDeliveries,
    allocations: demoAllocations,
    activities: demoActivities,
    assignVolunteerToDelivery: assignDemoVolunteer,
    unassignDemoDelivery,
    updateDemoVolunteer,
    completeDelivery: completeDemoDelivery,
    resetDemoState,
  } = useWarmthGrid()
  const groups = useMemo(() => user?.groups ?? [], [user])
  const isAdmin = groups.includes('Admins') || (isDevAuthBypassDemo && !user)
  const isVolunteer = groups.includes('Volunteers')
  const isCoordinator = groups.includes('ShelterCoordinators')
  const canReadVolunteerProfiles = isAdmin || isVolunteer
  const canReadShelters = isAdmin || isCoordinator
  const roleKey = groups.slice().sort().join(',')
  const requestSequence = useRef(0)
  const [deliveries, setDeliveries] = useState<DeliveryRows>([])
  const [volunteers, setVolunteers] = useState<VolunteerRows>([])
  const [centreNames, setCentreNames] = useState(new Map<string, string>())
  const [shelterNames, setShelterNames] = useState(new Map<string, string>())
  const [selectedVolunteer, setSelectedVolunteer] = useState<Record<string, string>>({})
  const [vehicleDrafts, setVehicleDrafts] = useState<Record<string, VehicleType>>({})
  const [capacityDrafts, setCapacityDrafts] = useState<Record<string, string>>({})
  const [statusFilter, setStatusFilter] = useState<'all' | DeliveryStatus>('all')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [manifestOpen, setManifestOpen] = useState(false)
  const [manifestLoading, setManifestLoading] = useState(false)
  const [manifestError, setManifestError] = useState<string | null>(null)
  const [manifest, setManifest] = useState<DeliveryManifest | null>(null)
  const [addVolunteerOpen, setAddVolunteerOpen] = useState(false)
  const [volunteerUsers, setVolunteerUsers] = useState<Array<{ id: string; displayName: string; email: string }>>([])
  const [volunteerUsersLoading, setVolunteerUsersLoading] = useState(false)
  const [newVolUserId, setNewVolUserId] = useState('')
  const [newVolName, setNewVolName] = useState('')
  const [newVolZone, setNewVolZone] = useState('')
  const [newVolVehicle, setNewVolVehicle] = useState<VehicleType>('Hatchback')
  const [newVolCapacity, setNewVolCapacity] = useState('40')
  const [newVolPhone, setNewVolPhone] = useState('')
  const [addVolunteerError, setAddVolunteerError] = useState<string | null>(null)
  const [addVolunteerSaving, setAddVolunteerSaving] = useState(false)

  const openAddVolunteerModal = async () => {
    if (!isAdmin || isDemoDataMode) return
    setAddVolunteerOpen(true)
    setAddVolunteerError(null)
    setVolunteerUsersLoading(true)
    try {
      const users = await adminListUsers('volunteer')
      setVolunteerUsers(
        users
          .filter((item) => item.isActive)
          .map((item) => ({ id: item.id, displayName: item.displayName, email: item.email })),
      )
    } catch (err) {
      setVolunteerUsers([])
      setAddVolunteerError(toUserFacingError(err, 'Unable to load volunteer user accounts.'))
    } finally {
      setVolunteerUsersLoading(false)
    }
  }

  const handleCreateVolunteer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isAdmin || isDemoDataMode || addVolunteerSaving) return
    setAddVolunteerError(null)
    const bounds = VEHICLE_BOUNDS[newVolVehicle]
    const cap = Number(newVolCapacity)
    if (!newVolName.trim() || !newVolZone.trim() || !newVolPhone.trim()) {
      setAddVolunteerError('Name, zone, and masked phone label are required.')
      return
    }
    if (!Number.isInteger(cap) || cap < bounds.min || cap > bounds.max) {
      setAddVolunteerError(`Capacity for ${bounds.label} must be between ${bounds.min} and ${bounds.max}.`)
      return
    }
    setAddVolunteerSaving(true)
    try {
      const { data, errors } = await client.models.Volunteer.create({
        ...(newVolUserId ? { userId: newVolUserId } : {}),
        name: newVolName.trim(),
        zone: newVolZone.trim(),
        vehicleType: newVolVehicle,
        maxUnitsCapacity: cap,
        availability: 'available',
        completedDeliveries: 0,
        phoneMasked: newVolPhone.trim(),
      })
      throwApiErrors(errors)
      if (!data) throw new Error('AWS did not return the created volunteer profile.')
      setNotice(`Created volunteer profile for "${data.name}".`)
      setAddVolunteerOpen(false)
      setNewVolUserId('')
      setNewVolName('')
      setNewVolZone('')
      setNewVolVehicle('Hatchback')
      setNewVolCapacity('40')
      setNewVolPhone('')
      await refresh()
    } catch (err) {
      setAddVolunteerError(toUserFacingError(err, 'Could not create volunteer profile.'))
    } finally {
      setAddVolunteerSaving(false)
    }
  }

  const refresh = useCallback(async () => {
    const sequence = ++requestSequence.current
    if (isDemoDataMode) {
      setLoading(false)
      setLoadError(null)
      setDeliveries([])
      setVolunteers([])
      setCentreNames(new Map())
      setShelterNames(new Map())
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const [deliveryOutcome, volunteerOutcome, centresOutcome, sheltersOutcome] =
        await Promise.allSettled([
          listAuthorizedDeliveries(),
          canReadVolunteerProfiles ? listAuthorizedVolunteers() : Promise.resolve([]),
          listOperationalCentres(),
          canReadShelters ? listAuthorizedShelters() : Promise.resolve([]),
        ])
      if (sequence !== requestSequence.current) return
      if (deliveryOutcome.status === 'rejected') {
        setDeliveries([])
        setVolunteers([])
        setLoadError(
          toUserFacingError(
            deliveryOutcome.reason,
            'Unable to load authorized AWS delivery data.',
          ),
        )
        return
      }
      setDeliveries(deliveryOutcome.value)
      if (volunteerOutcome.status === 'fulfilled') {
        setVolunteers(volunteerOutcome.value)
      } else {
        setVolunteers([])
        setActionError(
          toUserFacingError(
            volunteerOutcome.reason,
            'Volunteer profiles could not be loaded.',
          ),
        )
      }
      setCentreNames(
        centresOutcome.status === 'fulfilled'
          ? new Map(centresOutcome.value.map((item) => [item.id, item.name]))
          : new Map(),
      )
      setShelterNames(
        sheltersOutcome.status === 'fulfilled'
          ? new Map(sheltersOutcome.value.map((item) => [item.id, item.name]))
          : new Map(),
      )
    } finally {
      if (sequence === requestSequence.current) setLoading(false)
    }
  }, [isDemoDataMode, canReadVolunteerProfiles, canReadShelters])

  useEffect(() => {
    void refresh()
    return () => { requestSequence.current += 1 }
  }, [refresh, roleKey, user?.id, isDemoDataMode, dataSourceVersion])

  const demoScoped = useMemo(() => {
    if (!isDemoDataMode || !demoDataLoaded) {
      return null
    }
    const scoped = scopeDemoStateForActor(
      {
        centres: demoCentres,
        donations: demoDonations,
        shelters: demoShelters,
        requests: demoRequests,
        volunteers: demoVolunteers,
        deliveries: demoDeliveries,
        allocations: demoAllocations,
        activities: demoActivities,
      },
      { groups, isDevBypassPreview: isDevAuthBypassDemo && !user },
    )
    const cNames = new Map(demoCentres.map((item) => [item.id, item.name]))
    const sNames = new Map(demoShelters.map((item) => [item.id, item.name]))
    return {
      deliveries: scoped.deliveries.map((item) => ({
        id: item.id,
        trackingCode: item.trackingCode,
        centreId: item.centreId,
        shelterId: item.shelterId,
        requestId: item.requestId ?? null,
        allocationId: item.allocationId ?? null,
        category: item.category,
        quantity: item.quantity,
        volunteerId: item.volunteerId ?? null,
        status: item.status,
        distanceKm: item.distanceKm,
        scheduledWindow: item.scheduledWindow,
        updatedAtLabel: item.updatedAt,
        notes: item.notes ?? null,
      })) as DeliveryRows,
      volunteers: scoped.volunteers.map((item) => ({
        id: item.id,
        name: item.name,
        zone: item.zone,
        vehicleType: toVehicleEnum(item.vehicleType),
        maxUnitsCapacity: item.maxUnitsCapacity,
        availability: item.availability,
        completedDeliveries: item.completedDeliveries,
        phoneMasked: item.phoneMasked,
        activeDeliveryId: item.activeDeliveryId ?? null,
      })) as VolunteerRows,
      centreNames: cNames,
      shelterNames: sNames,
    }
  }, [
    isDemoDataMode,
    demoDataLoaded,
    demoCentres,
    demoDonations,
    demoShelters,
    demoRequests,
    demoVolunteers,
    demoDeliveries,
    demoAllocations,
    demoActivities,
    groups,
    isDevAuthBypassDemo,
    user,
  ])

  const activeDeliveries = useMemo(
    () => (isDemoDataMode ? (demoScoped?.deliveries ?? []) : deliveries),
    [isDemoDataMode, demoScoped, deliveries],
  )
  const activeVolunteers = useMemo(
    () => (isDemoDataMode ? (demoScoped?.volunteers ?? []) : volunteers),
    [isDemoDataMode, demoScoped, volunteers],
  )
  const activeCentreNames = isDemoDataMode ? (demoScoped?.centreNames ?? new Map<string, string>()) : centreNames
  const activeShelterNames = isDemoDataMode ? (demoScoped?.shelterNames ?? new Map<string, string>()) : shelterNames
  const effectiveLoading = isDemoDataMode ? !demoDataLoaded : loading
  const effectiveLoadError = isDemoDataMode ? null : loadError

  const runAction = async (
    id: string,
    action: () => Promise<{ message: string }>,
    options?: { refreshCentres?: boolean },
  ) => {
    setBusyId(id)
    setActionError(null)
    setNotice(null)
    try {
      const result = await action()
      setNotice(result.message)
      if (options?.refreshCentres) {
        window.dispatchEvent(new Event('warmthgrid:refresh-centres'))
      }
      await refresh()
    } catch (err) {
      setActionError(toUserFacingError(err, 'The AWS operation failed.'))
    } finally {
      setBusyId(null)
    }
  }

  const openManifest = async (deliveryId: string) => {
    setManifestOpen(true)
    setManifestLoading(true)
    setManifestError(null)
    setManifest(null)
    try {
      if (isDemoDataMode) {
        const delivery = demoDeliveries.find((d) => d.id === deliveryId)
        const pickup = delivery ? demoCentres.find((c) => c.id === delivery.centreId) : undefined
        const dest = delivery ? demoShelters.find((s) => s.id === delivery.shelterId) : undefined
        if (!delivery || !pickup || !dest) {
          setManifestError('DEMO delivery manifest could not be found in local state.')
          return
        }
        setManifest({
          deliveryId: delivery.id,
          trackingCode: delivery.trackingCode,
          status: delivery.status,
          category: delivery.category,
          quantity: delivery.quantity,
          distanceKm: delivery.distanceKm,
          scheduledWindow: delivery.scheduledWindow,
          updatedAtLabel: delivery.updatedAt,
          pickupCentreName: pickup.name,
          pickupCentreAddress: pickup.address,
          pickupCentreDistrict: pickup.district,
          destinationShelterName: dest.name,
          destinationAddress: dest.address,
          destinationDistrict: dest.district,
          notes: delivery.notes ?? 'DEMO manifest — no real-world delivery has occurred.',
        } as DeliveryManifest)
        return
      }
      const data = await getMyAssignedDeliveryManifest(deliveryId)
      setManifest(data)
    } catch (err) {
      setManifestError(
        toUserFacingError(err, 'Unable to load the assigned delivery manifest.'),
      )
    } finally {
      setManifestLoading(false)
    }
  }

  const volunteerById = useMemo(
    () => new Map(activeVolunteers.map((volunteer) => [volunteer.id, volunteer])),
    [activeVolunteers],
  )

  const counts = useMemo(
    () => ({
      all: activeDeliveries.length,
      pending: activeDeliveries.filter((d) => d.status === 'pending').length,
      assigned: activeDeliveries.filter((d) => d.status === 'assigned').length,
      completed: activeDeliveries.filter((d) => d.status === 'completed').length,
    }),
    [activeDeliveries],
  )

  const filteredDeliveries = useMemo(
    () => activeDeliveries.filter((d) => statusFilter === 'all' || d.status === statusFilter),
    [activeDeliveries, statusFilter],
  )

  return (
    <div
      className="space-y-6"
      aria-label={isDemoDataMode ? 'DEMO delivery and volunteer operations' : 'AWS delivery and volunteer operations'}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          {isDemoDataMode
            ? 'Showing isolated DEMO sample runs scoped to your role. No real-world deliveries occurred and nothing is sent to AWS.'
            : 'Only records authorized for your Cognito role are shown. All state transitions execute through AWS Lambda transactions.'}
        </p>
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

      {effectiveLoadError ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-semibold">Unable to load delivery or volunteer records</p>
          <p className="mt-1 text-xs">{effectiveLoadError}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      ) : null}

      {effectiveLoading ? (
        <LoadingSkeleton variant="cards" rows={3} />
      ) : !effectiveLoadError ? (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Pending Dispatch"
              value={counts.pending}
              hint={isDemoDataMode ? 'Staged sample load (DEMO)' : 'Staged at centres, awaiting courier'}
              icon={<Clock className="h-5 w-5" />}
              tone="amber"
            />
            <StatCard
              label="Assigned"
              value={counts.assigned}
              hint={isDemoDataMode ? 'Simulated volunteer assignment' : 'Active volunteer delivery'}
              icon={<Truck className="h-5 w-5" />}
              tone="teal"
            />
            <StatCard
              label={isDemoDataMode ? 'Simulated Complete' : 'Completed'}
              value={counts.completed}
              hint={isDemoDataMode ? 'Local simulation only (0 seeded)' : 'Confirmed delivered in AWS'}
              icon={<CheckCircle2 className="h-5 w-5" />}
              tone="forest"
            />
            <Card className="flex flex-col justify-center bg-canvas p-5">
              <div className="flex items-start gap-2.5 text-xs text-ink-muted">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
                <p>
                  {isDemoDataMode
                    ? 'DEMO mode contains zero real-world completed deliveries. Completing a run updates local memory only.'
                    : 'Live GPS telemetry, SMS/push alerts, and QR sign-off are not yet implemented.'}
                </p>
              </div>
            </Card>
          </section>

          <Card>
            <CardHeader
              title={isDemoDataMode ? 'Sample Deliveries (DEMO)' : 'Authorized Deliveries'}
              subtitle={
                isDemoDataMode
                  ? 'Simulated dispatch progression (Pending → Assigned → Simulated Complete)'
                  : 'Track delivery progression from Pending through Completed'
              }
              action={
                <div role="group" aria-label="Filter deliveries by status" className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { value: 'all', label: `All (${counts.all})` },
                      { value: 'pending', label: `Pending (${counts.pending})` },
                      { value: 'assigned', label: `Assigned (${counts.assigned})` },
                      { value: 'completed', label: isDemoDataMode ? `Simulated (${counts.completed})` : `Completed (${counts.completed})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => setStatusFilter(tab.value)}
                      aria-pressed={statusFilter === tab.value}
                      className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                        statusFilter === tab.value
                          ? 'bg-forest-700 text-white'
                          : 'bg-surface-muted text-ink-muted hover:text-ink'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              }
            />
            <div className="p-5">
              {activeDeliveries.length === 0 ? (
                <EmptyState
                  icon={<Truck className="h-6 w-6" />}
                  title="No delivery records yet"
                  description="Deliveries appear here once an administrator stages an allocation."
                />
              ) : filteredDeliveries.length === 0 ? (
                <EmptyState
                  icon={<Truck className="h-6 w-6" />}
                  title="No deliveries match this status"
                  description="Switch the status filter to inspect other deliveries."
                  actionLabel="Show All"
                  onAction={() => setStatusFilter('all')}
                />
              ) : (
                <ul className="space-y-3">
                  {filteredDeliveries.map((delivery) => {
                    const volunteer = delivery.volunteerId ? volunteerById.get(delivery.volunteerId) : undefined
                    const chosenVol = selectedVolunteer[delivery.id]
                      ? volunteerById.get(selectedVolunteer[delivery.id])
                      : undefined
                    const exceedsCapacity = chosenVol ? delivery.quantity > chosenVol.maxUnitsCapacity : false
                    const currentStepIdx = STEPS.findIndex((s) => s.key === delivery.status)

                    return (
                      <li key={delivery.id} className="rounded-xl border border-border-warm bg-canvas p-4">
                        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
                              <span className="rounded-lg bg-surface-muted px-2 py-0.5 font-mono text-xs font-semibold text-ink">
                                {delivery.trackingCode}
                              </span>
                              <Badge tone={DELIVERY_BADGE[delivery.status]} dot>
                                {isDemoDataMode && delivery.status === 'completed'
                                  ? 'Simulated Complete'
                                  : deliveryStatusLabelMap[delivery.status]}
                              </Badge>
                              <Badge tone="neutral">
                                {delivery.quantity} {delivery.category}
                              </Badge>
                            </div>
                            <p className="text-xs text-ink-muted">
                              {activeCentreNames.get(delivery.centreId) ?? `Centre ${delivery.centreId}`} →{' '}
                              {activeShelterNames.get(delivery.shelterId) ?? `Shelter ${delivery.shelterId}`} ·{' '}
                              {delivery.scheduledWindow}
                            </p>
                            <p className="text-xs text-ink-subtle">
                              {volunteer
                                ? `Volunteer: ${volunteer.name}`
                                : delivery.volunteerId
                                  ? 'Assigned volunteer profile is restricted'
                                  : 'Unassigned'}
                            </p>
                          </div>

                          <div className="flex flex-col items-start gap-3 lg:items-end">
                            <div aria-label="Delivery stage progression" className="flex items-center gap-2">
                              {STEPS.map((step, idx) => (
                                <div key={step.key} className="flex items-center gap-2">
                                  <span
                                    className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-medium ${
                                      idx <= currentStepIdx
                                        ? 'bg-forest-700 text-white'
                                        : 'bg-surface-muted text-ink-subtle'
                                    }`}
                                  >
                                    {step.label}
                                  </span>
                                  {idx < STEPS.length - 1 ? (
                                    <span
                                      className={`h-0.5 w-4 ${idx < currentStepIdx ? 'bg-forest-600' : 'bg-border-warm'}`}
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                </div>
                              ))}
                            </div>

                            {isAdmin && delivery.status === 'pending' ? (
                              <div className="flex flex-col items-start gap-1.5 lg:items-end">
                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    aria-label={`Volunteer for ${delivery.trackingCode}`}
                                    className="h-9 rounded-lg border border-border-warm bg-white px-2 text-sm"
                                    value={selectedVolunteer[delivery.id] ?? ''}
                                    onChange={(event) =>
                                      setSelectedVolunteer((value) => ({
                                        ...value,
                                        [delivery.id]: event.target.value,
                                      }))
                                    }
                                  >
                                    <option value="">Select available volunteer</option>
                                    {activeVolunteers
                                      .filter((item) => item.availability === 'available')
                                      .map((item) => (
                                        <option key={item.id} value={item.id}>
                                          {item.name} · capacity {item.maxUnitsCapacity}
                                        </option>
                                      ))}
                                  </select>
                                  <Button
                                    size="sm"
                                    disabled={busyId !== null || !selectedVolunteer[delivery.id] || exceedsCapacity}
                                    onClick={() => {
                                      if (isDemoDataMode) {
                                        const ok = assignDemoVolunteer(delivery.id, selectedVolunteer[delivery.id])
                                        if (ok) {
                                          setActionError(null)
                                          setNotice(`DEMO only: assigned volunteer to ${delivery.trackingCode}.`)
                                        } else {
                                          setActionError('Unable to assign DEMO volunteer (check availability and vehicle capacity).')
                                        }
                                        return
                                      }
                                      void runAction(delivery.id, () =>
                                        assignOperationalDelivery(delivery.id, selectedVolunteer[delivery.id]),
                                      )
                                    }}
                                  >
                                    {busyId === delivery.id ? 'Assigning…' : 'Assign Volunteer'}
                                  </Button>
                                </div>
                                {exceedsCapacity ? (
                                  <p className="text-[11px] font-medium text-amber-800">
                                    Selected volunteer capacity ({chosenVol?.maxUnitsCapacity}) is below delivery load ({delivery.quantity}).
                                  </p>
                                ) : null}
                              </div>
                            ) : null}

                            {isAdmin && delivery.status === 'assigned' ? (
                              <div className="flex gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={busyId !== null}
                                  onClick={() => {
                                    if (isDemoDataMode) {
                                      const res = unassignDemoDelivery(delivery.id)
                                      if (res.ok) {
                                        setActionError(null)
                                        setNotice(res.message)
                                      } else {
                                        setActionError(res.message)
                                      }
                                      return
                                    }
                                    void runAction(delivery.id, () =>
                                      unassignOperationalDelivery(delivery.id, 'Admin unassigned from delivery workspace'),
                                    )
                                  }}
                                >
                                  Unassign
                                </Button>
                                <Button
                                  size="sm"
                                  disabled={busyId !== null}
                                  onClick={() => {
                                    if (isDemoDataMode) {
                                      const res = completeDemoDelivery(delivery.id)
                                      if (res.ok) {
                                        setActionError(null)
                                        setNotice(res.message)
                                      } else {
                                        setActionError(res.message)
                                      }
                                      return
                                    }
                                    void runAction(
                                      delivery.id,
                                      () => completeOperationalDelivery(delivery.id),
                                      { refreshCentres: true },
                                    )
                                  }}
                                >
                                  {isDemoDataMode ? 'Simulate Complete (DEMO)' : 'Confirm Completion'}
                                </Button>
                              </div>
                            ) : null}

                            {isVolunteer &&
                            !isAdmin &&
                            delivery.status === 'assigned' &&
                            Boolean(delivery.volunteerId && volunteerById.has(delivery.volunteerId)) ? (
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={busyId !== null}
                                  onClick={() => void openManifest(delivery.id)}
                                >
                                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                  View Manifest
                                </Button>
                                <Button
                                  size="sm"
                                  disabled={busyId !== null}
                                  onClick={() => {
                                    if (isDemoDataMode) {
                                      const res = completeDemoDelivery(delivery.id)
                                      if (res.ok) {
                                        setActionError(null)
                                        setNotice(res.message)
                                      } else {
                                        setActionError(res.message)
                                      }
                                      return
                                    }
                                    void runAction(
                                      delivery.id,
                                      () => completeOperationalDelivery(delivery.id),
                                      { refreshCentres: true },
                                    )
                                  }}
                                >
                                  {isDemoDataMode ? 'Simulate Complete (DEMO)' : 'Confirm Delivery Complete'}
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </Card>

          {isVolunteer && !isAdmin ? (
            <Card>
              <CardHeader
                title={isDemoDataMode ? 'My Volunteer Profile (DEMO)' : 'My Volunteer Profile'}
                subtitle="Manage your availability for upcoming assigned deliveries"
              />
              <div className="p-5">
                {activeVolunteers.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No volunteer profile is linked to your account yet. Contact an administrator to configure your vehicle capacity and profile.
                  </p>
                ) : (
                  activeVolunteers.map((volunteer) => (
                    <div key={volunteer.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
                      <span>
                        {volunteer.name} · {volunteer.vehicleType} · max {volunteer.maxUnitsCapacity} units · {volunteer.availability}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId !== null || volunteer.availability === 'on_delivery'}
                        onClick={() => {
                          if (isDemoDataMode) {
                            const res = updateDemoVolunteer({
                              volunteerId: volunteer.id,
                              availability: volunteer.availability === 'off_duty' ? 'available' : 'off_duty',
                            })
                            if (res.ok) {
                              setActionError(null)
                              setNotice(res.message)
                            } else {
                              setActionError(res.message)
                            }
                            return
                          }
                          void runAction(volunteer.id, () =>
                            setOperationalVolunteerAvailability({
                              volunteerId: volunteer.id,
                              availability: volunteer.availability === 'off_duty' ? 'available' : 'off_duty',
                            }),
                          )
                        }}
                      >
                        Set {volunteer.availability === 'off_duty' ? 'available' : 'off duty'}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </Card>
          ) : null}

          {isAdmin ? (
            <Card>
              <CardHeader
                title={isDemoDataMode ? 'Volunteer Directory (DEMO)' : 'Volunteer Directory'}
                subtitle={
                  isDemoDataMode
                    ? 'Local DEMO volunteer profiles — updates stay strictly in memory'
                    : 'Vehicle capacity and availability updates run through the dispatch Lambda'
                }
                action={
                  !isDemoDataMode ? (
                    <Button size="sm" variant="outline" onClick={() => void openAddVolunteerModal()}>
                      Add Volunteer Profile
                    </Button>
                  ) : (
                    <Badge tone="amber">DEMO</Badge>
                  )
                }
              />
              <div className="p-5">
                {activeVolunteers.length === 0 ? (
                  <EmptyState
                    title="No volunteer profiles yet"
                    description="Approved volunteers will appear here once their volunteer profiles are created."
                  />
                ) : (
                  <ul className="divide-y divide-border-warm">
                    {activeVolunteers.map((volunteer) => {
                      const draftVehicle = (vehicleDrafts[volunteer.id] ?? volunteer.vehicleType) as VehicleType
                      const bounds = VEHICLE_BOUNDS[draftVehicle]
                      const capRaw = capacityDrafts[volunteer.id] ?? String(volunteer.maxUnitsCapacity)
                      const capNum = Number(capRaw)
                      const capValid = /^\d+$/.test(capRaw) && capNum >= bounds.min && capNum <= bounds.max
                      return (
                      <li key={volunteer.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-medium text-ink">{volunteer.name}</p>
                            {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
                          </div>
                          <p className="text-xs text-ink-muted">
                            {volunteer.zone} · {volunteer.vehicleType} · {volunteer.maxUnitsCapacity} units · {volunteer.availability}
                          </p>
                          <p className="text-[11px] text-ink-subtle">
                            Allowed capacity for {bounds.label}: {bounds.min}–{bounds.max} units
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Vehicle type for ${volunteer.name}`}
                            className="h-9 rounded-lg border border-border-warm bg-white px-2 text-sm"
                            value={draftVehicle}
                            disabled={busyId !== null || volunteer.availability === 'on_delivery'}
                            onChange={(event) => {
                              const nextVeh = event.target.value as VehicleType
                              setVehicleDrafts((drafts) => ({ ...drafts, [volunteer.id]: nextVeh }))
                              const nextBounds = VEHICLE_BOUNDS[nextVeh]
                              if (capNum > nextBounds.max) {
                                setCapacityDrafts((drafts) => ({
                                  ...drafts,
                                  [volunteer.id]: String(nextBounds.max),
                                }))
                              }
                            }}
                          >
                            <option value="CargoVan">Cargo van (1–250)</option>
                            <option value="Hatchback">Hatchback (1–60)</option>
                            <option value="SUV">SUV (1–100)</option>
                            <option value="ECargoBike">E-cargo bike (1–40)</option>
                          </select>
                          <label className="sr-only" htmlFor={`capacity-${volunteer.id}`}>
                            Maximum units for {volunteer.name}
                          </label>
                          <input
                            id={`capacity-${volunteer.id}`}
                            className="h-9 w-24 rounded-lg border border-border-warm px-2 text-sm"
                            type="number"
                            min={bounds.min}
                            max={bounds.max}
                            step="1"
                            value={capRaw}
                            disabled={busyId !== null || volunteer.availability === 'on_delivery'}
                            onChange={(event) =>
                              setCapacityDrafts((drafts) => ({
                                ...drafts,
                                [volunteer.id]: event.target.value,
                              }))
                            }
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyId !== null || volunteer.availability === 'on_delivery' || !capValid}
                            onClick={() => {
                              if (isDemoDataMode) {
                                const res = updateDemoVolunteer({
                                  volunteerId: volunteer.id,
                                  availability: volunteer.availability as 'available' | 'off_duty',
                                  vehicleType: toDemoVehicleLabel(draftVehicle),
                                  maxUnitsCapacity: capNum,
                                })
                                if (res.ok) {
                                  setActionError(null)
                                  setNotice(res.message)
                                } else {
                                  setActionError(res.message)
                                }
                                return
                              }
                              void runAction(volunteer.id, () =>
                                setOperationalVolunteerAvailability({
                                  volunteerId: volunteer.id,
                                  availability: volunteer.availability as 'available' | 'off_duty',
                                  vehicleType: draftVehicle,
                                  maxUnitsCapacity: capNum,
                                }),
                              )
                            }}
                          >
                            Save vehicle
                          </Button>
                          <Button
                            size="sm"
                            disabled={busyId !== null || volunteer.availability === 'on_delivery'}
                            onClick={() => {
                              if (isDemoDataMode) {
                                const res = updateDemoVolunteer({
                                  volunteerId: volunteer.id,
                                  availability: volunteer.availability === 'off_duty' ? 'available' : 'off_duty',
                                })
                                if (res.ok) {
                                  setActionError(null)
                                  setNotice(res.message)
                                } else {
                                  setActionError(res.message)
                                }
                                return
                              }
                              void runAction(volunteer.id, () =>
                                setOperationalVolunteerAvailability({
                                  volunteerId: volunteer.id,
                                  availability: volunteer.availability === 'off_duty' ? 'available' : 'off_duty',
                                }),
                              )
                            }}
                          >
                            Set {volunteer.availability === 'off_duty' ? 'available' : 'off duty'}
                          </Button>
                        </div>
                      </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </Card>
          ) : null}
        </>
      ) : null}

      <Modal
        isOpen={manifestOpen}
        onClose={() => setManifestOpen(false)}
        title="Assigned Delivery Manifest"
        subtitle={manifest ? `${manifest.trackingCode} · ${deliveryStatusLabelMap[manifest.status]}` : 'Authorized pickup and destination details'}
      >
        {manifestLoading ? (
          <p role="status" className="text-sm text-ink-muted">Loading manifest from AWS…</p>
        ) : manifestError ? (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            {manifestError}
          </div>
        ) : manifest ? (
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Load</dt>
              <dd className="mt-0.5 text-ink">{manifest.quantity} {manifest.category}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Estimated Distance</dt>
              <dd className="mt-0.5 text-ink">{manifest.distanceKm.toFixed(1)} km</dd>
            </div>
            <div className="sm:col-span-2 rounded-xl border border-border-warm bg-canvas p-3">
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Pickup Collection Centre</dt>
              <dd className="mt-1 font-medium text-ink">{manifest.pickupCentreName}</dd>
              <dd className="text-xs text-ink-muted">{manifest.pickupCentreAddress}, {manifest.pickupCentreDistrict}</dd>
            </div>
            <div className="sm:col-span-2 rounded-xl border border-border-warm bg-canvas p-3">
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Destination Shelter</dt>
              <dd className="mt-1 font-medium text-ink">{manifest.destinationShelterName}</dd>
              <dd className="text-xs text-ink-muted">{manifest.destinationAddress}, {manifest.destinationDistrict}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-semibold uppercase text-ink-subtle">Window &amp; Updated</dt>
              <dd className="mt-0.5 text-xs text-ink-muted">{manifest.scheduledWindow} · {manifest.updatedAtLabel}</dd>
            </div>
            {manifest.notes ? (
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Notes</dt>
                <dd className="mt-0.5 text-xs text-ink-muted">{manifest.notes}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </Modal>

      <Modal
        isOpen={addVolunteerOpen}
        onClose={() => {
          if (!addVolunteerSaving) setAddVolunteerOpen(false)
        }}
        title="Add Volunteer Profile"
        subtitle="Creates a Volunteer record in DynamoDB linked to an active Cognito account (if selected)."
      >
        <form noValidate onSubmit={(e) => void handleCreateVolunteer(e)} className="space-y-4">
          {addVolunteerError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {addVolunteerError}
            </div>
          ) : null}
          <label className="block text-xs font-medium text-ink">
            Linked Volunteer User (optional)
            <select
              value={newVolUserId}
              disabled={volunteerUsersLoading}
              onChange={(e) => {
                const pickedId = e.target.value
                setNewVolUserId(pickedId)
                const picked = volunteerUsers.find((u) => u.id === pickedId)
                if (picked && !newVolName.trim()) setNewVolName(picked.displayName)
              }}
              className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm"
            >
              <option value="">Unlinked / assign later</option>
              {volunteerUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} ({u.email})
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-ink">
              Volunteer Name *
              <input required maxLength={120} value={newVolName} onChange={(e) => setNewVolName(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm" />
            </label>
            <label className="block text-xs font-medium text-ink">
              Service Zone / District *
              <input required maxLength={100} value={newVolZone} onChange={(e) => setNewVolZone(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm" />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-ink">
              Vehicle Type *
              <select
                value={newVolVehicle}
                onChange={(e) => {
                  const next = e.target.value as VehicleType
                  setNewVolVehicle(next)
                  const b = VEHICLE_BOUNDS[next]
                  if (Number(newVolCapacity) > b.max) setNewVolCapacity(String(b.max))
                }}
                className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm"
              >
                <option value="ECargoBike">E-cargo bike (1–40)</option>
                <option value="Hatchback">Hatchback (1–60)</option>
                <option value="SUV">SUV (1–100)</option>
                <option value="CargoVan">Cargo van (1–250)</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-ink">
              Max Units ({VEHICLE_BOUNDS[newVolVehicle].min}–{VEHICLE_BOUNDS[newVolVehicle].max}) *
              <input
                required
                type="number"
                min={VEHICLE_BOUNDS[newVolVehicle].min}
                max={VEHICLE_BOUNDS[newVolVehicle].max}
                step={1}
                value={newVolCapacity}
                onChange={(e) => setNewVolCapacity(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm tabular-nums"
              />
            </label>
          </div>
          <label className="block text-xs font-medium text-ink">
            Masked Contact Phone *
            <input required maxLength={32} placeholder="+91 ******3210" value={newVolPhone} onChange={(e) => setNewVolPhone(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm" />
          </label>
          <div className="flex items-center justify-end gap-2.5 border-t border-border-warm pt-4">
            <Button variant="ghost" disabled={addVolunteerSaving} onClick={() => setAddVolunteerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={addVolunteerSaving}>{addVolunteerSaving ? 'Saving…' : 'Create Profile'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
