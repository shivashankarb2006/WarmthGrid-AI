import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { OperationalAllocationPanel } from '../components/allocation/OperationalAllocationPanel'
import { PageHeader } from '../components/layout/PageHeader'
import { Button } from '../components/ui/Button'

export function AllocationPage() {
  const { isDemoDataMode } = useWarmthGrid()
  return (
    <div className="space-y-6">
      <PageHeader
        title="Smart Allocation Workspace"
        description={
          isDemoDataMode
            ? 'Compare isolated DEMO sample stock against open sample shelter demand with transparent deterministic scoring.'
            : 'Compare live AWS winter stock against open shelter demand and inspect deterministic scoring explanations.'
        }
        badgeLabel={isDemoDataMode ? 'DEMO · Rule-Based Engine' : 'AWS Rule-Based Engine'}
        badgeTone={isDemoDataMode ? 'amber' : 'forest'}
        actions={
          <Link to="/deliveries">
            <Button variant="outline" size="md">
              View Staged Deliveries
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Link>
        }
      />

      <OperationalAllocationPanel />
    </div>
  )
}
