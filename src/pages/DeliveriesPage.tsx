import { Link } from 'react-router-dom'
import { useAuth } from '../app/useAuth'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { OperationalDeliveryPanel } from '../components/deliveries/OperationalDeliveryPanel'
import { PageHeader } from '../components/layout/PageHeader'
import { Button } from '../components/ui/Button'

export function DeliveriesPage() {
  const { user } = useAuth()
  const { isDemoDataMode, isDevAuthBypassDemo } = useWarmthGrid()
  const canOpenVolunteers =
    (isDevAuthBypassDemo && !user) ||
    (user?.groups.some((group) => ['Admins', 'Volunteers'].includes(group)) ?? false)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Delivery Tracking"
        description={
          isDemoDataMode
            ? 'Inspect simulated DEMO staged deliveries across Pending, Assigned, and Simulated Complete stages. No real-world deliveries occurred.'
            : 'Monitor authorized AWS winter supply runs across Pending, Assigned, and Completed handoff stages.'
        }
        badgeLabel={isDemoDataMode ? 'DEMO · Simulated Runs' : 'AWS Live Data'}
        badgeTone={isDemoDataMode ? 'amber' : 'forest'}
        actions={
          canOpenVolunteers ? (
            <Link to="/volunteers">
              <Button variant="outline" size="md">
                Manage Volunteer Dispatch
              </Button>
            </Link>
          ) : null
        }
      />

      <OperationalDeliveryPanel />
    </div>
  )
}
