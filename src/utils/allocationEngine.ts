import type {
  AllocationRecommendation,
  CollectionCentre,
  DonationBatch,
  Shelter,
  ShelterRequest,
} from '../types/domain'

/**
 * Deterministic rule-based matching preview mirroring amplify/functions/allocation-engine/scoring.ts.
 * Produces transparent, inspectable recommendations strictly from local in-memory state.
 * No external ML or AWS inference endpoint is called.
 */
const DISTRICT_DISTANCE_KM: Record<string, Record<string, number>> = {
  Northgate: {
    Northgate: 2.4,
    'Central Station': 4.8,
    Riverside: 6.9,
    Eastwood: 8.2,
  },
  'Central Station': {
    Northgate: 4.8,
    'Central Station': 1.9,
    Riverside: 3.5,
    Eastwood: 5.1,
  },
  Riverside: {
    Northgate: 6.9,
    'Central Station': 3.5,
    Riverside: 2.1,
    Eastwood: 4.4,
  },
  Eastwood: {
    Northgate: 8.2,
    'Central Station': 5.1,
    Riverside: 4.4,
    Eastwood: 2.2,
  },
}

export const estimateDistrictDistanceKm = (
  fromDistrict: string,
  toDistrict: string,
): number => DISTRICT_DISTANCE_KM[fromDistrict]?.[toDistrict] ?? 5.5

export function scoreDemoPair(
  request: ShelterRequest,
  batch: DonationBatch,
  shelter: Shelter,
  centre: CollectionCentre,
) {
  const remainingNeed = Math.max(
    1,
    request.quantityRequested - request.quantityFulfilled,
  )
  const distanceKm = estimateDistrictDistanceKm(
    centre.district,
    shelter.district,
  )
  const urgencyWeight =
    request.urgency === 'critical'
      ? 35
      : request.urgency === 'high'
        ? 26
        : 16
  const proximityScore = Math.max(8, Math.round(25 - distanceKm * 1.9))
  const coverageRatio = Math.min(1, batch.quantityAvailable / remainingNeed)
  const inventoryFit = Math.round(coverageRatio * 25)
  const weatherExposure =
    shelter.overnightTempC <= -4 ? 15 : shelter.overnightTempC <= 0 ? 11 : 7

  const priorityScore = Math.min(
    99,
    urgencyWeight + proximityScore + inventoryFit + weatherExposure,
  )
  const recommendedUnits = Math.min(remainingNeed, batch.quantityAvailable)
  const coveragePct = Math.round((recommendedUnits / remainingNeed) * 100)

  return {
    distanceKm,
    priorityScore,
    recommendedUnits,
    scoreBreakdown: {
      urgencyWeight,
      proximityScore,
      inventoryFit,
      weatherExposure,
    },
    rationale: `[DEMO] ${centre.name} holds ${batch.quantityAvailable} available ${request.category.toLowerCase()} ${distanceKm.toFixed(1)} km from ${shelter.name}, covering ${coveragePct}% of the remaining ${remainingNeed}-unit gap under ${shelter.overnightTempC}°C overnight forecast.`,
  }
}

export function buildDemoRecommendations(
  requests: ShelterRequest[],
  batches: DonationBatch[],
  shelters: Shelter[],
  centres: CollectionCentre[],
  existingDecisions: Record<string, 'approved' | 'dismissed'>,
): AllocationRecommendation[] {
  const shelterMap = new Map(shelters.map((s) => [s.id, s]))
  const centreMap = new Map(centres.map((c) => [c.id, c]))

  const openRequests = requests.filter(
    (req) =>
      req.urgency !== 'fulfilled' && req.quantityRequested > req.quantityFulfilled,
  )

  const recommendations: AllocationRecommendation[] = []

  for (const request of openRequests) {
    const shelter = shelterMap.get(request.shelterId)
    if (!shelter) continue

    const matchingBatches = batches.filter(
      (b) =>
        b.category === request.category &&
        b.quantityAvailable > 0 &&
        (!b.status || b.status === 'available' || b.status === 'allocated'),
    )

    if (matchingBatches.length === 0) continue

    let bestBatch: DonationBatch | null = null
    let bestScore = -1
    let bestScored: ReturnType<typeof scoreDemoPair> | null = null

    for (const batch of matchingBatches) {
      const centre = centreMap.get(batch.centreId)
      if (!centre) continue

      const scored = scoreDemoPair(request, batch, shelter, centre)

      if (scored.priorityScore > bestScore) {
        bestScore = scored.priorityScore
        bestBatch = batch
        bestScored = scored
      }
    }

    if (!bestBatch || !bestScored) continue
    const centre = centreMap.get(bestBatch.centreId)
    if (!centre) continue

    const id = `demo-rec-${request.id}-${bestBatch.id}`

    recommendations.push({
      id,
      requestId: request.id,
      shelterId: shelter.id,
      batchId: bestBatch.id,
      centreId: centre.id,
      category: request.category,
      recommendedUnits: bestScored.recommendedUnits,
      distanceKm: bestScored.distanceKm,
      priorityScore: bestScored.priorityScore,
      scoreBreakdown: bestScored.scoreBreakdown,
      rationale: bestScored.rationale,
      status: existingDecisions[id] ?? 'suggested',
      isDemo: true,
    })
  }

  return recommendations.sort((a, b) => b.priorityScore - a.priorityScore)
}
