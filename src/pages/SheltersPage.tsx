import {
  Building2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ThermometerSnowflake,
  User,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../app/useAuth'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import { Modal } from '../components/ui/Modal'
import { ProgressBar } from '../components/ui/ProgressBar'
import { ITEM_CATEGORIES } from '../data/categories'
import {
  adminListUsers,
  client,
  editOperationalShelterRequest,
  listAuthorizedShelterRequests,
  listAuthorizedShelters,
  reassignShelterCoordinator,
  submitOperationalShelterRequest,
} from '../lib/api'
import { throwApiErrors, toUserFacingError } from '../lib/apiErrors'
import type { ItemCategory, Shelter, ShelterRequest, UrgencyLevel } from '../types/domain'
import {
  parsePositiveInteger,
  urgencyLabelMap,
  urgencyRank,
} from '../utils/formatters'
import { scopeDemoStateForActor } from '../utils/demoOperations'

const URGENCY_BADGE: Record<UrgencyLevel, 'danger' | 'amber' | 'teal' | 'forest'> = {
  critical: 'danger',
  high: 'amber',
  moderate: 'teal',
  fulfilled: 'forest',
}

export function SheltersPage() {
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
    addShelterRequest: addDemoShelterRequest,
    editDemoShelterRequest,
    resetDemoState,
  } = useWarmthGrid()
  const groups = useMemo(() => user?.groups ?? [], [user])
  const isAdmin = groups.includes('Admins') || (isDevAuthBypassDemo && !user)
  const roleKey = groups.slice().sort().join(',')
  const requestSequence = useRef(0)
  const [shelters, setShelters] = useState<Shelter[]>([])
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refreshOperational = useCallback(async () => {
    const sequence = ++requestSequence.current
    if (isDemoDataMode) {
      setLoading(false)
      setError(null)
      setShelters([])
      setRequests([])
      return
    }
    setLoading(true)
    setError(null)
    setShelters([])
    setRequests([])
    try {
      const [shelterRows, requestRows] = await Promise.all([
        listAuthorizedShelters(),
        listAuthorizedShelterRequests(),
      ])
      if (sequence !== requestSequence.current) return
      setShelters(
        shelterRows.map((item) => ({
          id: item.id,
          name: item.name,
          district: item.district,
          address: item.address,
          currentOccupancy: item.currentOccupancy,
          bedCapacity: item.bedCapacity,
          overnightTempC: item.overnightTempC,
          contactName: item.contactName,
          verifiedPartner: item.verifiedPartner,
        })),
      )
      setRequests(
        requestRows.map((item) => ({
          id: item.id,
          shelterId: item.shelterId,
          category: item.category as ItemCategory,
          quantityRequested: item.quantityRequested,
          quantityFulfilled: item.quantityFulfilled,
          urgency: item.urgency,
          neededBy: item.neededBy,
          notes: item.notes,
          createdAt: item.createdAtLabel,
        })),
      )
    } catch (loadError) {
      if (sequence !== requestSequence.current) return
      setError(toUserFacingError(loadError, 'Unable to load authorized shelter data.'))
    } finally {
      if (sequence === requestSequence.current) setLoading(false)
    }
  }, [isDemoDataMode])

  useEffect(() => {
    // Starts authorized AWS reads in Live AWS Mode only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshOperational()
    return () => { requestSequence.current += 1 }
  }, [refreshOperational, roleKey, user?.id, isDemoDataMode, dataSourceVersion])

  const demoScoped = useMemo(() => {
    if (!isDemoDataMode || !demoDataLoaded) {
      return { shelters: [] as Shelter[], requests: [] as ShelterRequest[] }
    }
    return scopeDemoStateForActor(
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

  const activeShelters = isDemoDataMode ? demoScoped.shelters : shelters
  const activeRequests = isDemoDataMode ? demoScoped.requests : requests
  const effectiveLoading = isDemoDataMode ? !demoDataLoaded : loading
  const effectiveError = isDemoDataMode ? null : error

  const [urgencyFilter, setUrgencyFilter] = useState<'all' | UrgencyLevel>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingRequest, setEditingRequest] = useState<ShelterRequest | null>(null)

  const [shelterId, setShelterId] = useState('')
  const [category, setCategory] = useState<ItemCategory>('Thermal Blankets')
  const [quantityRequested, setQuantityRequested] = useState('40')
  const [urgency, setUrgency] = useState<'critical' | 'high' | 'moderate'>('high')
  const [neededBy, setNeededBy] = useState('Tonight, 21:00')
  const [notes, setNotes] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [successNotice, setSuccessNotice] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Admin-only Shelter creation and coordinator reassignment modals.
  const [isShelterModalOpen, setIsShelterModalOpen] = useState(false)
  const [shelterFormError, setShelterFormError] = useState<string | null>(null)
  const [shelterSaving, setShelterSaving] = useState(false)
  const [newShelterName, setNewShelterName] = useState('')
  const [newShelterDistrict, setNewShelterDistrict] = useState('')
  const [newShelterAddress, setNewShelterAddress] = useState('')
  const [newShelterOccupancy, setNewShelterOccupancy] = useState('0')
  const [newShelterCapacity, setNewShelterCapacity] = useState('50')
  const [newShelterTemp, setNewShelterTemp] = useState('2')
  const [newShelterContact, setNewShelterContact] = useState('')
  const [newShelterVerified, setNewShelterVerified] = useState(true)

  const [reassignTarget, setReassignTarget] = useState<Shelter | null>(null)
  const [coordinatorOptions, setCoordinatorOptions] = useState<Array<{ id: string; displayName: string; email: string }>>([])
  const [selectedCoordinatorId, setSelectedCoordinatorId] = useState('')
  const [reassignError, setReassignError] = useState<string | null>(null)
  const [reassignSaving, setReassignSaving] = useState(false)
  const [coordinatorsLoading, setCoordinatorsLoading] = useState(false)

  const openReassignModal = async (shelter: Shelter) => {
    if (!isAdmin || isDemoDataMode) return
    setReassignTarget(shelter)
    setSelectedCoordinatorId('')
    setReassignError(null)
    setCoordinatorsLoading(true)
    try {
      const users = await adminListUsers('shelter_coordinator')
      setCoordinatorOptions(
        users
          .filter((item) => item.isActive)
          .map((item) => ({ id: item.id, displayName: item.displayName, email: item.email })),
      )
    } catch (err) {
      setCoordinatorOptions([])
      setReassignError(toUserFacingError(err, 'Unable to load shelter coordinator users.'))
    } finally {
      setCoordinatorsLoading(false)
    }
  }

  const handleCreateShelter = async (e: FormEvent) => {
    e.preventDefault()
    if (!isAdmin || isDemoDataMode || shelterSaving) return
    setShelterFormError(null)
    const bedCapacity = Number(newShelterCapacity)
    const currentOccupancy = Number(newShelterOccupancy)
    const overnightTempC = Number(newShelterTemp)
    if (
      !newShelterName.trim() ||
      !newShelterDistrict.trim() ||
      !newShelterAddress.trim() ||
      !newShelterContact.trim()
    ) {
      setShelterFormError('Please fill in shelter name, district, address, and contact name.')
      return
    }
    if (!Number.isInteger(bedCapacity) || bedCapacity < 1 || bedCapacity > 10000) {
      setShelterFormError('Bed capacity must be a whole number between 1 and 10,000.')
      return
    }
    if (!Number.isInteger(currentOccupancy) || currentOccupancy < 0 || currentOccupancy > bedCapacity) {
      setShelterFormError(`Current occupancy must be a whole number between 0 and ${bedCapacity}.`)
      return
    }
    if (!Number.isFinite(overnightTempC) || overnightTempC < -50 || overnightTempC > 50) {
      setShelterFormError('Overnight temperature must be between -50°C and 50°C.')
      return
    }
    setShelterSaving(true)
    try {
      const { data, errors } = await client.models.Shelter.create({
        name: newShelterName.trim(),
        district: newShelterDistrict.trim(),
        address: newShelterAddress.trim(),
        currentOccupancy,
        bedCapacity,
        overnightTempC,
        contactName: newShelterContact.trim(),
        verifiedPartner: newShelterVerified,
      })
      throwApiErrors(errors)
      if (!data) throw new Error('AWS did not return the created shelter record.')
      setIsShelterModalOpen(false)
      setNewShelterName('')
      setNewShelterDistrict('')
      setNewShelterAddress('')
      setNewShelterOccupancy('0')
      setNewShelterCapacity('50')
      setNewShelterTemp('2')
      setNewShelterContact('')
      setNewShelterVerified(true)
      setSuccessNotice(`Registered shelter "${data.name}". Use Assign Coordinator to link a coordinator account.`)
      await refreshOperational()
    } catch (err) {
      setShelterFormError(toUserFacingError(err, 'Unable to register shelter in AWS.'))
    } finally {
      setShelterSaving(false)
    }
  }

  const handleReassignSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!isAdmin || isDemoDataMode || !reassignTarget || reassignSaving) return
    setReassignError(null)
    setReassignSaving(true)
    try {
      const res = await reassignShelterCoordinator({
        shelterId: reassignTarget.id,
        newCoordinatorUserId: selectedCoordinatorId || null,
      })
      setSuccessNotice(res.message)
      setReassignTarget(null)
      setSelectedCoordinatorId('')
      await refreshOperational()
    } catch (err) {
      setReassignError(toUserFacingError(err, 'Coordinator reassignment failed.'))
    } finally {
      setReassignSaving(false)
    }
  }

  const selectedShelterId = activeShelters.some((shelter) => shelter.id === shelterId)
    ? shelterId
    : activeShelters[0]?.id ?? ''

  const shelterMap = useMemo(
    () => new Map(activeShelters.map((s) => [s.id, s])),
    [activeShelters],
  )

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return [...activeRequests]
      .filter((req) => {
        if (urgencyFilter !== 'all' && req.urgency !== urgencyFilter) {
          return false
        }
        if (!q) return true
        const shelter = shelterMap.get(req.shelterId)
        return (
          req.category.toLowerCase().includes(q) ||
          req.notes.toLowerCase().includes(q) ||
          (shelter?.name.toLowerCase().includes(q) ?? false) ||
          (shelter?.district.toLowerCase().includes(q) ?? false)
        )
      })
      .sort((a, b) => urgencyRank(a.urgency) - urgencyRank(b.urgency))
  }, [activeRequests, urgencyFilter, searchQuery, shelterMap])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const qtyCheck = parsePositiveInteger(quantityRequested, 1000)
    if (qtyCheck.error !== null) {
      setFormError(qtyCheck.error)
      return
    }
    const qty = qtyCheck.value
    if (editingRequest && qty < editingRequest.quantityFulfilled) {
      setFormError(
        `Requested units (${qty}) cannot be lower than already fulfilled units (${editingRequest.quantityFulfilled}).`,
      )
      return
    }
    if (!neededBy.trim()) {
      setFormError('Please provide a target needed-by timeframe.')
      return
    }
    if (neededBy.trim().length > 120) {
      setFormError('Needed-by timeframe must be 120 characters or fewer.')
      return
    }
    if (!notes.trim()) {
      setFormError('Please provide operational context or sizing notes.')
      return
    }
    if (notes.trim().length > 1000) {
      setFormError('Notes must be 1,000 characters or fewer.')
      return
    }
    if (!selectedShelterId && !editingRequest) {
      setFormError('No authorized shelter is available for this request.')
      return
    }

    const targetShelterName =
      shelterMap.get(editingRequest?.shelterId ?? selectedShelterId)?.name ?? 'Shelter'
    const wasEdit = Boolean(editingRequest)
    setIsSubmitting(true)
    setFormError(null)
    try {
      if (isDemoDataMode) {
        const outcome = editingRequest
          ? editDemoShelterRequest({
              requestId: editingRequest.id,
              ...(editingRequest.quantityFulfilled === 0 ? { category } : {}),
              quantityRequested: qty,
              urgency,
              neededBy: neededBy.trim(),
              notes: notes.trim(),
            })
          : addDemoShelterRequest({
              shelterId: selectedShelterId,
              category,
              quantityRequested: qty,
              urgency,
              neededBy: neededBy.trim(),
              notes: notes.trim(),
            })
        if (!outcome.ok) {
          setFormError(outcome.message)
          setIsSubmitting(false)
          return
        }
        setQuantityRequested('40')
        setNeededBy('Tonight, 21:00')
        setNotes('')
        setEditingRequest(null)
        setIsModalOpen(false)
        setFormError(null)
        setIsSubmitting(false)
        setSuccessNotice(outcome.message)
        return
      }
      if (editingRequest) {
        await editOperationalShelterRequest({
          requestId: editingRequest.id,
          ...(editingRequest.quantityFulfilled === 0 ? { category } : {}),
          quantityRequested: qty,
          urgency,
          neededBy: neededBy.trim(),
          notes: notes.trim(),
        })
      } else {
        await submitOperationalShelterRequest({
          shelterId: selectedShelterId,
          category,
          quantityRequested: qty,
          urgency,
          neededBy: neededBy.trim(),
          notes: notes.trim(),
        })
      }
    } catch (submitError) {
      setFormError(
        toUserFacingError(submitError, 'Shelter request could not be submitted.'),
      )
      setIsSubmitting(false)
      return
    }

    setQuantityRequested('40')
    setNeededBy('Tonight, 21:00')
    setNotes('')
    setEditingRequest(null)
    setIsModalOpen(false)
    setFormError(null)
    setIsSubmitting(false)
    try {
      await refreshOperational()
      setSuccessNotice(
        wasEdit
          ? `Updated ${urgency} request for ${qty} ${category} at ${targetShelterName}.`
          : `AWS confirmed the ${urgency} request for ${qty} ${category} at ${targetShelterName}.`,
      )
    } catch {
      setSuccessNotice(
        `Request saved in AWS for ${targetShelterName}. Refresh the page if the updated row is not shown yet.`,
      )
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shelters & Resource Requests"
        description={
          isDemoDataMode
            ? 'Isolated DEMO sample partner shelters and winter supply requests. Role scoping remains enforced and nothing is written to AWS.'
            : 'Authorized partner warming shelters, bed occupancy, cold-weather indicators, and prioritized winter supply requests from AWS.'
        }
        badgeLabel={isDemoDataMode ? 'DEMO · Sample Data' : 'AWS Live Data'}
        badgeTone={isDemoDataMode ? 'amber' : 'forest'}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => (isDemoDataMode ? resetDemoState() : void refreshOperational())}
              disabled={effectiveLoading}
            >
              <RefreshCw className={`h-4 w-4 ${effectiveLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isDemoDataMode ? 'Reset Demo' : 'Refresh'}
            </Button>
            {isAdmin && !isDemoDataMode ? (
              <Button
                variant="outline"
                disabled={effectiveLoading || Boolean(effectiveError)}
                onClick={() => {
                  setShelterFormError(null)
                  setIsShelterModalOpen(true)
                }}
              >
                <Building2 className="h-4 w-4" aria-hidden="true" />
                Register Shelter
              </Button>
            ) : null}
            <Button
              variant="primary"
              disabled={effectiveLoading || !activeShelters.length || Boolean(effectiveError)}
              onClick={() => {
                setFormError(null)
                setEditingRequest(null)
                setIsModalOpen(true)
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Submit Request
            </Button>
          </>
        }
      />

      {successNotice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-forest-200 bg-forest-50 px-4 py-3 text-sm text-forest-800"
        >
          <span>{successNotice}</span>
          <button
            type="button"
            onClick={() => setSuccessNotice(null)}
            className="text-xs font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {effectiveLoading ? (
        <LoadingSkeleton variant="cards" rows={3} />
      ) : effectiveError ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          <p className="font-semibold">Could not load authorized shelter data</p>
          <p className="mt-1 text-xs">{effectiveError}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refreshOperational()}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          {/* Shelter Directory */}
          <section aria-label="Shelter directory">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">
                {isDemoDataMode ? 'Sample Shelter Directory (DEMO)' : 'Authorized Shelter Directory'}
              </h2>
              {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
            </div>
            {activeShelters.length === 0 ? (
              <EmptyState
                icon={<Building2 className="h-6 w-6" />}
                title="No authorized shelters available"
                description="No partner shelters are currently assigned to your Cognito account in AWS. An administrator must configure shelter records and assign coordinators."
              />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {activeShelters.map((shelter) => {
                  const openCount = activeRequests.filter(
                    (r) => r.shelterId === shelter.id && r.urgency !== 'fulfilled',
                  ).length
                  return (
                    <Card key={shelter.id} hover className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-forest-50 text-forest-700">
                            <Building2 className="h-4 w-4" aria-hidden="true" />
                          </div>
                          <div>
                            <h3 className="text-sm font-semibold text-ink">
                              {shelter.name}
                            </h3>
                            <p className="text-xs text-ink-subtle">
                              {shelter.district}
                            </p>
                          </div>
                        </div>
                        <Badge tone={shelter.overnightTempC <= -5 ? 'amber' : 'teal'}>
                          <ThermometerSnowflake className="h-3 w-3" aria-hidden="true" />
                          {shelter.overnightTempC}°C
                        </Badge>
                      </div>

                      <div className="mt-3 space-y-1 text-xs text-ink-muted">
                        <p className="flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {shelter.address}
                        </p>
                        <p className="flex items-center gap-1.5">
                          <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          Coordinator: {shelter.contactName}
                        </p>
                      </div>

                      <div className="mt-4">
                        <ProgressBar
                          value={shelter.currentOccupancy}
                          max={shelter.bedCapacity}
                          tone={
                            shelter.currentOccupancy / Math.max(1, shelter.bedCapacity) >= 0.9
                              ? 'amber'
                              : 'forest'
                          }
                          label={`Beds: ${shelter.currentOccupancy}/${shelter.bedCapacity}`}
                          showPercent
                        />
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-warm/70 pt-2.5 text-xs">
                        <span className="inline-flex items-center gap-1 font-medium text-forest-700">
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          {shelter.verifiedPartner ? 'Verified Partner' : 'Partner Shelter'}
                        </span>
                        <span className="font-semibold text-ink">
                          {openCount} open {openCount === 1 ? 'need' : 'needs'}
                        </span>
                        {isAdmin && !isDemoDataMode ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="w-full justify-center border border-border-warm"
                            onClick={() => void openReassignModal(shelter)}
                          >
                            Assign / Reassign Coordinator
                          </Button>
                        ) : null}
                      </div>
                    </Card>
                  )
                })}
              </div>
            )}
          </section>

          {/* Request Filters */}
          <Card className="p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div
                role="group"
                aria-label="Filter requests by urgency"
                className="flex flex-wrap gap-2"
              >
                {(
                  [
                    { value: 'all', label: 'All Requests' },
                    { value: 'critical', label: 'Critical' },
                    { value: 'high', label: 'High Priority' },
                    { value: 'moderate', label: 'Moderate' },
                    { value: 'fulfilled', label: 'Fulfilled' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setUrgencyFilter(tab.value)}
                    aria-pressed={urgencyFilter === tab.value}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                      urgencyFilter === tab.value
                        ? 'bg-forest-700 text-white'
                        : 'bg-surface-muted text-ink-muted hover:text-ink'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <label className="relative sm:w-64">
                <span className="sr-only">Search shelter requests</span>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-subtle"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search shelter or item..."
                  className="h-9 w-full rounded-xl border border-border-warm bg-canvas pr-3 pl-9 text-sm text-ink placeholder:text-ink-subtle focus:border-forest-600 focus:outline-none"
                />
              </label>
            </div>
          </Card>

          {/* Requirements List */}
          {activeRequests.length === 0 ? (
            <EmptyState
              icon={<Building2 className="h-6 w-6" />}
              title="No shelter requests yet"
              description="Submitted winter supply requests for authorized shelters will appear here."
            />
          ) : filteredRequests.length === 0 ? (
            <EmptyState
              title="No shelter requests match those filters"
              description="Try clearing your urgency filter or search query to inspect all authorized shelter requests."
              actionLabel="Show All Requests"
              onAction={() => {
                setUrgencyFilter('all')
                setSearchQuery('')
              }}
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {filteredRequests.map((req) => {
                const shelter = shelterMap.get(req.shelterId)
                const remaining = Math.max(0, req.quantityRequested - req.quantityFulfilled)
                return (
                  <Card key={req.id} className="flex flex-col justify-between p-5">
                    <div>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-base font-semibold text-ink">{req.category}</h3>
                            {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
                          </div>
                          <p className="mt-0.5 text-xs text-ink-muted">
                            {shelter?.name ?? 'Authorized Shelter'} · {shelter?.district ?? ''}
                          </p>
                        </div>
                        <Badge tone={URGENCY_BADGE[req.urgency]} dot>
                          {urgencyLabelMap[req.urgency]}
                        </Badge>
                      </div>

                      <p className="mt-3 text-sm text-ink-muted">{req.notes}</p>

                      <div className="mt-4">
                        <ProgressBar
                          value={req.quantityFulfilled}
                          max={req.quantityRequested}
                          tone={
                            req.urgency === 'fulfilled'
                              ? 'forest'
                              : req.urgency === 'critical'
                                ? 'amber'
                                : 'teal'
                          }
                          label={`${req.quantityFulfilled} of ${req.quantityRequested} units allocated`}
                          showPercent
                        />
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-warm/80 pt-3 text-xs">
                      <span className="text-ink-subtle">
                        Target: <strong className="text-ink">{req.neededBy}</strong>{' '}
                        · Remaining: <strong className="text-ink">{remaining}</strong>
                      </span>
                      {req.urgency !== 'fulfilled' ? (
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setEditingRequest(req)
                              setShelterId(req.shelterId)
                              setCategory(req.category)
                              setQuantityRequested(String(req.quantityRequested))
                              setUrgency(req.urgency as 'critical' | 'high' | 'moderate')
                              setNeededBy(req.neededBy)
                              setNotes(req.notes)
                              setFormError(null)
                              setIsModalOpen(true)
                            }}
                          >
                            Edit Request
                          </Button>
                          {isAdmin ? (
                            <Link to="/allocation">
                              <Button variant="outline" size="sm">Open Allocation</Button>
                            </Link>
                          ) : null}
                        </div>
                      ) : (
                        <span className="font-medium text-forest-700">
                          Request fulfilled
                        </span>
                      )}
                    </div>
                  </Card>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Register Shelter Request Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => {
          if (isSubmitting) return
          setIsModalOpen(false)
          setEditingRequest(null)
          setFormError(null)
          setQuantityRequested('40')
          setNeededBy('Tonight, 21:00')
          setNotes('')
        }}
        title={
          editingRequest
            ? isDemoDataMode
              ? 'Edit DEMO Shelter Resource Request'
              : 'Edit Shelter Resource Request'
            : isDemoDataMode
              ? 'Submit DEMO Shelter Resource Request'
              : 'Submit Shelter Resource Request'
        }
        subtitle={
          isDemoDataMode
            ? 'DEMO Mode: updates isolated browser memory only. Nothing is sent to AWS.'
            : 'Submits through the shelter operations Lambda using your authorized AWS account.'
        }
      >
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          {formError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
            >
              {formError}
            </div>
          ) : null}

          <label className="block text-xs font-medium text-ink">
            Partner Shelter
            <select
              value={selectedShelterId}
              disabled={Boolean(editingRequest)}
              onChange={(e) => setShelterId(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none disabled:opacity-60"
            >
              {activeShelters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.district})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-ink">
              Resource Category
              <select
                value={category}
                disabled={Boolean(editingRequest && editingRequest.quantityFulfilled > 0)}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none disabled:opacity-60"
              >
                {ITEM_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-ink">
              Urgency Level
              <select
                value={urgency}
                onChange={(e) =>
                  setUrgency(e.target.value as 'critical' | 'high' | 'moderate')
                }
                className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
              >
                <option value="critical">Critical (Immediate Cold Exposure)</option>
                <option value="high">High Priority</option>
                <option value="moderate">Moderate</option>
              </select>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-ink">
              Units Needed *
              <input
                type="number"
                min={editingRequest ? Math.max(1, editingRequest.quantityFulfilled) : 1}
                max={1000}
                step={1}
                required
                value={quantityRequested}
                onChange={(e) => setQuantityRequested(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm tabular-nums text-ink focus:border-forest-600 focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-ink">
              Needed By *
              <input
                type="text"
                required
                maxLength={120}
                value={neededBy}
                onChange={(e) => setNeededBy(e.target.value)}
                placeholder="e.g., Tonight, 21:00"
                className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
              />
            </label>
          </div>

          <label className="block text-xs font-medium text-ink">
            Operational Context / Sizing Notes *
            <textarea
              rows={2}
              required
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Overflow family cots opening before midnight"
              className="mt-1.5 w-full rounded-xl border border-border-warm bg-canvas p-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
            />
          </label>

          <div className="flex items-center justify-end gap-2.5 border-t border-border-warm pt-4">
            <Button
              variant="ghost"
              disabled={isSubmitting}
              onClick={() => {
                setIsModalOpen(false)
                setEditingRequest(null)
                setFormError(null)
                setQuantityRequested('40')
                setNeededBy('Tonight, 21:00')
                setNotes('')
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!activeShelters.length || isSubmitting}>
              {isSubmitting
                ? isDemoDataMode
                  ? 'Saving locally…'
                  : 'Saving to AWS…'
                : editingRequest
                  ? 'Save Request Changes'
                  : isDemoDataMode
                    ? 'Submit DEMO Request'
                    : 'Submit Request'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Admin: Register Shelter Modal */}
      <Modal
        isOpen={isShelterModalOpen}
        onClose={() => {
          if (!shelterSaving) setIsShelterModalOpen(false)
        }}
        title="Register Partner Shelter"
        subtitle="Creates a shelter record in DynamoDB; assign a coordinator next using reassignShelterCoordinator."
      >
        <form noValidate onSubmit={(e) => void handleCreateShelter(e)} className="space-y-4">
          {shelterFormError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {shelterFormError}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-ink">
              Shelter Name *
              <input required maxLength={160} value={newShelterName} onChange={(e) => setNewShelterName(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm" />
            </label>
            <label className="block text-xs font-medium text-ink">
              District *
              <input required maxLength={100} value={newShelterDistrict} onChange={(e) => setNewShelterDistrict(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm" />
            </label>
          </div>
          <label className="block text-xs font-medium text-ink">
            Full Address *
            <input required maxLength={240} value={newShelterAddress} onChange={(e) => setNewShelterAddress(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm" />
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-xs font-medium text-ink">
              Bed Capacity *
              <input required type="number" min={1} max={10000} step={1} value={newShelterCapacity} onChange={(e) => setNewShelterCapacity(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm tabular-nums" />
            </label>
            <label className="block text-xs font-medium text-ink">
              Occupancy *
              <input required type="number" min={0} max={10000} step={1} value={newShelterOccupancy} onChange={(e) => setNewShelterOccupancy(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm tabular-nums" />
            </label>
            <label className="block text-xs font-medium text-ink">
              Overnight °C *
              <input required type="number" min={-50} max={50} step="0.5" value={newShelterTemp} onChange={(e) => setNewShelterTemp(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm tabular-nums" />
            </label>
          </div>
          <label className="block text-xs font-medium text-ink">
            Site Contact Name *
            <input required maxLength={120} value={newShelterContact} onChange={(e) => setNewShelterContact(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm" />
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-ink">
            <input type="checkbox" checked={newShelterVerified} onChange={(e) => setNewShelterVerified(e.target.checked)} className="h-4 w-4 accent-forest-700" />
            Verified partner shelter
          </label>
          <div className="flex items-center justify-end gap-2.5 border-t border-border-warm pt-4">
            <Button variant="ghost" disabled={shelterSaving} onClick={() => setIsShelterModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={shelterSaving}>{shelterSaving ? 'Registering…' : 'Register Shelter'}</Button>
          </div>
        </form>
      </Modal>

      {/* Admin: Reassign Coordinator Modal */}
      <Modal
        isOpen={Boolean(reassignTarget)}
        onClose={() => {
          if (!reassignSaving) setReassignTarget(null)
        }}
        title={reassignTarget ? `Assign Coordinator · ${reassignTarget.name}` : 'Assign Coordinator'}
        subtitle="Uses atomic lock/fencing reconciliation in shelter-operations Lambda."
      >
        <form onSubmit={(e) => void handleReassignSubmit(e)} className="space-y-4">
          {reassignError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {reassignError}
            </div>
          ) : null}
          {coordinatorsLoading ? (
            <p role="status" className="text-sm text-ink-muted">Loading Shelter Coordinator profiles…</p>
          ) : (
            <label className="block text-xs font-medium text-ink">
              Coordinator Account
              <select
                value={selectedCoordinatorId}
                onChange={(e) => setSelectedCoordinatorId(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm"
              >
                <option value="">Unassign coordinator</option>
                {coordinatorOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.displayName} ({opt.email})
                  </option>
                ))}
              </select>
              {coordinatorOptions.length === 0 ? (
                <span className="mt-1 block text-[11px] text-ink-subtle">
                  No active shelter_coordinator profiles found in DynamoDB yet. Approve a role application and update the user profile role first.
                </span>
              ) : null}
            </label>
          )}
          <div className="flex items-center justify-end gap-2.5 border-t border-border-warm pt-4">
            <Button variant="ghost" disabled={reassignSaving} onClick={() => setReassignTarget(null)}>Cancel</Button>
            <Button type="submit" disabled={reassignSaving || coordinatorsLoading}>
              {reassignSaving ? 'Reconciling…' : selectedCoordinatorId ? 'Assign Coordinator' : 'Unassign'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
