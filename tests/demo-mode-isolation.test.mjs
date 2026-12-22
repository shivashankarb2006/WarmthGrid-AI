import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { loadTsModule, REPO_ROOT } from './helpers/testHarness.mjs'

const source = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

function listFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out
}

const ADMIN = { groups: ['Admins'] }
const DONOR = { groups: ['Donors'] }
const COORDINATOR = { groups: ['ShelterCoordinators'] }
const VOLUNTEER = { groups: ['Volunteers'] }
const UNGROUPED = { groups: [] }

function makeIdFactory() {
  let seq = 1
  return (prefix) => `${prefix}-test-${seq++}`
}

test('DEMO dataset is internally consistent, clearly labelled DEMO, and has zero fake completed deliveries', async () => {
  const demoMod = await loadTsModule('src/data/demoData.ts')
  const allocMod = await loadTsModule('src/utils/allocationEngine.ts')
  const opsMod = await loadTsModule('src/utils/demoOperations.ts')
  try {
    const {
      DEMO_CENTRES,
      DEMO_DONATIONS,
      DEMO_SHELTERS,
      DEMO_REQUESTS,
      DEMO_VOLUNTEERS,
      DEMO_DELIVERIES,
      DEMO_ALLOCATIONS,
      DEMO_ACTIVITIES,
      cloneDemoSnapshot,
    } = demoMod.exports
    const { buildDemoRecommendations, scoreDemoPair } = allocMod.exports
    const { DEMO_VEHICLE_LIMITS } = opsMod.exports

    // All collections populated & every record prefixed demo- with isDemo === true.
    for (const [name, list] of [
      ['DEMO_CENTRES', DEMO_CENTRES],
      ['DEMO_DONATIONS', DEMO_DONATIONS],
      ['DEMO_SHELTERS', DEMO_SHELTERS],
      ['DEMO_REQUESTS', DEMO_REQUESTS],
      ['DEMO_VOLUNTEERS', DEMO_VOLUNTEERS],
      ['DEMO_DELIVERIES', DEMO_DELIVERIES],
      ['DEMO_ALLOCATIONS', DEMO_ALLOCATIONS],
      ['DEMO_ACTIVITIES', DEMO_ACTIVITIES],
    ]) {
      assert.ok(list.length > 0, `${name} must not be empty`)
      const ids = new Set()
      for (const item of list) {
        assert.ok(item.id.startsWith('demo-'), `${name} id must start with demo-: ${item.id}`)
        assert.equal(item.isDemo, true, `${name} item ${item.id} must have isDemo: true`)
        assert.ok(!ids.has(item.id), `Duplicate ID ${item.id} in ${name}`)
        ids.add(item.id)
      }
    }

    // Clear DEMO labels on display strings and zero fake completed deliveries.
    for (const c of DEMO_CENTRES) assert.match(c.name, /DEMO/)
    for (const d of DEMO_DONATIONS) {
      assert.match(d.itemLabel, /DEMO/)
      assert.match(d.donorName, /DEMO/)
      assert.match(d.donorDisplayLabel, /DEMO/)
    }
    for (const s of DEMO_SHELTERS) assert.match(s.name, /DEMO/)
    for (const r of DEMO_REQUESTS) assert.match(r.notes, /DEMO/)
    for (const v of DEMO_VOLUNTEERS) {
      assert.match(v.name, /DEMO/)
      assert.equal(v.completedDeliveries, 0, 'Seeded DEMO volunteers must not claim completed real deliveries')
    }
    for (const a of DEMO_ACTIVITIES) assert.match(a.title, /DEMO/)
    for (const del of DEMO_DELIVERIES) {
      assert.ok(del.trackingCode.startsWith('DEMO-'), `Tracking code must start with DEMO-: ${del.trackingCode}`)
      assert.notEqual(del.status, 'completed', 'Seeded DEMO deliveries must not claim completed real-world delivery')
      assert.match(del.notes, /no real-world delivery/i)
    }

    // Centre capacityUsed === sum(donation.quantityTotal) for each centre.
    const centreIds = new Set(DEMO_CENTRES.map((c) => c.id))
    for (const centre of DEMO_CENTRES) {
      const donatedAtCentre = DEMO_DONATIONS
        .filter((d) => d.centreId === centre.id && d.status !== 'cancelled')
        .reduce((sum, d) => sum + d.quantityTotal, 0)
      assert.equal(
        centre.capacityUsed,
        donatedAtCentre,
        `Centre ${centre.id} capacityUsed (${centre.capacityUsed}) must equal sum of donations (${donatedAtCentre})`,
      )
      assert.ok(centre.capacityUsed <= centre.capacityMax)
      const expectedStatus = centre.capacityUsed / centre.capacityMax >= 0.85 ? 'near_capacity' : 'open'
      assert.equal(centre.status, expectedStatus)
    }

    // Donation quantityTotal - quantityAvailable === sum(deliveries referencing batch).
    for (const batch of DEMO_DONATIONS) {
      assert.ok(centreIds.has(batch.centreId))
      assert.ok(batch.quantityAvailable >= 0 && batch.quantityAvailable <= batch.quantityTotal)
      const stagedForBatch = DEMO_DELIVERIES
        .filter((del) => del.donationId === batch.id)
        .reduce((sum, del) => sum + del.quantity, 0)
      assert.equal(
        batch.quantityTotal - batch.quantityAvailable,
        stagedForBatch,
        `Donation ${batch.id} allocated units must match staged deliveries`,
      )
      if (batch.quantityAvailable === batch.quantityTotal) assert.equal(batch.status, 'available')
      if (batch.quantityAvailable > 0 && batch.quantityAvailable < batch.quantityTotal) assert.equal(batch.status, 'allocated')
    }

    // Individual donor name is masked in operational donorDisplayLabel.
    const indBatch = DEMO_DONATIONS.find((d) => d.donorType === 'Individual')
    assert.ok(indBatch)
    assert.match(indBatch.donorDisplayLabel, /Masked/i)
    assert.ok(!indBatch.donorDisplayLabel.includes('Donor A'))

    // Shelter requests quantityFulfilled === sum(deliveries referencing request).
    for (const req of DEMO_REQUESTS) {
      const shelter = DEMO_SHELTERS.find((s) => s.id === req.shelterId)
      assert.ok(shelter)
      assert.ok(shelter.currentOccupancy <= shelter.bedCapacity)
      assert.ok(req.quantityFulfilled >= 0 && req.quantityFulfilled <= req.quantityRequested)
      const stagedForReq = DEMO_DELIVERIES
        .filter((del) => del.requestId === req.id)
        .reduce((sum, del) => sum + del.quantity, 0)
      assert.equal(req.quantityFulfilled, stagedForReq)
    }

    // Approved allocations link 1:1 with staged deliveries and match deterministic scoring.
    assert.equal(DEMO_ALLOCATIONS.length, DEMO_DELIVERIES.length)
    for (const alloc of DEMO_ALLOCATIONS) {
      const del = DEMO_DELIVERIES.find((d) => d.id === alloc.deliveryId)
      assert.ok(del)
      assert.equal(alloc.status, 'approved')
      assert.equal(alloc.recommendedUnits, del.quantity)
      assert.equal(alloc.requestId, del.requestId)
      assert.equal(alloc.donationId, del.donationId)
      assert.equal(alloc.centreId, del.centreId)
      assert.equal(alloc.shelterId, del.shelterId)
      assert.equal(alloc.category, del.category)
      const req = DEMO_REQUESTS.find((r) => r.id === alloc.requestId)
      const batch = DEMO_DONATIONS.find((b) => b.id === alloc.donationId)
      const shelter = DEMO_SHELTERS.find((s) => s.id === alloc.shelterId)
      const centre = DEMO_CENTRES.find((c) => c.id === alloc.centreId)
      const expected = scoreDemoPair(
        { ...req, quantityFulfilled: req.quantityFulfilled - del.quantity },
        { ...batch, quantityAvailable: batch.quantityAvailable + del.quantity },
        shelter,
        centre,
      )
      assert.equal(alloc.priorityScore, expected.priorityScore)
    }

    // Volunteer capacity bounds and bidirectional delivery assignment consistency.
    for (const vol of DEMO_VOLUNTEERS) {
      const bounds = DEMO_VEHICLE_LIMITS[vol.vehicleType]
      assert.ok(bounds)
      assert.ok(vol.maxUnitsCapacity >= bounds.min && vol.maxUnitsCapacity <= bounds.max)
      if (vol.availability === 'on_delivery') {
        const del = DEMO_DELIVERIES.find((d) => d.id === vol.activeDeliveryId)
        assert.ok(del && del.status === 'assigned' && del.volunteerId === vol.id)
        assert.ok(del.quantity <= vol.maxUnitsCapacity, `Delivery ${del.id} (${del.quantity}) exceeds ${vol.id} capacity (${vol.maxUnitsCapacity})`)
      } else {
        assert.equal(vol.activeDeliveryId, undefined)
      }
    }

    // Totals agree end-to-end.
    const totalDonated = DEMO_DONATIONS.reduce((s, d) => s + d.quantityTotal, 0)
    const totalAvailable = DEMO_DONATIONS.reduce((s, d) => s + d.quantityAvailable, 0)
    const totalStaged = DEMO_DELIVERIES.reduce((s, d) => s + d.quantity, 0)
    const totalCapacityUsed = DEMO_CENTRES.reduce((s, c) => s + c.capacityUsed, 0)
    assert.equal(totalDonated, totalCapacityUsed)
    assert.equal(totalAvailable + totalStaged, totalDonated)

    // Recommendations cover open requests and exclude unallocatable batches.
    const recs = buildDemoRecommendations(DEMO_REQUESTS, DEMO_DONATIONS, DEMO_SHELTERS, DEMO_CENTRES, {})
    assert.equal(recs.length, 6)
    assert.ok(recs.every((r) => r.isDemo && r.id.startsWith('demo-rec-')))
    const sleepingRec = recs.find((r) => r.requestId === 'demo-req-203')
    assert.ok(sleepingRec)
    assert.equal(sleepingRec.recommendedUnits, 55, 'Partial coverage should recommend all 55 available sleeping bags for 70-unit gap')
    const excludedRecs = buildDemoRecommendations(
      DEMO_REQUESTS,
      DEMO_DONATIONS.map((b) => ({ ...b, status: b.category === 'Thermal Blankets' ? 'cancelled' : b.status })),
      DEMO_SHELTERS,
      DEMO_CENTRES,
      {},
    )
    assert.ok(!excludedRecs.some((r) => r.category === 'Thermal Blankets'))

    // cloneDemoSnapshot prevents mutation leaks back to module constants.
    const snap = cloneDemoSnapshot()
    snap.donations[0].quantityAvailable = 0
    assert.equal(DEMO_DONATIONS[0].quantityAvailable, 105)
    assert.equal(source('src/data/demoData.ts').includes('ANALYTICS_SNAPSHOTS'), false)
  } finally {
    demoMod.cleanup()
    allocMod.cleanup()
    opsMod.cleanup()
  }
})

