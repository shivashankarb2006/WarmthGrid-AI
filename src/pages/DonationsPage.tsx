import { Building2, Clock, MapPin, Plus, User } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { OperationalDonationInventory } from '../components/donations/OperationalDonationInventory'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import { Modal } from '../components/ui/Modal'
import { ProgressBar } from '../components/ui/ProgressBar'
import { ITEM_CATEGORIES } from '../data/categories'
import { registerOperationalDonation } from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'
import type { ItemCategory, ItemCondition } from '../types/domain'
import { formatNumber, parsePositiveInteger } from '../utils/formatters'

const UNIT_OPTIONS = [
  'units',
  'coats',
  'blankets',
  'sets',
  'kits',
  'pairs',
  'bags',
  'boxes',
] as const

const NO_CENTRES_MESSAGE =
  'No collection centres are currently available. Please contact the administrator or check again later.'

function toApiDonorType(
  value: 'Individual' | 'Corporate' | 'Community Drive',
): 'Individual' | 'Corporate' | 'CommunityDrive' {
  return value === 'Community Drive' ? 'CommunityDrive' : value
}

function toApiCondition(
  value: ItemCondition,
): 'New' | 'LikeNew' | 'InspectedGood' {
  if (value === 'Like New') return 'LikeNew'
  if (value === 'Inspected Good') return 'InspectedGood'
  return 'New'
}

