export type ItemCategory =
  | 'Winter Coats'
  | 'Thermal Blankets'
  | 'Thermal Innerwear'
  | 'Sleeping Bags'
  | 'Gloves & Knitwear'
  | 'Heating Kits'

export type ItemCondition = 'New' | 'Like New' | 'Inspected Good'

export type UrgencyLevel = 'critical' | 'high' | 'moderate' | 'fulfilled'

export type DeliveryStatus = 'pending' | 'assigned' | 'completed'

export type VolunteerAvailability = 'available' | 'on_delivery' | 'off_duty'

export type DataViewMode = 'normal' | 'loading' | 'empty' | 'error'

export type AnalyticsTimeframe = '7d' | '30d' | 'season'

export type DonationStatus =
  | 'registered'
  | 'inspected'
  | 'available'
  | 'allocated'
  | 'depleted'
  | 'cancelled'

export interface CollectionCentre {
  id: string
  name: string
  district: string
  address: string
  capacityUsed: number
  capacityMax: number
  operatingHours: string
  leadName: string
  status: 'open' | 'near_capacity'
  isDemo?: boolean
}

export interface DonationBatch {
  id: string
  donorUserId?: string
  donorName: string
  donorDisplayLabel?: string
  donorType: 'Individual' | 'Corporate' | 'Community Drive'
  category: ItemCategory
  itemLabel: string
  quantityTotal: number
  quantityAvailable: number
  unit?: string
  condition: ItemCondition
  sizeSummary: string
  centreId: string
  loggedAt: string
  status?: DonationStatus
  dropoffDetails?: string
  cancelledAt?: string
  cancellationReason?: string
  notes?: string
  isDemo?: boolean
}

export interface Shelter {
  id: string
  name: string
  district: string
  address: string
  currentOccupancy: number
  bedCapacity: number
  overnightTempC: number
  contactName: string
  verifiedPartner: boolean
  coordinatorScoped?: boolean
  isDemo?: boolean
}

export interface ShelterRequest {
  id: string
  shelterId: string
  category: ItemCategory
  quantityRequested: number
  quantityFulfilled: number
  urgency: UrgencyLevel
  neededBy: string
  notes: string
  createdAt: string
  isDemo?: boolean
}

export interface Volunteer {
  id: string
  name: string
  zone: string
  vehicleType: 'Cargo Van' | 'Hatchback' | 'SUV' | 'E-Cargo Bike'
  maxUnitsCapacity: number
  availability: VolunteerAvailability
  completedDeliveries: number
  phoneMasked: string
  activeDeliveryId?: string
  isDemo?: boolean
}

export interface DeliveryTask {
  id: string
  trackingCode: string
  centreId: string
  shelterId: string
  requestId?: string
  allocationId?: string
  donationId?: string
  category: ItemCategory
  quantity: number
  volunteerId?: string
  status: DeliveryStatus
  distanceKm: number
  scheduledWindow: string
  updatedAt: string
  notes?: string
  isDemo?: boolean
}

export interface ActivityEvent {
  id: string
  type: 'donation' | 'request' | 'allocation' | 'delivery'
  title: string
  detail: string
  timestampLabel: string
  isDemo?: boolean
}

export interface ScoreBreakdown {
  urgencyWeight: number
  proximityScore: number
  inventoryFit: number
  weatherExposure: number
}

export interface AllocationRecommendation {
  id: string
  requestId: string
  shelterId: string
  batchId: string
  centreId: string
  category: ItemCategory
  recommendedUnits: number
  distanceKm: number
  priorityScore: number
  scoreBreakdown: ScoreBreakdown
  rationale: string
  status: 'suggested' | 'approved' | 'dismissed'
  isDemo?: boolean
}

export interface AllocationRecord {
  id: string
  requestId: string
  shelterId: string
  donationId: string
  centreId: string
  category: ItemCategory
  recommendedUnits: number
  distanceKm: number
  priorityScore: number
  urgencyWeight: number
  proximityScore: number
  inventoryFit: number
  weatherExposure: number
  rationale: string
  status: 'suggested' | 'approved' | 'dismissed'
  deliveryId?: string
  isDemo?: boolean
}

export interface WeeklyFlowPoint {
  label: string
  donated: number
  delivered: number
}

export interface DistrictImpactRow {
  district: string
  sheltersServed: number
  unitsDelivered: number
  fulfillmentRate: number
  estimatedPeopleWarm: number
}

export interface AnalyticsSnapshot {
  timeframe: AnalyticsTimeframe
  label: string
  totalDonatedUnits: number
  totalDeliveredUnits: number
  avgTurnaroundHours: number
  peopleSupportedEstimate: number
  fulfillmentRatePercent: number
  flowSeries: WeeklyFlowPoint[]
  districtBreakdown: DistrictImpactRow[]
}
