import { generateClient } from 'aws-amplify/api'
import type { Schema } from '../../amplify/data/resource'

import { throwApiErrors } from './apiErrors'

export const client = generateClient<Schema>()

async function collectPages<T>(
  loadPage: (nextToken?: string) => Promise<{
    items?: readonly (T | null)[] | null
    nextToken?: string | null
    errors?: readonly { message?: string }[]
  }>,
): Promise<T[]> {
  const items: T[] = []
  const seenIds = new Set<string>()
  const seenTokens = new Set<string>()
  let nextToken: string | undefined

  do {
    const page = await loadPage(nextToken)
    throwApiErrors(page.errors)
    for (const item of (page.items ?? []).filter((value): value is T => value !== null)) {
      const id = typeof item === 'object' && item !== null && 'id' in item && typeof item.id === 'string'
        ? item.id
        : undefined
      if (id && seenIds.has(id)) continue
      if (id) seenIds.add(id)
      items.push(item)
    }
    const next = page.nextToken ?? undefined
    if (next && (seenTokens.has(next) || next === nextToken)) {
      throw new Error('The AWS API returned a repeated pagination cursor.')
    }
    if (next) seenTokens.add(next)
    nextToken = next
  } while (nextToken)

  return items
}

// Explicit minimal selection sets omit Admin-only and cross-owner fields so
// AppSync field-level authorization never fails list queries for non-Admin roles.
const COLLECTION_CENTRE_SELECTION_SET = [
  'id',
  'name',
  'district',
  'address',
  'capacityUsed',
  'capacityMax',
  'operatingHours',
  'leadName',
  'status',
] as const

const SHELTER_SELECTION_SET = [
  'id',
  'name',
  'district',
  'address',
  'currentOccupancy',
  'bedCapacity',
  'overnightTempC',
  'contactName',
  'verifiedPartner',
  'ownershipVersion',
  'reassignmentInProgress',
  'lastReassignedAt',
] as const

const SHELTER_REQUEST_SELECTION_SET = [
  'id',
  'shelterId',
  'category',
  'quantityRequested',
  'quantityFulfilled',
  'urgency',
  'neededBy',
  'notes',
  'createdAtLabel',
] as const

const ALLOCATION_SELECTION_SET = [
  'id',
  'requestId',
  'shelterId',
  'donationId',
  'centreId',
  'category',
  'recommendedUnits',
  'distanceKm',
  'priorityScore',
  'urgencyWeight',
  'proximityScore',
  'inventoryFit',
  'weatherExposure',
  'rationale',
  'status',
  'deliveryId',
] as const

const MY_DONATION_SELECTION_SET = [
  'id',
  'donorUserId',
  'donorName',
  'donorDisplayLabel',
  'donorType',
  'category',
  'itemLabel',
  'quantityTotal',
  'quantityAvailable',
  'condition',
  'sizeSummary',
  'centreId',
  'loggedAt',
  'status',
  'unit',
  'dropoffDetails',
  'cancelledAt',
  'cancellationReason',
  'notes',
] as const

const VOLUNTEER_SELECTION_SET = [
  'id',
  'name',
  'zone',
  'vehicleType',
  'maxUnitsCapacity',
  'availability',
  'completedDeliveries',
  'phoneMasked',
  'activeDeliveryId',
] as const

const DELIVERY_SELECTION_SET = [
  'id',
  'trackingCode',
  'centreId',
  'shelterId',
  'requestId',
  'allocationId',
  'category',
  'quantity',
  'volunteerId',
  'status',
  'distanceKm',
  'scheduledWindow',
  'updatedAtLabel',
  'notes',
] as const

export async function listOperationalCentres() {
  return collectPages(async (nextToken) => {
    const { data, errors, nextToken: cursor } = await client.models.CollectionCentre.list({
      limit: 100,
      nextToken,
      selectionSet: COLLECTION_CENTRE_SELECTION_SET,
    })
    return { items: data, errors, nextToken: cursor }
  })
}

export interface RegisterDonationInput {
  donorName: string
  donorType: 'Individual' | 'Corporate' | 'CommunityDrive'
  category: string
  itemLabel: string
  quantityTotal: number
  condition: 'New' | 'LikeNew' | 'InspectedGood'
  sizeSummary: string
  centreId: string
  notes?: string
  unit?: string
  dropoffDetails?: string
}