export function DonationsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTabParam = searchParams.get('tab')
  const activeMode: 'overview' | 'history' | 'tracking' =
    activeTabParam === 'history'
      ? 'history'
      : activeTabParam === 'tracking'
        ? 'tracking'
        : 'overview'

  const {
    centres,
    addDonation,
    isDemoDataMode,
    demoDataLoaded,
    operationalCentres,
    operationalCentresLoading,
    operationalCentresError,
  } = useWarmthGrid()
  const demoMode = isDemoDataMode
  const availableCentres = demoMode ? centres : operationalCentres
  const centresLoading = demoMode ? !demoDataLoaded : operationalCentresLoading
  const centresError = demoMode ? null : operationalCentresError

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [reviewStep, setReviewStep] = useState(false)
  const [donorName, setDonorName] = useState('')
  const [donorType, setDonorType] = useState<
    'Individual' | 'Corporate' | 'Community Drive'
  >('Individual')
  const [category, setCategory] = useState<ItemCategory>('Winter Coats')
  const [itemLabel, setItemLabel] = useState('')
  const [quantity, setQuantity] = useState('25')
  const [unit, setUnit] = useState<(typeof UNIT_OPTIONS)[number]>('units')
  const [condition, setCondition] = useState<ItemCondition>('New')
  const [sizeSummary, setSizeSummary] = useState('Assorted Adult')
  const [centreId, setCentreId] = useState('')
  const [dropoffDetails, setDropoffDetails] = useState('')
  const [notes, setNotes] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [successNotice, setSuccessNotice] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [inventoryRefreshKey, setInventoryRefreshKey] = useState(0)

  useEffect(() => {
    if (
      activeTabParam !== 'register' ||
      centresLoading ||
      availableCentres.length === 0
    ) {
      return
    }
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      setIsModalOpen(true)
      setReviewStep(false)
    })
    return () => {
      active = false
    }
  }, [activeTabParam, centresLoading, availableCentres.length])

  const selectedOperationalCentreId = operationalCentres.some(
    (centre) => centre.id === centreId,
  )
    ? centreId
    : operationalCentres[0]?.id ?? ''

  const operationalCentreMap = useMemo(
    () => new Map(availableCentres.map((centre) => [centre.id, centre])),
    [availableCentres],
  )

  const targetCentreId = demoMode
    ? centres.some((centre) => centre.id === centreId)
      ? centreId
      : centres[0]?.id ?? ''
    : selectedOperationalCentreId
  const chosenCentre = operationalCentreMap.get(targetCentreId)

  const resetForm = () => {
    setDonorName('')
    setDonorType('Individual')
    setCategory('Winter Coats')
    setItemLabel('')
    setQuantity('25')
    setUnit('units')
    setCondition('New')
    setSizeSummary('Assorted Adult')
    setDropoffDetails('')
    setNotes('')
    setReviewStep(false)
    setFormError(null)
  }

  const validateBeforeReview = (): { value: number } | null => {
    setFormError(null)

    if (availableCentres.length === 0) {
      setFormError(NO_CENTRES_MESSAGE)
      return null
    }
    if (!donorName.trim()) {
      setFormError('Please enter a donor or organization name.')
      return null
    }
    if (!itemLabel.trim()) {
      setFormError('Please describe the donated items.')
      return null
    }
    if (!sizeSummary.trim()) {
      setFormError('Please enter the item size range.')
      return null
    }
    const quantityCheck = parsePositiveInteger(quantity, 2000)
    if (quantityCheck.error !== null) {
      setFormError(quantityCheck.error)
      return null
    }
    if (!chosenCentre) {
      setFormError('Please select a valid operational collection centre.')
      return null
    }
    const remainingCapacity = Math.max(
      0,
      chosenCentre.capacityMax - chosenCentre.capacityUsed,
    )
    if (quantityCheck.value > remainingCapacity) {
      setFormError(
        `${chosenCentre.name} has ${formatNumber(remainingCapacity)} units of remaining capacity. Please reduce the quantity or select another centre.`,
      )
      return null
    }
    return { value: quantityCheck.value }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    setSuccessNotice(null)

    const valid = validateBeforeReview()
    if (!valid) return

    if (!reviewStep) {
      setReviewStep(true)
      return
    }

    setIsSubmitting(true)

    try {
      if (demoMode) {
        const outcome = addDonation({
          donorName: donorName.trim(),
          donorType,
          category,
          itemLabel: itemLabel.trim(),
          quantity: valid.value,
          unit,
          condition,
          sizeSummary: sizeSummary.trim(),
          centreId: targetCentreId,
          dropoffDetails: dropoffDetails.trim() || undefined,
          notes: notes.trim() || undefined,
        })
        if (!outcome.ok) {
          setFormError(outcome.message)
          return
        }
        setSuccessNotice(
          outcome.message ||
            `Demo only: added ${valid.value} ${category} units to local sample data. Nothing was sent to AWS.`,
        )
        resetForm()
        setIsModalOpen(false)
        if (activeTabParam === 'register') {
          setSearchParams({}, { replace: true })
        }
        return
      }
      const result = await registerOperationalDonation({
        donorName: donorName.trim(),
        donorType: toApiDonorType(donorType),
        category,
        itemLabel: itemLabel.trim(),
        quantityTotal: valid.value,
        condition: toApiCondition(condition),
        sizeSummary: sizeSummary.trim(),
        centreId: selectedOperationalCentreId,
        notes: notes.trim() || undefined,
        unit,
        dropoffDetails: dropoffDetails.trim() || undefined,
      })

      setSuccessNotice(
        result.message ||
          `Successfully registered ${result.quantityTotal} ${unit}. Donation ID: ${result.donationId}`,
      )
      setInventoryRefreshKey((value) => value + 1)
      window.dispatchEvent(new Event('warmthgrid:refresh-centres'))
      window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
      resetForm()
      setIsModalOpen(false)
      if (activeTabParam === 'register') {
        setSearchParams({}, { replace: true })
      }
    } catch (error) {
      setFormError(
        toUserFacingError(
          error,
          'Donation registration failed. Please try again.',
        ),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Donations & Collection Centres"
        description={
          demoMode
            ? 'Inspect isolated DEMO collection centres and donation batches. New entries stay strictly in browser memory.'
            : 'Register winter donations against verified AWS collection centres and inspect authorized donation inventory, history, and status.'
        }
        badgeLabel={demoMode ? 'DEMO · Sample Data' : 'AWS Live Data'}
        badgeTone={demoMode ? 'amber' : 'forest'}
        actions={
          <Button
            variant="primary"
            disabled={centresLoading || availableCentres.length === 0}
            onClick={() => {
              setFormError(null)
              setSuccessNotice(null)
              setReviewStep(false)
              setIsModalOpen(true)
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Register Donation
          </Button>
        }
      />

      <div
        role="tablist"
        aria-label="Donation views"
        className="flex flex-wrap gap-2 border-b border-border-warm pb-2"
      >
        {(
          [
            { key: 'overview', label: 'Overview' },
            { key: 'history', label: 'History' },
            { key: 'tracking', label: 'Tracking' },
          ] as const
        ).map((tab) => {
          const selected = activeMode === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() =>
                setSearchParams(
                  tab.key === 'overview' ? {} : { tab: tab.key },
                  { replace: true },
                )
              }
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                selected
                  ? 'bg-forest-700 text-white'
                  : 'bg-surface text-ink-muted hover:bg-forest-50 hover:text-forest-800'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {!centresLoading &&
      !centresError &&
      availableCentres.length === 0 ? (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950"
        >
          {NO_CENTRES_MESSAGE}
        </div>
      ) : null}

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

      {activeMode === 'overview' ? (
        <section
          aria-label={demoMode ? 'DEMO collection centres' : 'Operational collection centres'}
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">
              {demoMode ? 'Sample Collection Centres' : 'Registered Collection Centres'}
            </h2>
            {demoMode ? <Badge tone="amber">DEMO</Badge> : null}
          </div>

          {centresLoading ? (
            <LoadingSkeleton variant="cards" rows={2} />
          ) : centresError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
            >
              <p className="font-semibold">
                Could not load operational collection centres
              </p>
              <p className="mt-1 text-xs">{centresError}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() =>
                  window.dispatchEvent(new Event('warmthgrid:refresh-centres'))
                }
              >
                Retry
              </Button>
            </div>
          ) : availableCentres.length === 0 ? (
            <EmptyState
              icon={<Building2 className="h-6 w-6" />}
              title="No collection centres configured yet"
              description={NO_CENTRES_MESSAGE}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {availableCentres.map((centre) => (
                <div
                  key={centre.id}
                  className="rounded-2xl border border-border-warm bg-surface p-4 shadow-[var(--shadow-card)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {centre.name}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {demoMode ? <Badge tone="amber">DEMO</Badge> : null}
                      <Badge
                        tone={centre.status === 'near_capacity' ? 'amber' : 'forest'}
                      >
                        {centre.status === 'near_capacity' ? 'Near Cap' : 'Open'}
                      </Badge>
                    </div>
                  </div>
                  <div className="mt-2 space-y-1 text-xs text-ink-muted">
                    <p className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {centre.address}
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {centre.operatingHours}
                    </p>
                    <p className="flex items-center gap-1.5">
                      <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Lead: {centre.leadName}
                    </p>
                  </div>
                  <div className="mt-4">
                    <ProgressBar
                      value={centre.capacityUsed}
                      max={centre.capacityMax}
                      tone={centre.status === 'near_capacity' ? 'amber' : 'teal'}
                      label={`${formatNumber(centre.capacityUsed)} / ${formatNumber(centre.capacityMax)} units`}
                      showPercent
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      <OperationalDonationInventory
        refreshKey={inventoryRefreshKey}
        mode={activeMode}
      />

      <Modal
        isOpen={isModalOpen}
        onClose={() => {
          if (!isSubmitting) {
            setIsModalOpen(false)
            setReviewStep(false)
            if (activeTabParam === 'register') {
              setSearchParams({}, { replace: true })
            }
          }
        }}
        title={
          reviewStep
            ? demoMode
              ? 'Review DEMO Donation'
              : 'Review Your Donation'
            : demoMode
              ? 'Register DEMO Winter Donation'
              : 'Register Winter Donation'
        }
        subtitle={
          demoMode
            ? 'DEMO Mode: stored strictly in browser memory. Nothing is sent to AWS.'
            : reviewStep
              ? 'Confirm the details below before submitting to WarmthGrid AI.'
              : 'Submit a verified winter donation to the WarmthGrid AWS backend.'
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

          {reviewStep ? (
            <dl className="grid gap-3 rounded-xl border border-border-warm bg-canvas p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Donor</dt>
                <dd className="mt-0.5 text-ink">
                  {donorName.trim()} ({donorType})
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Category</dt>
                <dd className="mt-0.5 text-ink">{category}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Item</dt>
                <dd className="mt-0.5 text-ink">{itemLabel.trim()}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Quantity</dt>
                <dd className="mt-0.5 text-ink">
                  {quantity} {unit}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Condition</dt>
                <dd className="mt-0.5 text-ink">{condition}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">Size Range</dt>
                <dd className="mt-0.5 text-ink">{sizeSummary.trim()}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Collection Centre
                </dt>
                <dd className="mt-0.5 text-ink">{chosenCentre?.name ?? '—'}</dd>
              </div>
              {dropoffDetails.trim() ? (
                <div className="sm:col-span-2">
                  <dt className="text-xs font-semibold uppercase text-ink-subtle">
                    Drop-off Details
                  </dt>
                  <dd className="mt-0.5 text-ink-muted">{dropoffDetails.trim()}</dd>
                </div>
              ) : null}
              {notes.trim() ? (
                <div className="sm:col-span-2">
                  <dt className="text-xs font-semibold uppercase text-ink-subtle">Notes</dt>
                  <dd className="mt-0.5 text-ink-muted">{notes.trim()}</dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-ink">
                  Donor or Organization Name *
                  <input
                    type="text"
                    required
                    value={donorName}
                    onChange={(event) => setDonorName(event.target.value)}
                    placeholder="Enter donor name"
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-medium text-ink">
                  Donor Type
                  <select
                    value={donorType}
                    onChange={(event) =>
                      setDonorType(
                        event.target.value as
                          | 'Individual'
                          | 'Corporate'
                          | 'Community Drive',
                      )
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                  >
                    <option value="Individual">Individual</option>
                    <option value="Corporate">Corporate</option>
                    <option value="Community Drive">Community Drive</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-ink">
                  Item Category
                  <select
                    value={category}
                    onChange={(event) =>
                      setCategory(event.target.value as ItemCategory)
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                  >
                    {ITEM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-medium text-ink">
                  Collection Centre *
                  <select
                    required
                    value={targetCentreId}
                    onChange={(event) => setCentreId(event.target.value)}
                    disabled={availableCentres.length === 0}
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none disabled:opacity-60"
                  >
                    {availableCentres.length === 0 ? (
                      <option value="">No operational centres available</option>
                    ) : (
                      availableCentres.map((centre) => {
                        const freeCapacity = Math.max(
                          0,
                          centre.capacityMax - centre.capacityUsed,
                        )
                        return (
                          <option key={centre.id} value={centre.id}>
                            {centre.name} ({formatNumber(freeCapacity)} units free)
                          </option>
                        )
                      })
                    )}
                  </select>
                </label>
              </div>

              <label className="block text-xs font-medium text-ink">
                Item Description *
                <input
                  type="text"
                  required
                  value={itemLabel}
                  onChange={(event) => setItemLabel(event.target.value)}
                  placeholder="e.g. Insulated Winter Parkas"
                  className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-ink">
                  Quantity *
                  <input
                    type="number"
                    min={1}
                    max={2000}
                    required
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm tabular-nums text-ink focus:border-forest-600 focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-medium text-ink">
                  Unit
                  <select
                    value={unit}
                    onChange={(event) =>
                      setUnit(event.target.value as (typeof UNIT_OPTIONS)[number])
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                  >
                    {UNIT_OPTIONS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-ink">
                  Condition
                  <select
                    value={condition}
                    onChange={(event) =>
                      setCondition(event.target.value as ItemCondition)
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                  >
                    <option value="New">New</option>
                    <option value="Like New">Like New</option>
                    <option value="Inspected Good">Inspected Good</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-ink">
                  Size Range *
                  <input
                    type="text"
                    required
                    value={sizeSummary}
                    onChange={(event) => setSizeSummary(event.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-ink">
                Drop-off Details (Optional)
                <textarea
                  rows={2}
                  maxLength={300}
                  value={dropoffDetails}
                  onChange={(event) => setDropoffDetails(event.target.value)}
                  placeholder="Preferred drop-off window, packaging count, or vehicle arrival notes"
                  className="mt-1.5 w-full rounded-xl border border-border-warm bg-canvas p-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                />
              </label>

              <label className="block text-xs font-medium text-ink">
                Intake Notes (Optional)
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Packaging, storage shelf, or special sorting notes"
                  className="mt-1.5 w-full rounded-xl border border-border-warm bg-canvas p-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                />
              </label>
            </>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-border-warm pt-4">
            {reviewStep ? (
              <Button
                variant="ghost"
                disabled={isSubmitting}
                onClick={() => setReviewStep(false)}
              >
                Back to Edit
              </Button>
            ) : (
              <Button
                variant="ghost"
                disabled={isSubmitting}
                onClick={() => {
                  setIsModalOpen(false)
                  if (activeTabParam === 'register') {
                    setSearchParams({}, { replace: true })
                  }
                }}
              >
                Cancel
              </Button>
            )}

            <Button
              type="submit"
              variant="primary"
              disabled={isSubmitting || availableCentres.length === 0}
            >
              {isSubmitting
                ? 'Submitting...'
                : reviewStep
                  ? 'Confirm & Submit'
                  : 'Review Donation'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
