import type {
  ActivityEvent,
  AllocationRecommendation,
  AllocationRecord,
  CollectionCentre,
  DeliveryTask,
  DonationBatch,
  DonationStatus,
  ItemCategory,
  ItemCondition,
  Shelter,
  ShelterRequest,
  UrgencyLevel,
  Volunteer,
  VolunteerAvailability,
} from '../types/domain'

export const DEMO_DONOR_USER_ID_REF = 'demo-donor-current'
export const DEMO_VOLUNTEER_ID_REF = 'demo-vol-02'

export const DEMO_VEHICLE_LIMITS: Record<
  Volunteer['vehicleType'],
  { readonly min: number; readonly max: number }
> = {
  'E-Cargo Bike': { min: 1, max: 40 },
  Hatchback: { min: 1, max: 60 },
  SUV: { min: 1, max: 100 },
  'Cargo Van': { min: 1, max: 250 },
}

export interface DemoActor {
  groups: readonly string[]
  isDevBypassPreview?: boolean
}

export function isDemoId(id: string | null | undefined): boolean {
  return typeof id === 'string' && (id.startsWith('demo-') || id.startsWith('DEMO-'))
}

function hasAnyRole(actor: DemoActor, allowed: readonly string[]): boolean {
  if (actor.groups.some((group) => allowed.includes(group))) return true
  return Boolean(actor.isDevBypassPreview && actor.groups.length === 0)
}

export function deriveDonationStatus(
  batch: Pick<DonationBatch, 'status' | 'quantityAvailable' | 'quantityTotal'>,
): DonationStatus {
  if (batch.status === 'cancelled') return 'cancelled'
  if (batch.status === 'available' && batch.quantityAvailable <= 0) return 'depleted'
  if (batch.status) return batch.status
  if (batch.quantityAvailable <= 0) return 'depleted'
  if (batch.quantityAvailable < batch.quantityTotal) return 'allocated'
  return 'available'
}

/**
 * Computes role-scoped demo records mirroring backend Cognito/AppSync/Lambda rules.
 */
export function scopeDemoStateForActor(
  state: {
    centres: CollectionCentre[]
    donations: DonationBatch[]
    shelters: Shelter[]
    requests: ShelterRequest[]
    volunteers: Volunteer[]
    deliveries: DeliveryTask[]
    allocations: AllocationRecord[]
    activities: ActivityEvent[]
  },
  actor: DemoActor,
) {
  const isAdmin = hasAnyRole(actor, ['Admins'])
  const isCoordinator = actor.groups.includes('ShelterCoordinators')
  const isVolunteer = actor.groups.includes('Volunteers')
  const isDonor = actor.groups.includes('Donors')

  const centres = state.centres.filter((c) => isDemoId(c.id))

  const shelters = isAdmin
    ? state.shelters.filter((s) => isDemoId(s.id))
    : isCoordinator
      ? state.shelters.filter((s) => isDemoId(s.id) && s.coordinatorScoped === true)
      : []

  const visibleShelterIds = new Set(shelters.map((s) => s.id))

  const requests = isAdmin
    ? state.requests.filter((r) => isDemoId(r.id))
    : isCoordinator
      ? state.requests.filter((r) => isDemoId(r.id) && visibleShelterIds.has(r.shelterId))
      : []

  const allocations = isAdmin
    ? state.allocations.filter((a) => isDemoId(a.id))
    : isCoordinator
      ? state.allocations.filter((a) => isDemoId(a.id) && visibleShelterIds.has(a.shelterId))
      : []

  const volunteers = isAdmin
    ? state.volunteers.filter((v) => isDemoId(v.id))
    : isVolunteer
      ? state.volunteers.filter((v) => v.id === DEMO_VOLUNTEER_ID_REF)
      : []

  const visibleVolunteerIds = new Set(volunteers.map((v) => v.id))

  const deliveries = isAdmin
    ? state.deliveries.filter((d) => isDemoId(d.id))
    : state.deliveries.filter(
        (d) =>
          isDemoId(d.id) &&
          ((isCoordinator && visibleShelterIds.has(d.shelterId)) ||
            (isVolunteer && Boolean(d.volunteerId && visibleVolunteerIds.has(d.volunteerId)))),
      )

  // Operational donations mask individual donor names, matching backend listOperationalDonations.
  const operationalDonations =
    isAdmin || isCoordinator
      ? state.donations
          .filter((d) => isDemoId(d.id))
          .map((d) => ({
            ...d,
            donorDisplayLabel:
              d.donorDisplayLabel ??
              (d.donorType === 'Individual' ? 'Individual Donor (Masked) [DEMO]' : `${d.donorType} [DEMO]`),
          }))
      : []

  const ownDonations = isDonor || isAdmin
    ? state.donations.filter((d) => isDemoId(d.id) && d.donorUserId === DEMO_DONOR_USER_ID_REF)
    : []

  return {
    centres,
    shelters,
    requests,
    allocations,
    volunteers,
    deliveries,
    operationalDonations,
    ownDonations,
    activities: state.activities.filter((a) => isDemoId(a.id)),
  }
}

