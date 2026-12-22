import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Building2, Loader2, Plus, RefreshCw } from 'lucide-react'
import { useAuth } from '../app/useAuth'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { Badge } from '../components/ui/Badge'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { client, listOperationalCentres } from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'
import type { CollectionCentre } from '../types/domain'

interface CentreForm {
  name: string
  district: string
  address: string
  capacityMax: string
  operatingHours: string
  leadName: string
}

const initialForm: CentreForm = {
  name: '',
  district: '',
  address: '',
  capacityMax: '',
  operatingHours: '',
  leadName: '',
}

export function AdminCentresPage() {
  const { user } = useAuth()
  const {
    isDemoDataMode,
    dataSourceVersion,
    centres: demoCentres,
    setDataSourceMode,
  } = useWarmthGrid()
  const [centres, setCentres] = useState<CollectionCentre[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState('')
  const [form, setForm] = useState<CentreForm>(initialForm)
  const [editingCentreId, setEditingCentreId] = useState<string | null>(null)

  const isAdmin = user?.groups.includes('Admins') ?? false

  const loadCentres = useCallback(async () => {
    if (!isAdmin || isDemoDataMode) {
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)

    try {
      setCentres(
        (await listOperationalCentres()).map((centre) => ({
          id: centre.id,
          name: centre.name,
          district: centre.district,
          address: centre.address,
          capacityUsed: centre.capacityUsed,
          capacityMax: centre.capacityMax,
          operatingHours: centre.operatingHours,
          leadName: centre.leadName,
          status: centre.status,
        })),
      )
    } catch (err) {
      setError(toUserFacingError(err, 'Unable to load collection centres.'))
    } finally {
      setLoading(false)
    }
  }, [isAdmin, isDemoDataMode])

  useEffect(() => {
    // The loader awaits the read-only AppSync request before updating component state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadCentres()
  }, [loadCentres, dataSourceVersion])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    setSuccess('')

    if (!isAdmin) {
      setError('Only authorized Admin users can register centres.')
      return
    }

    const capacityMax = Number(form.capacityMax)

    if (
      !form.name.trim() ||
      !form.district.trim() ||
      !form.address.trim() ||
      !form.operatingHours.trim() ||
      !form.leadName.trim()
    ) {
      setError('Please complete all required fields.')
      return
    }

    if (!Number.isInteger(capacityMax) || capacityMax <= 0) {
      setError('Maximum capacity must be a positive whole number.')
      return
    }

    const existingCentre = editingCentreId
      ? centres.find((centre) => centre.id === editingCentreId)
      : undefined
    if (existingCentre && capacityMax < existingCentre.capacityUsed) {
      setError(
        `Maximum capacity (${capacityMax}) cannot be lower than current capacity used (${existingCentre.capacityUsed}).`,
      )
      return
    }

    setSaving(true)

    try {
      const input = {
          name: form.name.trim(),
          district: form.district.trim(),
          address: form.address.trim(),
          capacityMax,
          operatingHours: form.operatingHours.trim(),
          leadName: form.leadName.trim(),
      }
      const nextStatus: CollectionCentre['status'] = existingCentre
        ? existingCentre.capacityUsed / capacityMax >= 0.85
          ? 'near_capacity'
          : 'open'
        : 'open'
      const response = editingCentreId
        ? await client.models.CollectionCentre.update({ id: editingCentreId, ...input, status: nextStatus })
        : await client.models.CollectionCentre.create({ ...input, capacityUsed: 0, status: 'open' })
      const { data, errors } = response

      if (errors?.length) {
        throw new Error(errors.map((item) => item.message).join('; '))
      }

      if (!data) {
        throw new Error(
          editingCentreId
            ? 'AWS did not return the updated centre record.'
            : 'AWS did not return the created centre record.',
        )
      }

      setSuccess(editingCentreId
        ? `Collection centre "${data.name}" updated successfully.`
        : `Collection centre "${data.name}" registered successfully.`)
      setForm(initialForm)
      setEditingCentreId(null)
      await loadCentres()
      window.dispatchEvent(new Event('warmthgrid:refresh-centres'))
    } catch (err) {
      setError(toUserFacingError(err, 'Unable to register the collection centre.'))
    } finally {
      setSaving(false)
    }
  }

  const startEdit = (centre: CollectionCentre) => {
    setEditingCentreId(centre.id)
    setForm({
      name: centre.name,
      district: centre.district,
      address: centre.address,
      capacityMax: String(centre.capacityMax),
      operatingHours: centre.operatingHours,
      leadName: centre.leadName,
    })
    setError(null)
    setSuccess('')
  }

  if (!isAdmin) {
    return (
      <section className="rounded-2xl border border-red-200 bg-red-50 p-6">
        <h1 className="text-xl font-semibold text-red-900">
          Administrator access required
        </h1>
        <p className="mt-2 text-sm text-red-800">
          Your account does not belong to the Cognito Admins group.
          Collection centre registration is restricted to authorized
          administrators.
        </p>
      </section>
    )
  }

  if (isDemoDataMode) {
    return (
      <div className="space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-forest-700">Administration</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold text-ink">Collection Centres</h1>
              <Badge tone="amber" dot>DEMO · Sample Data</Badge>
            </div>
            <p className="mt-1 text-sm text-ink-subtle">
              Read-only preview of isolated DEMO collection centres. Live AWS centre registration is paused.
            </p>
          </div>
        </header>

        <DemoModePausedCard
          featureName="Collection Centre Registration & Editing"
          description="Below is a read-only preview of the isolated DEMO collection centres. Switch to Live AWS Mode to create or edit real Amazon DynamoDB collection centres."
          onSwitchToLive={() => setDataSourceMode('live')}
        />

        <section className="rounded-2xl border border-border-warm bg-surface p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-ink">Sample Collection Centres (DEMO)</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {demoCentres.map((centre) => (
              <article key={centre.id} className="rounded-xl border border-border-warm p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold text-ink">{centre.name}</h3>
                  <Badge tone="amber">DEMO</Badge>
                </div>
                <p className="mt-1 text-sm text-ink-subtle">{centre.district} · {centre.address}</p>
                <p className="mt-2 text-sm text-ink">Capacity: {centre.capacityUsed} / {centre.capacityMax}</p>
                <p className="text-sm text-ink-subtle">Hours: {centre.operatingHours}</p>
                <p className="text-sm text-ink-subtle">Centre lead: {centre.leadName}</p>
                <p className="mt-1 text-xs text-ink-subtle">Status: {centre.status === 'near_capacity' ? 'Near capacity' : 'Open'}</p>
              </article>
            ))}
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-forest-700">
            Administration
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-ink">
            Collection Centres
          </h1>
          <p className="mt-1 text-sm text-ink-subtle">
            Register and manage operational collection centre records.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCentres()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-border-warm bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-muted disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {success && (
        <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          {success}
        </div>
      )}

      <section className="rounded-2xl border border-border-warm bg-surface p-5 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <Plus className="h-5 w-5 text-forest-700" />
          <h2 className="text-lg font-semibold text-ink">
            {editingCentreId ? 'Edit Collection Centre' : 'Register a Collection Centre'}
          </h2>
        </div>

        <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm font-medium text-ink">
            Centre name *
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-xl border border-border-warm bg-canvas px-3 py-2.5"
              placeholder="Enter genuine centre name"
            />
          </label>

          <label className="space-y-1.5 text-sm font-medium text-ink">
            District *
            <input
              required
              value={form.district}
              onChange={(e) => setForm({ ...form, district: e.target.value })}
              className="w-full rounded-xl border border-border-warm bg-canvas px-3 py-2.5"
              placeholder="District"
            />
          </label>

          <label className="space-y-1.5 text-sm font-medium text-ink sm:col-span-2">
            Full address *
            <input
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-xl border border-border-warm bg-canvas px-3 py-2.5"
              placeholder="Full physical address"
            />
          </label>

          <label className="space-y-1.5 text-sm font-medium text-ink">
            Maximum capacity *
            <input
              required
              type="number"
              min="1"
              step="1"
              value={form.capacityMax}
              onChange={(e) => setForm({ ...form, capacityMax: e.target.value })}
              className="w-full rounded-xl border border-border-warm bg-canvas px-3 py-2.5"
              placeholder="Example: 500"
            />
          </label>

          <label className="space-y-1.5 text-sm font-medium text-ink">
            Operating hours *
            <input
              required
              value={form.operatingHours}
              onChange={(e) => setForm({ ...form, operatingHours: e.target.value })}
              className="w-full rounded-xl border border-border-warm bg-canvas px-3 py-2.5"
              placeholder="Example: 09:00–18:00"
            />
          </label>

          <label className="space-y-1.5 text-sm font-medium text-ink sm:col-span-2">
            Centre lead name *
            <input
              required
              value={form.leadName}
              onChange={(e) => setForm({ ...form, leadName: e.target.value })}
              className="w-full rounded-xl border border-border-warm bg-canvas px-3 py-2.5"
              placeholder="Responsible centre coordinator"
            />
          </label>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-forest-700 px-5 py-3 text-sm font-semibold text-white hover:bg-forest-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Building2 className="h-4 w-4" />
              )}
              {saving ? (editingCentreId ? 'Saving...' : 'Registering...') : editingCentreId ? 'Save Centre Changes' : 'Register Centre in AWS'}
            </button>
            {editingCentreId ? <button type="button" onClick={() => { setEditingCentreId(null); setForm(initialForm) }} className="ml-3 rounded-xl border border-border-warm px-4 py-3 text-sm font-medium text-ink">Cancel edit</button> : null}
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-border-warm bg-surface p-5 shadow-sm">
        <h2 className="text-lg font-semibold text-ink">
          Registered Operational Centres
        </h2>

        {loading ? (
          <p className="mt-4 text-sm text-ink-subtle">Loading centres...</p>
        ) : centres.length === 0 ? (
          <p className="mt-4 rounded-xl bg-canvas p-4 text-sm text-ink-subtle">
            No operational collection centres have been registered in AWS yet.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {centres.map((centre) => (
              <article
                key={centre.id}
                className="rounded-xl border border-border-warm p-4"
              >
                <h3 className="font-semibold text-ink">{centre.name}</h3>
                <p className="mt-1 text-sm text-ink-subtle">
                  {centre.district} · {centre.address}
                </p>
                <p className="mt-2 text-sm text-ink">
                  Capacity: {centre.capacityUsed} / {centre.capacityMax}
                </p>
                <p className="text-sm text-ink-subtle">
                  Hours: {centre.operatingHours}
                </p>
                <p className="text-sm text-ink-subtle">
                  Centre lead: {centre.leadName}
                </p>
                <p className="mt-1 text-xs text-ink-subtle">Status: {centre.status === 'near_capacity' ? 'Near capacity' : 'Open'}</p>
                <button type="button" onClick={() => startEdit(centre)} className="mt-3 rounded-lg border border-border-warm px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-muted">Edit centre details</button>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