export async function registerOperationalDonation(
  input: RegisterDonationInput,
) {
  const { data, errors } = await client.mutations.registerDonation({
    donorName: input.donorName,
    donorType: input.donorType,
    category: input.category,
    itemLabel: input.itemLabel,
    quantityTotal: input.quantityTotal,
    condition: input.condition,
    sizeSummary: input.sizeSummary,
    centreId: input.centreId,
    notes: input.notes,
    unit: input.unit,
    dropoffDetails: input.dropoffDetails,
  })

  if (errors?.length) {
    throw new Error(
      errors.map((error) => error.message).join('; '),
    )
  }

  if (!data?.success) {
    throw new Error(data?.message || 'Donation registration failed.')
  }

  return data
}

export async function listAuthorizedShelters() {
  return collectPages(async (nextToken) => {
    const { data, errors, nextToken: cursor } = await client.models.Shelter.list({
      limit: 100,
      nextToken,
      selectionSet: SHELTER_SELECTION_SET,
    })
    return { items: data, errors, nextToken: cursor }
  })
}

export async function listAuthorizedShelterRequests() {
  return collectPages(async (nextToken) => {
    const { data, errors, nextToken: cursor } = await client.models.ShelterRequest.list({
      limit: 100,
      nextToken,
      selectionSet: SHELTER_REQUEST_SELECTION_SET,
    })
    return { items: data, errors, nextToken: cursor }
  })
}

export async function listAuthorizedAllocations() {
  return collectPages(async (nextToken) => {
    const { data, errors, nextToken: cursor } = await client.models.Allocation.list({
      limit: 100,
      nextToken,
      selectionSet: ALLOCATION_SELECTION_SET,
    })
    return { items: data, errors, nextToken: cursor }
  })
}

export async function submitOperationalShelterRequest(input: {
  shelterId: string
  category: string
  quantityRequested: number
  urgency: 'critical' | 'high' | 'moderate'
  neededBy: string
  notes: string
}) {
  const { data, errors } = await client.mutations.submitShelterRequest(input)
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Shelter request failed.')
  return data
}

export async function editOperationalShelterRequest(input: {
  requestId: string
  category?: string
  quantityRequested?: number
  urgency?: 'critical' | 'high' | 'moderate'
  neededBy?: string
  notes?: string
}) {
  const { data, errors } = await client.mutations.editShelterRequest(input)
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Shelter request update failed.')
  return data
}

export async function listOperationalDonations(input: {
  centreId?: string
  category?: string
  onlyAvailable?: boolean
  limit?: number
  nextToken?: string
} = {}) {
  const { data, errors } = await client.queries.listOperationalDonations(input)
  throwApiErrors(errors)
  if (!data || !Array.isArray(data.items)) {
    throw new Error('AWS returned a malformed donation inventory response (expected an items array).')
  }
  return data
}

export async function listAllOperationalDonations(input: {
  centreId?: string
  category?: string
  onlyAvailable?: boolean
} = {}) {
  return collectPages(async (nextToken) => {
    const data = await listOperationalDonations({ ...input, limit: 100, nextToken })
    return { items: data?.items, nextToken: data?.nextToken }
  })
}

export async function listMyDonations() {
  return collectPages(async (nextToken) => {
    const { data, errors, nextToken: cursor } = await client.models.Donation.list({
      limit: 100,
      nextToken,
      selectionSet: MY_DONATION_SELECTION_SET,
    })
    return { items: data, errors, nextToken: cursor }
  })
}

export async function getAllocationRecommendations(shelterId?: string) {
  const { data, errors } = await client.queries.generateAllocationRecommendations({ shelterId })
  throwApiErrors(errors)
  return data ?? []
}

export async function stageOperationalAllocation(input: {
  requestId: string
  donationId: string
  units?: number
}) {
  const { data, errors } = await client.mutations.stageAllocation(input)
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Allocation staging failed.')
  return data
}

export async function listAuthorizedVolunteers() {
  return collectPages(async (nextToken) => {
    const { data, errors, nextToken: cursor } = await client.models.Volunteer.list({
      limit: 100,
      nextToken,
      selectionSet: VOLUNTEER_SELECTION_SET,
    })
    return { items: data, errors, nextToken: cursor }
  })
}

export async function listAuthorizedDeliveries() {
  return collectPages(async (nextToken) => {
    const { data, errors, nextToken: cursor } = await client.models.Delivery.list({
      limit: 100,
      nextToken,
      selectionSet: DELIVERY_SELECTION_SET,
    })
    return { items: data, errors, nextToken: cursor }
  })
}

export async function assignOperationalDelivery(deliveryId: string, volunteerId: string) {
  const { data, errors } = await client.mutations.assignVolunteerToDelivery({ deliveryId, volunteerId })
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Delivery assignment failed.')
  return data
}

