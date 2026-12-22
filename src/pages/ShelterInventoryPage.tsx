import { Building2, MapPin, Clock } from 'lucide-react'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { OperationalDonationInventory } from '../components/donations/OperationalDonationInventory'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge } from '../components/ui/Badge'
import { Card, CardHeader } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import { ProgressBar } from '../components/ui/ProgressBar'
import { formatNumber } from '../utils/formatters'

export function ShelterInventoryPage() {
  const {
    isDemoDataMode,
    demoDataLoaded,
    centres,
    operationalCentres,
    operationalCentresLoading,
    operationalCentresError,
  } = useWarmthGrid()

  const activeCentres = isDemoDataMode ? centres : operationalCentres
  const loading = isDemoDataMode ? !demoDataLoaded : operationalCentresLoading
  const error = isDemoDataMode ? null : operationalCentresError

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shelter Inventory"
        description={
          isDemoDataMode
            ? 'Read-only DEMO sample view of winter supplies across sample centres. Individual donor names are masked.'
            : 'Read-only operational view of available winter supplies across collection centres. Individual donor names are masked by the backend.'
        }
        badgeLabel={isDemoDataMode ? 'DEMO · Masked Inventory' : 'Authorized Inventory'}
        badgeTone={isDemoDataMode ? 'amber' : 'teal'}
      />

      <Card>
        <CardHeader
          title={isDemoDataMode ? 'Sample Collection Centres (DEMO)' : 'Collection Centres'}
          subtitle="Current capacity utilization across active centres."
        />
        <div className="p-5">
          {loading ? (
            <LoadingSkeleton variant="cards" rows={2} />
          ) : error ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              {error}
            </div>
          ) : activeCentres.length === 0 ? (
            <EmptyState
              icon={<Building2 className="h-6 w-6" />}
              title="No collection centres configured"
              description="Inventory hubs will appear here once an administrator registers a collection centre."
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {activeCentres.map((centre) => (
                <div
                  key={centre.id}
                  className="rounded-xl border border-border-warm bg-canvas p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold text-ink">{centre.name}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
                      <Badge tone={centre.status === 'near_capacity' ? 'amber' : 'forest'}>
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
                  </div>
                  <div className="mt-3">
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
        </div>
      </Card>

      <OperationalDonationInventory />
    </div>
  )
}
