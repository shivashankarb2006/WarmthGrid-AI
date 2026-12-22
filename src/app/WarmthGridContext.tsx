import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import type {
  ActivityEvent,
  AllocationRecord,
  CollectionCentre,
  DataViewMode,
  DeliveryTask,
  DonationBatch,
  DonationStatus,
  Shelter,
  ShelterRequest,
  Volunteer,
  VolunteerAvailability,
} from '../types/domain'

import { buildDemoRecommendations } from '../utils/allocationEngine'
import {
  applyDemoAddDonation,
  applyDemoAddShelterRequest,
  applyDemoAssignVolunteer,
  applyDemoCancelDonation,
  applyDemoCompleteDelivery,
  applyDemoEditShelterRequest,
  applyDemoStageRecommendation,
  applyDemoUnassignVolunteer,
  applyDemoUpdateDonationStatus,
  applyDemoVolunteerUpdate,
  type DemoActor,
  type DemoMutationState,
} from '../utils/demoOperations'
import { useAuth } from './useAuth'
import { listOperationalCentres } from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'
import {
  getStoredDataSourceMode,
  isLocalDemoMode,
  setLocalDemoMode,
  setStoredDataSourceMode,
  type DataSourceMode,
} from './demoMode'

import {
  WarmthGridContext,
  type DemoActionOutcome,
  type EditShelterRequestInput,
  type NewDonationInput,
  type NewShelterRequestInput,
  type WarmthGridContextValue,
} from './useWarmthGrid'