test('DEMO scoping and operations enforce RBAC, refuse non-DEMO IDs, and preserve invariants', async () => {
  const demoMod = await loadTsModule('src/data/demoData.ts')
  const allocMod = await loadTsModule('src/utils/allocationEngine.ts')
  const opsMod = await loadTsModule('src/utils/demoOperations.ts')
  try {
    const base = demoMod.exports.cloneDemoSnapshot()
    const {
      scopeDemoStateForActor,
      applyDemoAddDonation,
      applyDemoCancelDonation,
      applyDemoUpdateDonationStatus,
      applyDemoAddShelterRequest,
      applyDemoEditShelterRequest,
      applyDemoStageRecommendation,
      applyDemoAssignVolunteer,
      applyDemoUnassignVolunteer,
      applyDemoCompleteDelivery,
      applyDemoVolunteerUpdate,
    } = opsMod.exports
    const { buildDemoRecommendations } = allocMod.exports
    const makeId = makeIdFactory()

    // Role scoping matrix.
    const adminView = scopeDemoStateForActor(base, ADMIN)
    assert.equal(adminView.shelters.length, 4)
    assert.equal(adminView.requests.length, 6)
    assert.equal(adminView.volunteers.length, 6)
    assert.equal(adminView.deliveries.length, 5)
    assert.equal(adminView.operationalDonations.length, 7)

    const coordView = scopeDemoStateForActor(base, COORDINATOR)
    assert.equal(coordView.shelters.length, 2)
    assert.ok(coordView.shelters.every((s) => s.coordinatorScoped))
    assert.ok(coordView.requests.every((r) => coordView.shelters.some((s) => s.id === r.shelterId)))
    assert.equal(coordView.volunteers.length, 0)
    assert.equal(coordView.operationalDonations.length, 7)
    assert.match(coordView.operationalDonations.find((d) => d.donorType === 'Individual').donorDisplayLabel, /Masked/i)

    const volView = scopeDemoStateForActor(base, VOLUNTEER)
    assert.equal(volView.volunteers.length, 1)
    assert.equal(volView.volunteers[0].id, 'demo-vol-02')
    assert.equal(volView.deliveries.length, 1)
    assert.equal(volView.deliveries[0].id, 'demo-del-302')
    assert.equal(volView.shelters.length, 0)
    assert.equal(volView.operationalDonations.length, 0)

    const donorView = scopeDemoStateForActor(base, DONOR)
    assert.equal(donorView.ownDonations.length, 3)
    assert.equal(donorView.operationalDonations.length, 0)
    assert.equal(donorView.shelters.length, 0)
    assert.equal(donorView.deliveries.length, 0)

    const emptyView = scopeDemoStateForActor(base, UNGROUPED)
    assert.equal(emptyView.shelters.length, 0)
    assert.equal(emptyView.ownDonations.length, 0)
    assert.equal(emptyView.operationalDonations.length, 0)
    assert.equal(emptyView.deliveries.length, 0)

    // Add donation: RBAC, non-DEMO ID refusal, capacity check, valid creation.
    const donInput = {
      donorName: 'Test Org',
      donorType: 'Corporate',
      category: 'Winter Coats',
      itemLabel: 'Parkas',
      quantity: 20,
      condition: 'New',
      sizeSummary: 'M-L',
      centreId: 'demo-ctr-eastwood',
    }
    assert.equal(applyDemoAddDonation(base, donInput, VOLUNTEER, makeId).ok, false)
    assert.equal(applyDemoAddDonation(base, donInput, COORDINATOR, makeId).ok, false)
    assert.equal(applyDemoAddDonation(base, { ...donInput, centreId: '80f959ed-adcd-4742-bd4a-5da0bf6662be' }, DONOR, makeId).ok, false)
    assert.equal(applyDemoAddDonation(base, { ...donInput, quantity: 999 }, DONOR, makeId).ok, false)
    const addedDon = applyDemoAddDonation(base, donInput, DONOR, makeId)
    assert.equal(addedDon.ok, true)
    assert.equal(addedDon.state.centres.find((c) => c.id === 'demo-ctr-eastwood').capacityUsed, 140)

    // Cancel donation: cross-owner blocked, allocated blocked, unallocated own succeeds.
    assert.equal(applyDemoCancelDonation(base, '80f959ed-live-id', DONOR, makeId).ok, false)
    assert.equal(applyDemoCancelDonation(base, 'demo-don-103', DONOR, makeId).ok, false) // owned by partner
    assert.equal(applyDemoCancelDonation(base, 'demo-don-101', DONOR, makeId).ok, false) // partially allocated
    const cancelledDon = applyDemoCancelDonation(base, 'demo-don-107', DONOR, makeId)
    assert.equal(cancelledDon.ok, true)
    assert.equal(cancelledDon.state.centres.find((c) => c.id === 'demo-ctr-riverside').capacityUsed, 85)

    // Admin update donation status enforces Admin role and quantity invariants.
    assert.equal(applyDemoUpdateDonationStatus(base, 'demo-don-107', 'inspected', DONOR, makeId).ok, false)
    assert.equal(applyDemoUpdateDonationStatus(base, 'demo-don-107', 'depleted', ADMIN, makeId).ok, false)
    assert.equal(applyDemoUpdateDonationStatus(base, 'live-id', 'inspected', ADMIN, makeId).ok, false)
    assert.equal(applyDemoUpdateDonationStatus(base, 'demo-don-107', 'inspected', ADMIN, makeId).ok, true)

    // Shelter request RBAC & coordinator scoping.
    assert.equal(applyDemoAddShelterRequest(base, { shelterId: 'demo-shl-hope', category: 'Winter Coats', quantityRequested: 10, urgency: 'high', neededBy: 'Tonight', notes: 'Test' }, DONOR, makeId).ok, false)
    assert.equal(applyDemoAddShelterRequest(base, { shelterId: 'demo-shl-river', category: 'Winter Coats', quantityRequested: 10, urgency: 'high', neededBy: 'Tonight', notes: 'Unassigned shelter' }, COORDINATOR, makeId).ok, false)
    assert.equal(applyDemoAddShelterRequest(base, { shelterId: 'demo-shl-hope', category: 'Winter Coats', quantityRequested: 10, urgency: 'high', neededBy: 'Tonight', notes: 'Assigned shelter' }, COORDINATOR, makeId).ok, true)
    assert.equal(applyDemoEditShelterRequest(base, { requestId: 'demo-req-201', quantityRequested: 20, urgency: 'critical', neededBy: 'Tonight', notes: 'Below fulfilled' }, COORDINATOR, makeId).ok, false)
    assert.equal(applyDemoEditShelterRequest(base, { requestId: 'demo-req-203', quantityRequested: 110, urgency: 'high', neededBy: 'Tomorrow', notes: 'Other shelter' }, COORDINATOR, makeId).ok, false)
    const edited = applyDemoEditShelterRequest(base, { requestId: 'demo-req-201', category: 'Heating Kits', quantityRequested: 100, urgency: 'critical', neededBy: 'Tonight', notes: 'Locked category test' }, COORDINATOR, makeId)
    assert.equal(edited.ok, true)
    assert.equal(edited.state.requests.find((r) => r.id === 'demo-req-201').category, 'Thermal Blankets')

    // Stage allocation: Admin-only, leaves centre capacityUsed intact until completion.
    const recs = buildDemoRecommendations(base.requests, base.donations, base.shelters, base.centres, {})
    const blanketRec = recs.find((r) => r.requestId === 'demo-req-201')
    assert.equal(applyDemoStageRecommendation(base, blanketRec, COORDINATOR, makeId, 'DEMO-WG-200').ok, false)
    assert.equal(applyDemoStageRecommendation(base, { ...blanketRec, requestId: 'live-req-1' }, ADMIN, makeId, 'DEMO-WG-200').ok, false)
    const staged = applyDemoStageRecommendation(base, blanketRec, ADMIN, makeId, 'DEMO-WG-200')
    assert.equal(staged.ok, true)
    assert.equal(staged.state.centres.find((c) => c.id === 'demo-ctr-northgate').capacityUsed, 420)
    assert.equal(staged.state.donations.find((d) => d.id === 'demo-don-102').quantityAvailable, 90)
    assert.equal(staged.state.requests.find((r) => r.id === 'demo-req-201').urgency, 'fulfilled')
    assert.equal(staged.state.allocations.length, 6)
    assert.equal(staged.state.deliveries.length, 6)

    // Assign & unassign volunteer + capacity check.
    assert.equal(applyDemoAssignVolunteer(base, 'demo-del-301', 'demo-vol-01', COORDINATOR, makeId).ok, false)
    assert.equal(applyDemoAssignVolunteer(base, 'demo-del-301', 'demo-vol-02', ADMIN, makeId).ok, false) // already busy
    const tinyState = {
      ...base,
      volunteers: base.volunteers.map((v) => v.id === 'demo-vol-01' ? { ...v, maxUnitsCapacity: 20 } : v),
    }
    assert.equal(applyDemoAssignVolunteer(tinyState, 'demo-del-301', 'demo-vol-01', ADMIN, makeId).ok, false)
    const assigned = applyDemoAssignVolunteer(base, 'demo-del-301', 'demo-vol-01', ADMIN, makeId)
    assert.equal(assigned.ok, true)
    assert.equal(assigned.state.volunteers.find((v) => v.id === 'demo-vol-01').availability, 'on_delivery')
    const unassigned = applyDemoUnassignVolunteer(assigned.state, 'demo-del-301', ADMIN, makeId)
    assert.equal(unassigned.ok, true)
    assert.equal(unassigned.state.volunteers.find((v) => v.id === 'demo-vol-01').availability, 'available')

    // Complete delivery: assigned Volunteer OR Admin only; decrements capacityUsed; honest simulation text.
    assert.equal(applyDemoCompleteDelivery(base, 'demo-del-302', DONOR, makeId).ok, false)
    assert.equal(applyDemoCompleteDelivery(base, 'demo-del-302', COORDINATOR, makeId).ok, false)
    assert.equal(applyDemoCompleteDelivery(base, 'demo-del-303', VOLUNTEER, makeId).ok, false) // assigned to vol-05, not vol-02
    const completed = applyDemoCompleteDelivery(base, 'demo-del-302', VOLUNTEER, makeId)
    assert.equal(completed.ok, true)
    assert.match(completed.message, /no real-world delivery occurred/i)
    assert.equal(completed.state.centres.find((c) => c.id === 'demo-ctr-riverside').capacityUsed, 130)
    assert.equal(completed.state.volunteers.find((v) => v.id === 'demo-vol-02').availability, 'available')
    assert.equal(completed.state.volunteers.find((v) => v.id === 'demo-vol-02').completedDeliveries, 1)

    // Volunteer update rejects prototype keys, invalid bounds, on_delivery edits, and cross-volunteer edits.
    assert.equal(applyDemoVolunteerUpdate(base, { volunteerId: 'demo-vol-01', availability: 'off_duty' }, VOLUNTEER).ok, false)
    assert.equal(applyDemoVolunteerUpdate(base, { volunteerId: 'demo-vol-02', availability: 'available' }, ADMIN).ok, false) // on_delivery
    assert.equal(applyDemoVolunteerUpdate(base, { volunteerId: 'demo-vol-01', availability: 'available', vehicleType: 'toString' }, ADMIN).ok, false)
    assert.equal(applyDemoVolunteerUpdate(base, { volunteerId: 'demo-vol-01', availability: 'available', vehicleType: 'E-Cargo Bike', maxUnitsCapacity: 80 }, ADMIN).ok, false)
    assert.equal(applyDemoVolunteerUpdate(base, { volunteerId: 'demo-vol-01', availability: 'off_duty', vehicleType: 'SUV', maxUnitsCapacity: 90 }, ADMIN).ok, true)
  } finally {
    demoMod.cleanup()
    allocMod.cleanup()
    opsMod.cleanup()
  }
})