export async function completeOperationalDelivery(deliveryId: string) {
  const { data, errors } = await client.mutations.completeDelivery({ deliveryId })
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Delivery completion failed.')
  return data
}

export async function unassignOperationalDelivery(deliveryId: string, reason?: string) {
  const { data, errors } = await client.mutations.unassignDeliveryVolunteer({ deliveryId, reason })
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Volunteer unassignment failed.')
  return data
}

export async function setOperationalVolunteerAvailability(input: {
  volunteerId: string
  availability: 'available' | 'on_delivery' | 'off_duty'
  vehicleType?: 'CargoVan' | 'Hatchback' | 'SUV' | 'ECargoBike'
  maxUnitsCapacity?: number
}) {
  const { data, errors } = await client.mutations.setVolunteerAvailability(input)
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Volunteer update failed.')
  return data
}

export async function getMyAssignedDeliveryManifest(deliveryId: string) {
  const { data, errors } = await client.queries.getMyAssignedDeliveryManifest({ deliveryId })
  throwApiErrors(errors)
  if (!data) throw new Error('Delivery manifest could not be loaded.')
  return data
}

export async function reassignShelterCoordinator(input: {
  shelterId: string
  newCoordinatorUserId?: string | null
  forceTakeover?: boolean
}) {
  const { data, errors } = await client.mutations.reassignShelterCoordinator({
    shelterId: input.shelterId,
    newCoordinatorUserId: input.newCoordinatorUserId ?? undefined,
    forceTakeover: input.forceTakeover,
  })
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Coordinator reassignment failed.')
  return data
}

export async function listOperationalActivity(input: {
  type?: 'donation' | 'request' | 'allocation' | 'delivery'
  limit?: number
  nextToken?: string
} = {}) {
  const { data, errors } = await client.queries.listActivityFeed(input)
  throwApiErrors(errors)
  return data
}

export async function submitRoleApplication(input: {
  applicationType: 'Volunteer' | 'ShelterCoordinator'
  applicantName: string
  phone: string
  address: string
  city: string
  district: string
  availability?: string
  preferredActivities?: string
  skillsAndExperience?: string
  emergencyContact?: string
  shelterName?: string
  organizationType?: string
  shelterCapacity?: number
  residentsSupported?: number
  contactPerson?: string
  registrationReference?: string
  additionalInformation?: string
}) {
  const { data, errors } = await client.mutations.submitRoleApplication(input)
  throwApiErrors(errors)
  if (!data) throw new Error('The application was not returned by AWS. Please retry.')
  return data
}

export async function listMyRoleApplications() {
  return collectPages(async (nextToken) => {
    const { data, errors } = await client.queries.listMyRoleApplications({ limit: 100, nextToken })
    throwApiErrors(errors)
    return { items: data?.items, nextToken: data?.nextToken }
  })
}

export async function listRoleApplications(input: {
  applicationType?: 'Volunteer' | 'ShelterCoordinator'
  status?: 'Pending' | 'UnderReview' | 'Approved' | 'Rejected'
} = {}) {
  return collectPages(async (nextToken) => {
    const { data, errors } = await client.queries.adminListRoleApplications({ ...input, limit: 100, nextToken })
    throwApiErrors(errors)
    return { items: data?.items, nextToken: data?.nextToken }
  })
}

export async function reviewRoleApplication(input: {
  applicationId: string
  decision: 'UnderReview' | 'Approve' | 'Reject'
  remarks?: string
  rejectionReason?: string
}) {
  const { data, errors } = await client.mutations.reviewRoleApplication(input)
  throwApiErrors(errors)
  if (!data) throw new Error('AWS did not return the reviewed application.')
  return data
}

export type DonationStatusValue =
  | 'registered'
  | 'inspected'
  | 'available'
  | 'allocated'
  | 'depleted'
  | 'cancelled'

export async function cancelMyDonation(donationId: string, reason?: string) {
  const { data, errors } = await client.mutations.cancelMyDonation({ donationId, reason })
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Donation cancellation failed.')
  return data
}

export async function adminUpdateDonationStatus(input: {
  donationId: string
  status: DonationStatusValue
  notes?: string
}) {
  const { data, errors } = await client.mutations.adminUpdateDonationStatus(input)
  throwApiErrors(errors)
  if (!data?.success) throw new Error(data?.message || 'Donation status update failed.')
  return data
}

export async function getMyProfile() {
  const { data, errors } = await client.queries.getMyProfile()
  throwApiErrors(errors)
  if (!data) throw new Error('User profile could not be loaded.')
  return data
}