export function WarmthGridProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth()
  const isDevAuthBypassDemo = isLocalDemoMode()

  const [dataSourceMode, setDataSourceModeState] = useState<DataSourceMode>(
    () => getStoredDataSourceMode(),
  )
  const [dataSourceVersion, setDataSourceVersion] = useState(0)
  const isDemoDataMode = isDevAuthBypassDemo || dataSourceMode === 'demo'

  const [centres, setCentres] = useState<CollectionCentre[]>([])
  const [donations, setDonations] = useState<DonationBatch[]>([])
  const [shelters, setShelters] = useState<Shelter[]>([])
  const [requests, setRequests] = useState<ShelterRequest[]>([])
  const [volunteers, setVolunteers] = useState<Volunteer[]>([])
  const [deliveries, setDeliveries] = useState<DeliveryTask[]>([])
  const [allocations, setAllocations] = useState<AllocationRecord[]>([])
  const [activities, setActivities] = useState<ActivityEvent[]>([])
  const [demoDataLoaded, setDemoDataLoaded] = useState(false)

  const [operationalCentres, setOperationalCentres] = useState<
    CollectionCentre[]
  >([])
  const [operationalCentresLoading, setOperationalCentresLoading] =
    useState(false)
  const [operationalCentresError, setOperationalCentresError] = useState<
    string | null
  >(null)

  const [recDecisions, setRecDecisions] = useState<
    Record<string, 'approved' | 'dismissed'>
  >({})

  const [dataViewMode, setDataViewMode] = useState<DataViewMode>('normal')

  const seqRef = useRef(1)
  const trackingSeqRef = useRef(200)
  const processedRecsRef = useRef<Set<string>>(new Set())
  const assignedDeliveriesRef = useRef<Set<string>>(new Set())
  const completedDeliveriesRef = useRef<Set<string>>(new Set())
  const busyVolunteersRef = useRef<Set<string>>(new Set())
  const lastUserIdRef = useRef<string | null | undefined>(undefined)

  const makeDemoId = useCallback((prefix: string): string => {
    const seq = seqRef.current++
    return `${prefix}-${Date.now()}-${seq}`
  }, [])

  const clearDemoCollections = useCallback(() => {
    processedRecsRef.current = new Set()
    assignedDeliveriesRef.current = new Set()
    completedDeliveriesRef.current = new Set()
    busyVolunteersRef.current = new Set()
    setCentres([])
    setDonations([])
    setShelters([])
    setRequests([])
    setVolunteers([])
    setDeliveries([])
    setAllocations([])
    setActivities([])
    setRecDecisions({})
    setDemoDataLoaded(false)
    setDataViewMode('normal')
  }, [])

  const applySnapshot = useCallback((snapshot: DemoMutationState) => {
    processedRecsRef.current = new Set()
    assignedDeliveriesRef.current = new Set(
      snapshot.deliveries.filter((d) => d.status !== 'pending').map((d) => d.id),
    )
    completedDeliveriesRef.current = new Set(
      snapshot.deliveries.filter((d) => d.status === 'completed').map((d) => d.id),
    )
    busyVolunteersRef.current = new Set(
      snapshot.volunteers.filter((v) => v.availability !== 'available').map((v) => v.id),
    )
    setCentres(snapshot.centres)
    setDonations(snapshot.donations)
    setShelters(snapshot.shelters)
    setRequests(snapshot.requests)
    setVolunteers(snapshot.volunteers)
    setDeliveries(snapshot.deliveries)
    setAllocations(snapshot.allocations)
    setActivities(snapshot.activities)
    setRecDecisions({})
    setDataViewMode('normal')
    setDemoDataLoaded(true)
  }, [])

  const applyDemoMutationResult = useCallback((next: DemoMutationState) => {
    assignedDeliveriesRef.current = new Set(
      next.deliveries.filter((d) => d.status !== 'pending').map((d) => d.id),
    )
    completedDeliveriesRef.current = new Set(
      next.deliveries.filter((d) => d.status === 'completed').map((d) => d.id),
    )
    busyVolunteersRef.current = new Set(
      next.volunteers.filter((v) => v.availability !== 'available').map((v) => v.id),
    )
    setCentres(next.centres)
    setDonations(next.donations)
    setShelters(next.shelters)
    setRequests(next.requests)
    setVolunteers(next.volunteers)
    setDeliveries(next.deliveries)
    setAllocations(next.allocations)
    setActivities(next.activities)
  }, [])

  const actor = useMemo<DemoActor>(
    () => ({
      groups: user?.groups ?? [],
      isDevBypassPreview: isDevAuthBypassDemo && !user,
    }),
    [user, isDevAuthBypassDemo],
  )

  const currentDemoState = useMemo<DemoMutationState>(
    () => ({
      centres,
      donations,
      shelters,
      requests,
      volunteers,
      deliveries,
      allocations,
      activities,
    }),
    [
      centres,
      donations,
      shelters,
      requests,
      volunteers,
      deliveries,
      allocations,
      activities,
    ],
  )

  const setDataSourceMode = useCallback(
    (nextMode: DataSourceMode) => {
      if (nextMode === 'live' && isDevAuthBypassDemo) {
        clearDemoCollections()
        setStoredDataSourceMode('live')
        setLocalDemoMode(false)
        return
      }

      setStoredDataSourceMode(nextMode)
      setDataSourceVersion((v) => v + 1)
      if (nextMode === 'demo') {
        // Immediately purge live AWS state so zero live records appear in Demo Mode.
        setOperationalCentres([])
        setOperationalCentresError(null)
        setOperationalCentresLoading(false)
        clearDemoCollections()
        setDataSourceModeState('demo')
      } else {
        // Immediately purge all demo records before live AWS queries execute.
        clearDemoCollections()
        setOperationalCentres([])
        setOperationalCentresError(null)
        setDataSourceModeState('live')
      }
    },
    [isDevAuthBypassDemo, clearDemoCollections],
  )

  // Reset to Live AWS Mode and clear any in-memory demo mutations whenever
  // the signed-in Cognito account changes or signs out (never leaks across users).
  useEffect(() => {
    if (authLoading || isDevAuthBypassDemo) return
    const nextUserId = user?.id ?? null
    if (
      lastUserIdRef.current !== undefined &&
      lastUserIdRef.current !== nextUserId
    ) {
      setStoredDataSourceMode('live')
      clearDemoCollections()
      setOperationalCentres([])
      setOperationalCentresError(null)
      setOperationalCentresLoading(false)
      setDataSourceModeState('live')
      setDataSourceVersion((v) => v + 1)
    }
    lastUserIdRef.current = nextUserId
  }, [user?.id, authLoading, isDevAuthBypassDemo, clearDemoCollections])

  // Lazily load sample records ONLY when Demo Data Mode is active.
  // In Live AWS Mode, demo collections remain empty and demoData.ts is not even fetched.
  useEffect(() => {
    let cancelled = false
    if (!isDemoDataMode || (!isDevAuthBypassDemo && (authLoading || !user))) {
      void Promise.resolve().then(() => {
        if (!cancelled) clearDemoCollections()
      })
      return () => {
        cancelled = true
      }
    }

    void Promise.resolve()
      .then(() => {
        if (cancelled) return null
        setDemoDataLoaded(false)
        return import('../data/demoData')
      })
      .then((mod) => {
        if (!mod || cancelled) return
        applySnapshot(mod.cloneDemoSnapshot())
      })
    return () => {
      cancelled = true
    }
  }, [
    isDemoDataMode,
    isDevAuthBypassDemo,
    authLoading,
    user,
    dataSourceVersion,
    applySnapshot,
    clearDemoCollections,
  ])

  // Load real collection centres from AWS ONLY in Live AWS Mode after authentication.
  useEffect(() => {
    let cancelled = false

    const loadCentres = async () => {
      if (authLoading) return

      if (isDemoDataMode) {
        setOperationalCentres([])
        setOperationalCentresError(null)
        setOperationalCentresLoading(false)
        return
      }

      if (!user) {
        setOperationalCentres([])
        setOperationalCentresError(null)
        setOperationalCentresLoading(false)
        return
      }

      setOperationalCentresLoading(true)
      setOperationalCentresError(null)

      try {
        const data = await listOperationalCentres()

        if (cancelled) return

        setOperationalCentres(
          (data ?? []) as unknown as CollectionCentre[],
        )
      } catch (error) {
        if (cancelled) return

        setOperationalCentresError(
          toUserFacingError(
            error,
            'Unable to load operational collection centres.',
          ),
        )
        setOperationalCentres([])
        console.error('Operational centres loading failed:', error)
      } finally {
        if (!cancelled) {
          setOperationalCentresLoading(false)
        }
      }
    }

    const handleCentresChanged = () => {
      if (!isDemoDataMode) {
        void loadCentres()
      }
    }
    window.addEventListener('warmthgrid:refresh-centres', handleCentresChanged)

    void loadCentres()

    return () => {
      cancelled = true
      window.removeEventListener('warmthgrid:refresh-centres', handleCentresChanged)
    }
  }, [user, authLoading, isDemoDataMode, dataSourceVersion])

  const recommendations = useMemo(
    () =>
      isDemoDataMode && demoDataLoaded
        ? buildDemoRecommendations(
            requests,
            donations,
            shelters,
            centres,
            recDecisions,
          )
        : [],
    [isDemoDataMode, demoDataLoaded, requests, donations, shelters, centres, recDecisions],
  )

  const addDonation = useCallback(
    (input: NewDonationInput): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const result = applyDemoAddDonation(currentDemoState, input, actor, makeDemoId)
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const cancelDemoDonation = useCallback(
    (donationId: string, reason?: string): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const result = applyDemoCancelDonation(
        currentDemoState,
        donationId,
        actor,
        makeDemoId,
        reason,
      )
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const updateDemoDonationStatus = useCallback(
    (
      donationId: string,
      status: DonationStatus,
      notes?: string,
    ): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const result = applyDemoUpdateDonationStatus(
        currentDemoState,
        donationId,
        status,
        actor,
        makeDemoId,
        notes,
      )
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const addShelterRequest = useCallback(
    (input: NewShelterRequestInput): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const result = applyDemoAddShelterRequest(currentDemoState, input, actor, makeDemoId)
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const editDemoShelterRequest = useCallback(
    (input: EditShelterRequestInput): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const result = applyDemoEditShelterRequest(currentDemoState, input, actor, makeDemoId)
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const approveRecommendation = useCallback(
    (recId: string): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      if (processedRecsRef.current.has(recId)) {
        return { ok: false, message: 'This DEMO recommendation has already been processed.' }
      }
      const target = recommendations.find((r) => r.id === recId)
      if (!target || target.status !== 'suggested') {
        return { ok: false, message: 'Selected DEMO recommendation is no longer available.' }
      }
      const trackingCode = `DEMO-WG-${trackingSeqRef.current++}`
      const result = applyDemoStageRecommendation(
        currentDemoState,
        target,
        actor,
        makeDemoId,
        trackingCode,
      )
      if (!result.ok) return { ok: false, message: result.error }
      processedRecsRef.current.add(recId)
      setRecDecisions((prev) => ({ ...prev, [recId]: 'approved' }))
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, recommendations, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const dismissRecommendation = useCallback(
    (recId: string): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const isAdmin =
        actor.groups.includes('Admins') ||
        Boolean(actor.isDevBypassPreview && actor.groups.length === 0)
      if (!isAdmin) {
        return { ok: false, message: 'Unauthorized: only Admins can dismiss recommendations.' }
      }
      if (processedRecsRef.current.has(recId)) {
        return { ok: false, message: 'Recommendation already processed.' }
      }
      processedRecsRef.current.add(recId)
      setRecDecisions((prev) => ({ ...prev, [recId]: 'dismissed' }))
      return { ok: true, message: 'DEMO only: recommendation dismissed in local session.' }
    },
    [isDemoDataMode, actor],
  )

  const restoreDismissedRecommendations = useCallback((): DemoActionOutcome => {
    if (!isDemoDataMode) {
      return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
    }
    const isAdmin =
      actor.groups.includes('Admins') ||
      Boolean(actor.isDevBypassPreview && actor.groups.length === 0)
    if (!isAdmin) {
      return { ok: false, message: 'Unauthorized: only Admins can restore recommendations.' }
    }
    setRecDecisions((prev) => {
      const next: Record<string, 'approved' | 'dismissed'> = {}
      for (const [id, status] of Object.entries(prev)) {
        if (status === 'approved') next[id] = 'approved'
        else processedRecsRef.current.delete(id)
      }
      return next
    })
    return { ok: true, message: 'DEMO only: dismissed sample recommendations restored.' }
  }, [isDemoDataMode, actor])

  const assignVolunteerToDelivery = useCallback(
    (deliveryId: string, volunteerId: string): boolean => {
      if (!isDemoDataMode) return false
      if (
        assignedDeliveriesRef.current.has(deliveryId) ||
        busyVolunteersRef.current.has(volunteerId)
      ) {
        return false
      }
      const result = applyDemoAssignVolunteer(
        currentDemoState,
        deliveryId,
        volunteerId,
        actor,
        makeDemoId,
      )
      if (!result.ok) return false
      applyDemoMutationResult(result.state)
      return true
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const unassignDemoDelivery = useCallback(
    (deliveryId: string): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const result = applyDemoUnassignVolunteer(currentDemoState, deliveryId, actor, makeDemoId)
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const updateDemoVolunteer = useCallback(
    (input: {
      volunteerId: string
      availability: Exclude<VolunteerAvailability, 'on_delivery'>
      vehicleType?: Volunteer['vehicleType']
      maxUnitsCapacity?: number
    }): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      const result = applyDemoVolunteerUpdate(currentDemoState, input, actor)
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, applyDemoMutationResult],
  )

  const completeDelivery = useCallback(
    (deliveryId: string): DemoActionOutcome => {
      if (!isDemoDataMode) {
        return { ok: false, message: 'Demo operations are only available in Demo Data Mode.' }
      }
      if (completedDeliveriesRef.current.has(deliveryId)) {
        return { ok: false, message: 'This DEMO delivery was already marked simulated complete.' }
      }
      const result = applyDemoCompleteDelivery(currentDemoState, deliveryId, actor, makeDemoId)
      if (!result.ok) return { ok: false, message: result.error }
      applyDemoMutationResult(result.state)
      return { ok: true, message: result.message }
    },
    [isDemoDataMode, currentDemoState, actor, makeDemoId, applyDemoMutationResult],
  )

  const resetDemoState = useCallback(() => {
    if (!isDemoDataMode) return
    void import('../data/demoData').then((mod) => {
      trackingSeqRef.current = 200
      applySnapshot(mod.cloneDemoSnapshot())
    })
  }, [isDemoDataMode, applySnapshot])

  const value = useMemo<WarmthGridContextValue>(
    () => ({
      dataSourceMode: isDemoDataMode ? 'demo' : 'live',
      isDemoDataMode,
      isDevAuthBypassDemo,
      dataSourceVersion,
      demoDataLoaded,
      setDataSourceMode,

      centres,
      donations,
      shelters,
      requests,
      volunteers,
      deliveries,
      allocations,
      activities,
      recommendations,

      operationalCentres,
      operationalCentresLoading,
      operationalCentresError,

      dataViewMode,
      setDataViewMode,

      addDonation,
      cancelDemoDonation,
      updateDemoDonationStatus,
      addShelterRequest,
      editDemoShelterRequest,
      approveRecommendation,
      dismissRecommendation,
      restoreDismissedRecommendations,
      assignVolunteerToDelivery,
      unassignDemoDelivery,
      updateDemoVolunteer,
      completeDelivery,
      resetDemoState,
    }),
    [
      isDemoDataMode,
      isDevAuthBypassDemo,
      dataSourceVersion,
      demoDataLoaded,
      setDataSourceMode,
      centres,
      donations,
      shelters,
      requests,
      volunteers,
      deliveries,
      allocations,
      activities,
      recommendations,
      operationalCentres,
      operationalCentresLoading,
      operationalCentresError,
      dataViewMode,
      addDonation,
      cancelDemoDonation,
      updateDemoDonationStatus,
      addShelterRequest,
      editDemoShelterRequest,
      approveRecommendation,
      dismissRecommendation,
      restoreDismissedRecommendations,
      assignVolunteerToDelivery,
      unassignDemoDelivery,
      updateDemoVolunteer,
      completeDelivery,
      resetDemoState,
    ],
  )

  return (
    <WarmthGridContext.Provider value={value}>
      {children}
    </WarmthGridContext.Provider>
  )
}
