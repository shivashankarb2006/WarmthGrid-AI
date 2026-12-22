import { useWarmthGrid } from '../app/useWarmthGrid'
import { OperationalAnalyticsPanel } from '../components/dashboard/OperationalAnalyticsPanel'
import { PageHeader } from '../components/layout/PageHeader'

export function AnalyticsPage() {
  const { isDemoDataMode } = useWarmthGrid()
  return (
    <div className="space-y-6">
      <PageHeader
        title="Impact Analytics"
        description={
          isDemoDataMode
            ? 'Dynamically computed totals from isolated DEMO sample donations, requests, allocations, staged deliveries, and volunteers.'
            : 'Live operational totals calculated directly from authorized AWS donation, request, allocation, delivery, and volunteer records.'
        }
        badgeLabel={isDemoDataMode ? 'Admins Only · DEMO Sample Data' : 'Admins Only · AWS Live Data'}
        badgeTone={isDemoDataMode ? 'amber' : 'forest'}
      />

      <OperationalAnalyticsPanel />
    </div>
  )
}