export async function updateMyProfile(input: {
  displayName: string
  phoneMasked?: string
}) {
  const { data, errors } = await client.mutations.updateMyProfile(input)
  throwApiErrors(errors)
  if (!data) throw new Error('User profile update did not return a record.')
  return data
}

export async function syncMyVerifiedEmail() {
  const { data, errors } = await client.mutations.syncMyVerifiedEmail()
  throwApiErrors(errors)
  if (!data) throw new Error('Verified email sync did not return a profile.')
  return data
}

export async function adminListUsers(role?: string) {
  const { data, errors } = await client.queries.adminListUsers({ role })
  throwApiErrors(errors)
  return data ?? []
}

export async function adminSetUserActiveStatus(userId: string, isActive: boolean) {
  const { data, errors } = await client.mutations.adminSetUserActiveStatus({ userId, isActive })
  throwApiErrors(errors)
  if (!data) throw new Error('User status update did not return a record.')
  return data
}

export type SupportCategoryValue =
  | 'general'
  | 'donation'
  | 'role_access'
  | 'shelter'
  | 'delivery'
  | 'account'

export type SupportStatusValue =
  | 'Open'
  | 'InProgress'
  | 'WaitingForUser'
  | 'Resolved'
  | 'Closed'

export async function createSupportRequest(input: {
  category: SupportCategoryValue
  subject: string
  message: string
  clientRequestId?: string
}) {
  const { data, errors } = await client.mutations.createSupportRequest(input)
  throwApiErrors(errors)
  if (!data) throw new Error('Support request did not return a record.')
  return data
}

export async function listMySupportRequests(input: {
  status?: SupportStatusValue
  category?: SupportCategoryValue
  limit?: number
  nextToken?: string
} = {}) {
  return collectPages(async (nextToken) => {
    const { data, errors } = await client.queries.listMySupportRequests({
      ...input,
      limit: input.limit ?? 50,
      nextToken,
    })
    throwApiErrors(errors)
    return { items: data?.items, nextToken: data?.nextToken }
  })
}

export async function adminListSupportRequests(input: {
  status?: SupportStatusValue
  category?: SupportCategoryValue
  limit?: number
  nextToken?: string
} = {}) {
  return collectPages(async (nextToken) => {
    const { data, errors } = await client.queries.adminListSupportRequests({
      ...input,
      limit: input.limit ?? 50,
      nextToken,
    })
    throwApiErrors(errors)
    return { items: data?.items, nextToken: data?.nextToken }
  })
}

export async function getSupportConversation(ticketId: string) {
  const { data, errors } = await client.queries.getSupportConversation({ ticketId })
  throwApiErrors(errors)
  if (!data) throw new Error('Support conversation could not be loaded.')
  return data
}

export async function replySupportRequest(input: {
  ticketId: string
  message: string
  clientMessageId?: string
}) {
  const { data, errors } = await client.mutations.replySupportRequest(input)
  throwApiErrors(errors)
  if (!data) throw new Error('Reply could not be saved.')
  return data
}

export async function adminUpdateSupportStatus(input: {
  ticketId: string
  status: SupportStatusValue
  assignedAdminUserId?: string | null
}) {
  const { data, errors } = await client.mutations.adminUpdateSupportStatus(input)
  throwApiErrors(errors)
  if (!data) throw new Error('Support status update failed.')
  return data
}

export async function listMyNotifications(input: {
  limit?: number
  nextToken?: string
} = {}) {
  const { data, errors } = await client.queries.listMyNotifications({
    limit: input.limit ?? 30,
    nextToken: input.nextToken,
  })
  throwApiErrors(errors)
  if (!data) throw new Error('Notifications could not be loaded.')
  return data
}

export async function markNotificationRead(notificationId: string) {
  const { data, errors } = await client.mutations.markNotificationRead({ notificationId })
  throwApiErrors(errors)
  if (!data) throw new Error('Notification update failed.')
  return data
}

export async function markAllNotificationsRead() {
  const { data, errors } = await client.mutations.markAllNotificationsRead()
  throwApiErrors(errors)
  if (!data) throw new Error('Notifications update failed.')
  return data
}

export async function adminCreateAnnouncement(input: {
  recipientUserId: string
  title: string
  message: string
  linkPath?: string
}) {
  const { data, errors } = await client.mutations.adminCreateAnnouncement(input)
  throwApiErrors(errors)
  if (!data) throw new Error('Announcement creation failed.')
  return data
}
