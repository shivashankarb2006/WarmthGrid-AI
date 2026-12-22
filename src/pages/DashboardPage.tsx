import { Package, Sparkles, Truck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../app/useAuth'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { OperationalDashboardPanel } from '../components/dashboard/OperationalDashboardPanel'
import { PageHeader } from '../components/layout/PageHeader'
import { Button } from '../components/ui/Button'

export function DashboardPage() {
  const { user } = useAuth()
  const { isDemoDataMode, isDevAuthBypassDemo } = useWarmthGrid()
  const groups = user?.groups ?? []
  const isAdmin = groups.includes('Admins') || (isDevAuthBypassDemo && !user)
  const isDonor = groups.includes('Donors')
  const isCoordinator = groups.includes('ShelterCoordinators')
  const isVolunteer = groups.includes('Volunteers')

  const title = isAdmin
    ? 'Admin Dashboard'
    : isCoordinator
      ? 'Shelter Dashboard'
      : isVolunteer
        ? 'Volunteer Dashboard'
        : 'Donor Dashboard'

  const description = isDemoDataMode
    ? 'Isolated DEMO sample overview respecting your role scope. Zero real-world deliveries are represented and nothing is written to AWS.'
    : isAdmin
      ? 'Authorized operational overview of winter donation stock, shelter requests, volunteer readiness, and delivery fulfillment.'
      : isCoordinator
        ? 'Manage requests for your assigned shelters, monitor incoming deliveries, and view masked operational inventory.'
        : isVolunteer
          ? 'Track your assigned deliveries, confirm completions, and keep your availability status current.'
          : 'View your donation activity, submit winter supplies when centres are available, and track role applications.'

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        badgeLabel={isDemoDataMode ? 'DEMO · Sample Data' : 'AWS Live Data'}
        badgeTone={isDemoDataMode ? 'amber' : 'forest'}
        actions={
          <>
            {isDonor || isAdmin ? (
              <Link to="/donations?tab=register">
                <Button variant="outline" size="md">Log Donation</Button>
              </Link>
            ) : null}
            {isCoordinator ? (
              <>
                <Link to="/inventory">
                  <Button variant="outline" size="md">
                    <Package className="h-4 w-4" aria-hidden="true" />
                    Shelter Inventory
                  </Button>
                </Link>
                <Link to="/shelters">
                  <Button variant="primary" size="md">Shelter Requests</Button>
                </Link>
              </>
            ) : null}
            {isVolunteer && !isAdmin && !isCoordinator ? (
              <Link to="/deliveries">
                <Button variant="primary" size="md">
                  <Truck className="h-4 w-4" aria-hidden="true" />
                  Assigned Deliveries
                </Button>
              </Link>
            ) : null}
            {isAdmin ? (
              <Link to="/allocation">
                <Button variant="primary" size="md">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Smart Allocation
                </Button>
              </Link>
            ) : null}
          </>
        }
      />

      {isDonor && !isAdmin && !isCoordinator && !isVolunteer ? (
        <section className="flex flex-col gap-3 rounded-2xl border border-forest-200 bg-forest-50 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-forest-950">Interested in helping on the ground?</h2>
            <p className="mt-1 text-sm text-forest-800">
              Apply to join as a Volunteer or Shelter Coordinator. An administrator will review your application.
            </p>
          </div>
          <Link to="/request-access">
            <Button variant="primary">Request Access</Button>
          </Link>
        </section>
      ) : null}

      <OperationalDashboardPanel />
    </div>
  )
}