test('Live and Demo data isolation contracts hold across auth, context, UI, and backend', () => {
  const demoModeSrc = source('src/app/demoMode.ts')
  const protectedRouteSrc = source('src/components/auth/ProtectedRoute.tsx')
  const roleRouteSrc = source('src/components/auth/RoleRoute.tsx')
  const adminRouteSrc = source('src/components/auth/AdminRoute.tsx')
  const ctxSrc = source('src/app/WarmthGridContext.tsx')
  const shellSrc = source('src/components/layout/AppShell.tsx')

  // Default dataSourceMode is strictly 'live' and sessionStorage-scoped; auth bypass stays DEV-only.
  assert.match(demoModeSrc, /window\.sessionStorage\.getItem\(DATA_SOURCE_MODE_KEY\) === 'demo'/)
  assert.doesNotMatch(protectedRouteSrc, /getStoredDataSourceMode|isDemoDataMode/)
  assert.doesNotMatch(roleRouteSrc, /getStoredDataSourceMode|isDemoDataMode/)
  assert.doesNotMatch(adminRouteSrc, /allowDemoPreview|isDemoDataMode/)

  // Context dynamically imports demoData only in demo mode, purges opposite state on switch, and resets on user switch.
  assert.match(ctxSrc, /import\('\.\.\/data\/demoData'\)/)
  assert.match(ctxSrc, /clearDemoCollections\(\)/)
  assert.match(ctxSrc, /setOperationalCentres\(\[\]\)/)
  assert.match(ctxSrc, /lastUserIdRef\.current !== nextUserId/)
  assert.match(ctxSrc, /if \(isDemoDataMode\) \{\s*setOperationalCentres\(\[\]\)/)

  // AppShell shows persistent mode toggle, DemoNoticeBanner, and remounts views on mode switch.
  assert.match(shellSrc, /aria-label="Data source mode"/)
  assert.match(shellSrc, /<DemoNoticeBanner/)
  assert.match(shellSrc, /key=\{`\$\{isDemoDataMode \? 'demo' : 'live'\}:\$\{dataSourceVersion\}`\}/)

  // Every AWS-backed page/panel guards against live API calls during Demo Data Mode.
  for (const relPath of [
    'src/components/dashboard/OperationalDashboardPanel.tsx',
    'src/components/dashboard/OperationalAnalyticsPanel.tsx',
    'src/components/donations/OperationalDonationInventory.tsx',
    'src/components/allocation/OperationalAllocationPanel.tsx',
    'src/components/deliveries/OperationalDeliveryPanel.tsx',
    'src/components/notifications/NotificationBell.tsx',
    'src/pages/SheltersPage.tsx',
    'src/pages/ShelterInventoryPage.tsx',
    'src/pages/AdminActivityPage.tsx',
    'src/pages/AdminCentresPage.tsx',
    'src/pages/AdminUsersPage.tsx',
    'src/pages/AdminApplicationsPage.tsx',
    'src/pages/AdminSupportPage.tsx',
    'src/pages/SupportPage.tsx',
    'src/pages/NotificationsPage.tsx',
    'src/pages/AccountPage.tsx',
    'src/pages/RequestAccessPage.tsx',
    'src/pages/MyApplicationsPage.tsx',
  ]) {
    const content = source(relPath)
    assert.match(content, /isDemoDataMode/, `${relPath} must check isDemoDataMode for isolation`)
  }

  // Amplify backend must never import or seed demoData.
  for (const file of listFiles(join(REPO_ROOT, 'amplify'))) {
    if (!/\.(ts|js|mjs|json)$/.test(file)) continue
    const text = readFileSync(file, 'utf8')
    assert.ok(!/demoData|warmthgrid-data-source-mode|demo-don-|demo-ctr-/.test(text), `Unexpected demo reference in backend file ${file}`)
  }
})