export interface DemoMutationState {
  centres: CollectionCentre[]
  donations: DonationBatch[]
  shelters: Shelter[]
  requests: ShelterRequest[]
  volunteers: Volunteer[]
  deliveries: DeliveryTask[]
  allocations: AllocationRecord[]
  activities: ActivityEvent[]
}

export interface DemoDonationInput {
  donorName: string
  donorType: 'Individual' | 'Corporate' | 'Community Drive'
  category: ItemCategory
  itemLabel: string
  quantity: number
  unit?: string
  condition: ItemCondition
  sizeSummary: string
  centreId: string
  dropoffDetails?: string
  notes?: string
}

export type DemoOpResult<T = DemoMutationState> =
  | { ok: true; state: T; message: string }
  | { ok: false; error: string }

function centreStatus(used: number, max: number): 'open' | 'near_capacity' {
  return used / Math.max(1, max) >= 0.85 ? 'near_capacity' : 'open'
}

export function applyDemoAddDonation(
  state: DemoMutationState,
  input: DemoDonationInput,
  actor: DemoActor,
  makeId: (prefix: string) => string,
): DemoOpResult {
  if (!hasAnyRole(actor, ['Donors', 'Admins'])) {
    return { ok: false, error: 'Unauthorized: only Donors or Admins can register demo donations.' }
  }
  if (!isDemoId(input.centreId)) {
    return { ok: false, error: 'Demo donations can only target DEMO collection centres.' }
  }
  const centre = state.centres.find((c) => c.id === input.centreId)
  if (!centre) {
    return { ok: false, error: 'Selected DEMO collection centre was not found.' }
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 2000) {
    return { ok: false, error: 'Quantity must be a whole number between 1 and 2,000.' }
  }
  const remaining = Math.max(0, centre.capacityMax - centre.capacityUsed)
  if (input.quantity > remaining) {
    return {
      ok: false,
      error: `${centre.name} has ${remaining} units of remaining capacity.`,
    }
  }
  const cleanDonor = input.donorName.trim()
  const cleanItem = input.itemLabel.trim()
  if (!cleanDonor || !cleanItem) {
    return { ok: false, error: 'Donor name and item description are required.' }
  }

  const newBatch: DonationBatch = {
    id: makeId('demo-don'),
    donorUserId: DEMO_DONOR_USER_ID_REF,
    donorName: cleanDonor.includes('[DEMO]') ? cleanDonor : `${cleanDonor} [DEMO]`,
    donorDisplayLabel:
      input.donorType === 'Individual'
        ? 'Individual Donor (Masked) [DEMO]'
        : `${input.donorType} [DEMO]`,
    donorType: input.donorType,
    category: input.category,
    itemLabel: cleanItem.includes('[DEMO]') ? cleanItem : `${cleanItem} [DEMO]`,
    quantityTotal: input.quantity,
    quantityAvailable: input.quantity,
    unit: input.unit || 'units',
    condition: input.condition,
    sizeSummary: input.sizeSummary.trim() || 'Assorted',
    centreId: centre.id,
    loggedAt: 'Sample: Just now (DEMO)',
    status: 'available',
    dropoffDetails: input.dropoffDetails?.trim() || undefined,
    notes: input.notes?.trim() || 'Created locally in Demo Data Mode (not sent to AWS).',
    isDemo: true,
  }

  return {
    ok: true,
    message: `DEMO only: added ${input.quantity} ${input.category} units to local sample data. Nothing was sent to AWS.`,
    state: {
      ...state,
      donations: [newBatch, ...state.donations],
      centres: state.centres.map((c) => {
        if (c.id !== centre.id) return c
        const nextUsed = c.capacityUsed + input.quantity
        return {
          ...c,
          capacityUsed: nextUsed,
          status: centreStatus(nextUsed, c.capacityMax),
        }
      }),
      activities: [
        {
          id: makeId('demo-act'),
          type: 'donation',
          title: `[DEMO] ${input.quantity} ${input.category} registered`,
          detail: `${newBatch.donorDisplayLabel} · ${centre.name} (local only).`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoCancelDonation(
  state: DemoMutationState,
  donationId: string,
  actor: DemoActor,
  makeId: (prefix: string) => string,
  reason = 'Cancelled in local Demo Mode',
): DemoOpResult {
  if (!hasAnyRole(actor, ['Donors', 'Admins'])) {
    return { ok: false, error: 'Unauthorized: cannot cancel demo donation.' }
  }
  if (!isDemoId(donationId)) {
    return { ok: false, error: 'Refused to modify a non-DEMO record ID.' }
  }
  const target = state.donations.find((d) => d.id === donationId)
  if (!target) {
    return { ok: false, error: 'DEMO donation not found.' }
  }
  if (!hasAnyRole(actor, ['Admins']) && target.donorUserId !== DEMO_DONOR_USER_ID_REF) {
    return { ok: false, error: 'Unauthorized: Donors can only cancel their own demo donations.' }
  }
  const status = deriveDonationStatus(target)
  if (status === 'cancelled') {
    return { ok: false, error: 'This DEMO donation is already cancelled.' }
  }
  if (target.quantityAvailable < target.quantityTotal || status === 'allocated' || status === 'depleted') {
    return {
      ok: false,
      error: 'A donation that is partially or fully allocated cannot be cancelled.',
    }
  }

  return {
    ok: true,
    message: `DEMO only: cancelled "${target.itemLabel}" and released ${target.quantityTotal} units of sample centre capacity.`,
    state: {
      ...state,
      donations: state.donations.map((d) =>
        d.id === donationId
          ? {
              ...d,
              status: 'cancelled',
              quantityAvailable: 0,
              cancelledAt: new Date().toISOString(),
              cancellationReason: reason,
            }
          : d,
      ),
      centres: state.centres.map((c) => {
        if (c.id !== target.centreId) return c
        const nextUsed = Math.max(0, c.capacityUsed - target.quantityTotal)
        return {
          ...c,
          capacityUsed: nextUsed,
          status: centreStatus(nextUsed, c.capacityMax),
        }
      }),
      activities: [
        {
          id: makeId('demo-act'),
          type: 'donation',
          title: `[DEMO] Cancelled ${target.quantityTotal} ${target.category}`,
          detail: `Released sample capacity at centre ${target.centreId} (local only).`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoUpdateDonationStatus(
  state: DemoMutationState,
  donationId: string,
  nextStatus: DonationStatus,
  actor: DemoActor,
  makeId: (prefix: string) => string,
  notes?: string,
): DemoOpResult {
  if (!hasAnyRole(actor, ['Admins'])) {
    return { ok: false, error: 'Unauthorized: only Admins can update donation status.' }
  }
  if (!isDemoId(donationId)) {
    return { ok: false, error: 'Refused to modify a non-DEMO record ID.' }
  }
  const target = state.donations.find((d) => d.id === donationId)
  if (!target) {
    return { ok: false, error: 'DEMO donation not found.' }
  }
  const currentStatus = deriveDonationStatus(target)
  if (currentStatus === 'cancelled') {
    return { ok: false, error: 'Cancelled DEMO donations cannot be reopened.' }
  }
  if (nextStatus === 'cancelled') {
    return applyDemoCancelDonation(state, donationId, actor, makeId, notes || 'Cancelled by Admin (DEMO)')
  }
  if (nextStatus === 'available' && target.quantityAvailable <= 0) {
    return { ok: false, error: 'Cannot mark a donation with 0 available units as available.' }
  }
  if (nextStatus === 'depleted' && target.quantityAvailable > 0) {
    return { ok: false, error: 'Cannot mark a donation with remaining available units as depleted.' }
  }

  return {
    ok: true,
    message: `DEMO only: updated status to ${nextStatus}. Nothing was sent to AWS.`,
    state: {
      ...state,
      donations: state.donations.map((d) =>
        d.id === donationId
          ? {
              ...d,
              status: nextStatus,
              notes: notes?.trim() ? notes.trim() : d.notes,
            }
          : d,
      ),
      activities: [
        {
          id: makeId('demo-act'),
          type: 'donation',
          title: `[DEMO] Donation status set to ${nextStatus}`,
          detail: `${target.itemLabel} (local sample update only).`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoAddShelterRequest(
  state: DemoMutationState,
  input: {
    shelterId: string
    category: ItemCategory
    quantityRequested: number
    urgency: Exclude<UrgencyLevel, 'fulfilled'>
    neededBy: string
    notes: string
  },
  actor: DemoActor,
  makeId: (prefix: string) => string,
): DemoOpResult {
  if (!hasAnyRole(actor, ['Admins', 'ShelterCoordinators'])) {
    return { ok: false, error: 'Unauthorized: only Shelter Coordinators or Admins can submit shelter requests.' }
  }
  if (!isDemoId(input.shelterId)) {
    return { ok: false, error: 'Demo requests can only target DEMO shelters.' }
  }
  const shelter = state.shelters.find((s) => s.id === input.shelterId)
  if (!shelter) {
    return { ok: false, error: 'DEMO shelter not found.' }
  }
  if (!hasAnyRole(actor, ['Admins']) && shelter.coordinatorScoped !== true) {
    return { ok: false, error: 'Unauthorized: Shelter Coordinators can only submit requests for assigned shelters.' }
  }
  if (!Number.isInteger(input.quantityRequested) || input.quantityRequested < 1 || input.quantityRequested > 1000) {
    return { ok: false, error: 'Requested quantity must be a whole number between 1 and 1,000.' }
  }
  if (!input.neededBy.trim() || !input.notes.trim()) {
    return { ok: false, error: 'Needed-by timeframe and notes are required.' }
  }

  const newReq: ShelterRequest = {
    id: makeId('demo-req'),
    shelterId: shelter.id,
    category: input.category,
    quantityRequested: input.quantityRequested,
    quantityFulfilled: 0,
    urgency: input.urgency,
    neededBy: input.neededBy.trim(),
    notes: input.notes.trim().includes('[DEMO]')
      ? input.notes.trim()
      : `[DEMO] ${input.notes.trim()}`,
    createdAt: 'Sample: Just now (DEMO)',
    isDemo: true,
  }

  return {
    ok: true,
    message: `DEMO only: created ${input.urgency} request for ${input.quantityRequested} ${input.category} at ${shelter.name}.`,
    state: {
      ...state,
      requests: [newReq, ...state.requests],
      activities: [
        {
          id: makeId('demo-act'),
          type: 'request',
          title: `[DEMO] ${input.urgency} request at ${shelter.name}`,
          detail: `${input.quantityRequested} ${input.category} requested (local sample data).`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoEditShelterRequest(
  state: DemoMutationState,
  input: {
    requestId: string
    category?: ItemCategory
    quantityRequested: number
    urgency: Exclude<UrgencyLevel, 'fulfilled'>
    neededBy: string
    notes: string
  },
  actor: DemoActor,
  makeId: (prefix: string) => string,
): DemoOpResult {
  if (!hasAnyRole(actor, ['Admins', 'ShelterCoordinators'])) {
    return { ok: false, error: 'Unauthorized: only Shelter Coordinators or Admins can edit shelter requests.' }
  }
  if (!isDemoId(input.requestId)) {
    return { ok: false, error: 'Refused to modify a non-DEMO record ID.' }
  }
  const existing = state.requests.find((r) => r.id === input.requestId)
  if (!existing) {
    return { ok: false, error: 'DEMO shelter request not found.' }
  }
  const shelter = state.shelters.find((s) => s.id === existing.shelterId)
  if (!hasAnyRole(actor, ['Admins']) && shelter?.coordinatorScoped !== true) {
    return { ok: false, error: 'Unauthorized: Shelter Coordinators can only edit requests for assigned shelters.' }
  }
  if (input.quantityRequested < existing.quantityFulfilled) {
    return {
      ok: false,
      error: `Requested units (${input.quantityRequested}) cannot be lower than already staged units (${existing.quantityFulfilled}).`,
    }
  }
  const nextCategory = existing.quantityFulfilled === 0 && input.category ? input.category : existing.category
  const nextUrgency: UrgencyLevel =
    input.quantityRequested <= existing.quantityFulfilled ? 'fulfilled' : input.urgency

  return {
    ok: true,
    message: `DEMO only: updated shelter request for ${shelter?.name ?? 'shelter'}.`,
    state: {
      ...state,
      requests: state.requests.map((r) =>
        r.id === input.requestId
          ? {
              ...r,
              category: nextCategory,
              quantityRequested: input.quantityRequested,
              urgency: nextUrgency,
              neededBy: input.neededBy.trim(),
              notes: input.notes.trim(),
            }
          : r,
      ),
      activities: [
        {
          id: makeId('demo-act'),
          type: 'request',
          title: `[DEMO] Updated request for ${nextCategory}`,
          detail: `${input.quantityRequested} units requested at ${shelter?.name ?? 'shelter'} (local only).`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoStageRecommendation(
  state: DemoMutationState,
  target: AllocationRecommendation,
  actor: DemoActor,
  makeId: (prefix: string) => string,
  trackingCode: string,
): DemoOpResult {
  if (!hasAnyRole(actor, ['Admins'])) {
    return { ok: false, error: 'Unauthorized: only Admins can stage allocations.' }
  }
  if (
    !isDemoId(target.requestId) ||
    !isDemoId(target.batchId) ||
    !isDemoId(target.centreId) ||
    !isDemoId(target.shelterId)
  ) {
    return { ok: false, error: 'Refused to stage allocation referencing non-DEMO IDs.' }
  }
  const batch = state.donations.find((b) => b.id === target.batchId)
  const req = state.requests.find((r) => r.id === target.requestId)
  if (!batch || !req) {
    return { ok: false, error: 'Matching DEMO donation or request was not found.' }
  }
  const batchStatus = deriveDonationStatus(batch)
  if (batchStatus !== 'available' && batchStatus !== 'allocated') {
    return { ok: false, error: `DEMO donation status "${batchStatus}" cannot be allocated.` }
  }
  if (target.recommendedUnits <= 0 || target.recommendedUnits > batch.quantityAvailable) {
    return { ok: false, error: 'Recommended units exceed available DEMO donation stock.' }
  }
  const remaining = Math.max(0, req.quantityRequested - req.quantityFulfilled)
  if (target.recommendedUnits > remaining) {
    return { ok: false, error: 'Recommended units exceed remaining DEMO request gap.' }
  }

  const deliveryId = makeId('demo-del')
  const allocationId = makeId('demo-alloc')
  const nextAvail = batch.quantityAvailable - target.recommendedUnits
  const nextFulfilled = req.quantityFulfilled + target.recommendedUnits

  const newAllocation: AllocationRecord = {
    id: allocationId,
    requestId: req.id,
    shelterId: target.shelterId,
    donationId: batch.id,
    centreId: target.centreId,
    category: target.category,
    recommendedUnits: target.recommendedUnits,
    distanceKm: target.distanceKm,
    priorityScore: target.priorityScore,
    urgencyWeight: target.scoreBreakdown.urgencyWeight,
    proximityScore: target.scoreBreakdown.proximityScore,
    inventoryFit: target.scoreBreakdown.inventoryFit,
    weatherExposure: target.scoreBreakdown.weatherExposure,
    rationale: `[DEMO] Staged locally as ${trackingCode}. ${target.rationale}`,
    status: 'approved',
    deliveryId,
    isDemo: true,
  }

  const newDelivery: DeliveryTask = {
    id: deliveryId,
    trackingCode,
    centreId: target.centreId,
    shelterId: target.shelterId,
    requestId: req.id,
    allocationId,
    donationId: batch.id,
    category: target.category,
    quantity: target.recommendedUnits,
    status: 'pending',
    distanceKm: target.distanceKm,
    scheduledWindow: 'DEMO sample window: Pending dispatch',
    updatedAt: 'Sample: Just now (DEMO)',
    notes: 'DEMO simulation — staged locally. No real-world delivery has occurred.',
    isDemo: true,
  }

  // Matches AWS invariant: centre.capacityUsed stays unchanged until delivery completion.
  return {
    ok: true,
    message: `DEMO only: staged ${target.recommendedUnits} ${target.category} units into pending delivery ${trackingCode}. Nothing was sent to AWS.`,
    state: {
      ...state,
      donations: state.donations.map((d) =>
        d.id === batch.id
          ? {
              ...d,
              quantityAvailable: nextAvail,
              status: nextAvail === 0 ? 'depleted' : 'allocated',
            }
          : d,
      ),
      requests: state.requests.map((r) =>
        r.id === req.id
          ? {
              ...r,
              quantityFulfilled: nextFulfilled,
              urgency: nextFulfilled >= r.quantityRequested ? 'fulfilled' : r.urgency,
            }
          : r,
      ),
      allocations: [newAllocation, ...state.allocations],
      deliveries: [newDelivery, ...state.deliveries],
      activities: [
        {
          id: makeId('demo-act'),
          type: 'allocation',
          title: `[DEMO] Staged ${target.recommendedUnits} ${target.category} (${trackingCode})`,
          detail: `Local sample allocation created; awaiting simulated volunteer dispatch.`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoAssignVolunteer(
  state: DemoMutationState,
  deliveryId: string,
  volunteerId: string,
  actor: DemoActor,
  makeId: (prefix: string) => string,
): DemoOpResult {
  if (!hasAnyRole(actor, ['Admins'])) {
    return { ok: false, error: 'Unauthorized: only Admins can assign volunteers.' }
  }
  if (!isDemoId(deliveryId) || !isDemoId(volunteerId)) {
    return { ok: false, error: 'Refused to modify non-DEMO record IDs.' }
  }
  const delivery = state.deliveries.find((d) => d.id === deliveryId)
  const volunteer = state.volunteers.find((v) => v.id === volunteerId)
  if (!delivery || delivery.status !== 'pending') {
    return { ok: false, error: 'Only pending DEMO deliveries can be assigned.' }
  }
  if (!volunteer || volunteer.availability !== 'available') {
    return { ok: false, error: 'Selected DEMO volunteer is not available.' }
  }
  if (delivery.quantity > volunteer.maxUnitsCapacity) {
    return {
      ok: false,
      error: `Selected volunteer capacity (${volunteer.maxUnitsCapacity}) is below delivery load (${delivery.quantity}).`,
    }
  }

  return {
    ok: true,
    message: `DEMO only: assigned ${volunteer.name} to ${delivery.trackingCode} (simulated only).`,
    state: {
      ...state,
      deliveries: state.deliveries.map((d) =>
        d.id === deliveryId
          ? {
              ...d,
              volunteerId,
              status: 'assigned',
              updatedAt: 'Sample: Just now (DEMO)',
              notes: `DEMO simulation — assigned to ${volunteer.name}. No real-world delivery has occurred.`,
            }
          : d,
      ),
      volunteers: state.volunteers.map((v) =>
        v.id === volunteerId
          ? { ...v, availability: 'on_delivery', activeDeliveryId: deliveryId }
          : v,
      ),
      activities: [
        {
          id: makeId('demo-act'),
          type: 'delivery',
          title: `[DEMO] ${delivery.trackingCode} assigned to ${volunteer.name}`,
          detail: `${delivery.quantity} ${delivery.category} (simulated dispatch only).`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoUnassignVolunteer(
  state: DemoMutationState,
  deliveryId: string,
  actor: DemoActor,
  makeId: (prefix: string) => string,
): DemoOpResult {
  if (!hasAnyRole(actor, ['Admins'])) {
    return { ok: false, error: 'Unauthorized: only Admins can unassign volunteers.' }
  }
  if (!isDemoId(deliveryId)) {
    return { ok: false, error: 'Refused to modify a non-DEMO record ID.' }
  }
  const delivery = state.deliveries.find((d) => d.id === deliveryId)
  if (!delivery || delivery.status !== 'assigned') {
    return { ok: false, error: 'Only assigned DEMO deliveries can be unassigned.' }
  }
  const priorVolunteerId = delivery.volunteerId

  return {
    ok: true,
    message: `DEMO only: unassigned ${delivery.trackingCode} back to pending dispatch.`,
    state: {
      ...state,
      deliveries: state.deliveries.map((d) =>
        d.id === deliveryId
          ? {
              ...d,
              volunteerId: undefined,
              status: 'pending',
              updatedAt: 'Sample: Just now (DEMO)',
              notes: 'DEMO simulation — returned to pending pickup queue.',
            }
          : d,
      ),
      volunteers: priorVolunteerId
        ? state.volunteers.map((v) =>
            v.id === priorVolunteerId
              ? { ...v, availability: 'available', activeDeliveryId: undefined }
              : v,
          )
        : state.volunteers,
      activities: [
        {
          id: makeId('demo-act'),
          type: 'delivery',
          title: `[DEMO] Unassigned ${delivery.trackingCode}`,
          detail: `Returned to pending sample queue (local only).`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoCompleteDelivery(
  state: DemoMutationState,
  deliveryId: string,
  actor: DemoActor,
  makeId: (prefix: string) => string,
): DemoOpResult {
  if (!isDemoId(deliveryId)) {
    return { ok: false, error: 'Refused to modify a non-DEMO record ID.' }
  }
  const delivery = state.deliveries.find((d) => d.id === deliveryId)
  if (!delivery || delivery.status !== 'assigned') {
    return { ok: false, error: 'Only assigned DEMO deliveries can be marked completed in simulation.' }
  }
  const isAdmin = hasAnyRole(actor, ['Admins'])
  const isAssignedVol =
    actor.groups.includes('Volunteers') && delivery.volunteerId === DEMO_VOLUNTEER_ID_REF
  if (!isAdmin && !isAssignedVol) {
    return { ok: false, error: 'Unauthorized: only Admins or the assigned Volunteer can simulate completion.' }
  }

  return {
    ok: true,
    message: `DEMO simulation: ${delivery.trackingCode} marked completed in local sample state only. No real-world delivery occurred and nothing was sent to AWS.`,
    state: {
      ...state,
      deliveries: state.deliveries.map((d) =>
        d.id === deliveryId
          ? {
              ...d,
              status: 'completed',
              updatedAt: 'Sample: Simulated complete (DEMO)',
              notes: 'DEMO simulation completed locally — no real-world winter-relief delivery occurred.',
            }
          : d,
      ),
      centres: state.centres.map((c) => {
        if (c.id !== delivery.centreId) return c
        const nextUsed = Math.max(0, c.capacityUsed - delivery.quantity)
        return {
          ...c,
          capacityUsed: nextUsed,
          status: centreStatus(nextUsed, c.capacityMax),
        }
      }),
      volunteers: delivery.volunteerId
        ? state.volunteers.map((v) =>
            v.id === delivery.volunteerId
              ? {
                  ...v,
                  availability: 'available',
                  completedDeliveries: v.completedDeliveries + 1,
                  activeDeliveryId: undefined,
                }
              : v,
          )
        : state.volunteers,
      activities: [
        {
          id: makeId('demo-act'),
          type: 'delivery',
          title: `[DEMO Simulation] ${delivery.trackingCode} marked delivered`,
          detail: `${delivery.quantity} ${delivery.category} — local simulation only; no real delivery occurred.`,
          timestampLabel: 'Sample: Just now',
          isDemo: true,
        },
        ...state.activities,
      ],
    },
  }
}

export function applyDemoVolunteerUpdate(
  state: DemoMutationState,
  input: {
    volunteerId: string
    availability: Exclude<VolunteerAvailability, 'on_delivery'>
    vehicleType?: Volunteer['vehicleType']
    maxUnitsCapacity?: number
  },
  actor: DemoActor,
): DemoOpResult {
  if (!isDemoId(input.volunteerId)) {
    return { ok: false, error: 'Refused to modify a non-DEMO record ID.' }
  }
  const isAdmin = hasAnyRole(actor, ['Admins'])
  const isSelfVolunteer =
    actor.groups.includes('Volunteers') && input.volunteerId === DEMO_VOLUNTEER_ID_REF
  if (!isAdmin && !isSelfVolunteer) {
    return { ok: false, error: 'Unauthorized: cannot update this DEMO volunteer profile.' }
  }
  const volunteer = state.volunteers.find((v) => v.id === input.volunteerId)
  if (!volunteer) {
    return { ok: false, error: 'DEMO volunteer profile not found.' }
  }
  if (volunteer.availability === 'on_delivery') {
    return { ok: false, error: 'Cannot change availability or vehicle while assigned to a delivery.' }
  }
  let nextVehicle = volunteer.vehicleType
  let nextCapacity = volunteer.maxUnitsCapacity
  if (isAdmin && input.vehicleType !== undefined) {
    if (!Object.hasOwn(DEMO_VEHICLE_LIMITS, input.vehicleType)) {
      return { ok: false, error: `Unsupported vehicle type: ${input.vehicleType}` }
    }
    nextVehicle = input.vehicleType
  }
  if (isAdmin && input.maxUnitsCapacity !== undefined) {
    const bounds = DEMO_VEHICLE_LIMITS[nextVehicle]
    if (
      !Number.isInteger(input.maxUnitsCapacity) ||
      input.maxUnitsCapacity < bounds.min ||
      input.maxUnitsCapacity > bounds.max
    ) {
      return {
        ok: false,
        error: `Capacity for ${nextVehicle} must be between ${bounds.min} and ${bounds.max} units.`,
      }
    }
    nextCapacity = input.maxUnitsCapacity
  }

  return {
    ok: true,
    message: `DEMO only: updated ${volunteer.name} (${nextVehicle}, max ${nextCapacity}, ${input.availability}).`,
    state: {
      ...state,
      volunteers: state.volunteers.map((v) =>
        v.id === input.volunteerId
          ? {
              ...v,
              availability: input.availability,
              vehicleType: nextVehicle,
              maxUnitsCapacity: nextCapacity,
            }
          : v,
      ),
    },
  }
}
