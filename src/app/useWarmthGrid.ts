import { createContext, useContext } from 'react'
import type {
  ActivityEvent,
  AllocationRecommendation,
  AllocationRecord,
  CollectionCentre,
  DataViewMode,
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
import type { DataSourceMode } from './demoMode'

export interface NewDonationInput {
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

export interface NewShelterRequestInput {
  shelterId: string
  category: ItemCategory
  quantityRequested: number
  urgency: Exclude<UrgencyLevel, 'fulfilled'>
  neededBy: string
  notes: string
}

export interface EditShelterRequestInput {
  requestId: string
  category?: ItemCategory
  quantityRequested: number
  urgency: Exclude<UrgencyLevel, 'fulfilled'>
  neededBy: string
  notes: string
}

export interface DemoActionOutcome {
  ok: boolean
  message: string
}

export interface WarmthGridContextValue {
  // Data source mode isolation ('live' by default; 'demo' strictly in-memory)
  dataSourceMode: DataSourceMode
  isDemoDataMode: boolean
  isDevAuthBypassDemo: boolean
  dataSourceVersion: number
  demoDataLoaded: boolean
  setDataSourceMode: (mode: DataSourceMode) => void

  // Isolated DEMO data (empty whenever dataSourceMode === 'live')
  centres: CollectionCentre[]
  donations: DonationBatch[]
  shelters: Shelter[]
  requests: ShelterRequest[]
  volunteers: Volunteer[]
  deliveries: DeliveryTask[]
  allocations: AllocationRecord[]
  activities: ActivityEvent[]
  recommendations: AllocationRecommendation[]

  // Operational AWS data (empty whenever dataSourceMode === 'demo')
  operationalCentres: CollectionCentre[]
  operationalCentresLoading: boolean
  operationalCentresError: string | null

  // Application state
  dataViewMode: DataViewMode
  setDataViewMode: (mode: DataViewMode) => void

  // Local DEMO-only operations (never touch AWS)
  addDonation: (input: NewDonationInput) => DemoActionOutcome
  cancelDemoDonation: (donationId: string, reason?: string) => DemoActionOutcome
  updateDemoDonationStatus: (
    donationId: string,
    status: DonationStatus,
    notes?: string,
  ) => DemoActionOutcome
  addShelterRequest: (input: NewShelterRequestInput) => DemoActionOutcome
  editDemoShelterRequest: (input: EditShelterRequestInput) => DemoActionOutcome
  approveRecommendation: (recId: string) => DemoActionOutcome
  dismissRecommendation: (recId: string) => DemoActionOutcome
  restoreDismissedRecommendations: () => DemoActionOutcome
  assignVolunteerToDelivery: (
    deliveryId: string,
    volunteerId: string,
  ) => boolean
  unassignDemoDelivery: (deliveryId: string) => DemoActionOutcome
  updateDemoVolunteer: (input: {
    volunteerId: string
    availability: Exclude<VolunteerAvailability, 'on_delivery'>
    vehicleType?: Volunteer['vehicleType']
    maxUnitsCapacity?: number
  }) => DemoActionOutcome
  completeDelivery: (deliveryId: string) => DemoActionOutcome
  resetDemoState: () => void
}

export const WarmthGridContext = createContext<WarmthGridContextValue | null>(
  null,
)

export function useWarmthGrid(): WarmthGridContextValue {
  const ctx = useContext(WarmthGridContext)

  if (!ctx) {
    throw new Error(
      'useWarmthGrid must be used within a WarmthGridProvider',
    )
  }

  return ctx
}
