import { Truck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { OperationalDeliveryPanel } from '../components/deliveries/OperationalDeliveryPanel'
import { PageHeader } from '../components/layout/PageHeader'
import { Button } from '../components/ui/Button'

export function VolunteersPage() {
  const { isDemoDataMode } = useWarmthGrid()
  return (
    <div className="space-y-6">
      <PageHeader
        title="Volunteers & Dispatch"
        description={
          isDemoDataMode
            ? 'Explore isolated DEMO volunteer profiles, vehicle capacities, and simulated staged delivery assignments.'
            : 'Manage authorized volunteer profiles, availability, vehicle capacities, and pending delivery assignments in AWS.'
        }
        badgeLabel={isDemoDataMode ? 'DEMO · Sample Data' : 'AWS Live Data'}
        badgeTone={isDemoDataMode ? 'amber' : 'forest'}
        actions={
          <Link to="/deliveries">
            <Button variant="outline" size="md">
              <Truck className="h-4 w-4" aria-hidden="true" />
              Track Deliveries
            </Button>
          </Link>
        }
      />

      <OperationalDeliveryPanel />
    </div>
  )
}
