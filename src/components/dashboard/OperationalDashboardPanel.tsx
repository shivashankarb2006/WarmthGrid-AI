import {
  Activity,
  AlertCircle,
  ArrowRight,
  Building2,
  HeartHandshake,
  PackageCheck,
  RefreshCw,
  Truck,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../app/useAuth'
import { ITEM_CATEGORIES } from '../../data/categories'
import {
  listAllOperationalDonations,
  listAuthorizedAllocations,
  listAuthorizedDeliveries,
  listAuthorizedShelterRequests,
  listAuthorizedShelters,
  listAuthorizedVolunteers,
  listMyDonations,
  listOperationalActivity,
} from '../../lib/api'
import { toUserFacingError } from '../../lib/apiErrors'
import type { UrgencyLevel } from '../../types/domain'
import { formatNumber, urgencyLabelMap, urgencyRank } from '../../utils/formatters'
import { CategoryBarChart } from '../charts/CategoryBarChart'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card, CardHeader } from '../ui/Card'
import { EmptyState } from '../ui/EmptyState'
import { LoadingSkeleton } from '../ui/LoadingSkeleton'
import { ProgressBar } from '../ui/ProgressBar'
import { StatCard } from '../ui/StatCard'

interface MetricCardData {
  label: string
  value: string
  detail: string
  tone: 'forest' | 'teal' | 'amber'
  icon: typeof HeartHandshake
}

interface QueryOutcome {
  label: string
  value: unknown
  error: string | null
}

const URGENCY_TONE: Record<UrgencyLevel, 'danger' | 'amber' | 'teal' | 'forest'> = {
  critical: 'danger',
  high: 'amber',
  moderate: 'teal',
  fulfilled: 'forest',
}

export function OperationalDashboardPanel() {
  const { user } = useAuth()
  const [metrics, setMetrics] = useState<MetricCardData[]>([])
  const [unavailableLabels, setUnavailableLabels] = useState<string[]>([])
  const [categoryBars, setCategoryBars] = useState<
    Array<{ label: string; value: number; tone: 'forest' | 'teal' | 'amber' }>
  >([])
  const [urgentRequests, setUrgentRequests] = useState<
    Array<{
      id: string
      shelterName: string
      category: string
      quantityRequested: number
      quantityFulfilled: number
      urgency: UrgencyLevel
      neededBy: string
    }>
  >([])
  const [requestsLoaded, setRequestsLoaded] = useState(false)
  const [donationsLoaded, setDonationsLoaded] = useState(false)
  const [activity, setActivity] = useState<
    Array<{ id: string; type: string; title: string; detail: string; timestampLabel: string }>
  >([])
  const [activityLoaded, setActivityLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [errors, setErrors] = useState<string[]>([])
  const requestSequence = useRef(0)

  const groups = user?.groups ?? []
  const isAdmin = groups.includes('Admins')
  const isCoordinator = groups.includes('ShelterCoordinators')
  const isVolunteer = groups.includes('Volunteers')
  const isDonor = groups.includes('Donors')
  const operational = isAdmin || isCoordinator

  const refresh = useCallback(async () => {
    const sequence = ++requestSequence.current
    setLoading(true)
    setErrors([])
    setUnavailableLabels([])
    setMetrics([])
    setCategoryBars([])
    setUrgentRequests([])
    setRequestsLoaded(false)
    setDonationsLoaded(false)
    setActivity([])
    setActivityLoaded(false)

    try {
      const output: MetricCardData[] = []
      const failedLabels: string[] = []
      const tasks: Array<[string, () => Promise<unknown>]> = [
        ['Recent activity', () => listOperationalActivity({ limit: 8 })],
      ]

      if (operational) {
        tasks.push(
          ['Donation inventory', () => listAllOperationalDonations({ onlyAvailable: false })],
          ['Shelters', listAuthorizedShelters],
          ['Shelter requests', listAuthorizedShelterRequests],
          ['Allocations', listAuthorizedAllocations],
        )
      }
      if (isAdmin || isVolunteer) tasks.push(['Volunteer profiles', listAuthorizedVolunteers])
      if (isAdmin || isVolunteer || isCoordinator) tasks.push(['Deliveries', listAuthorizedDeliveries])
      if (isDonor && !operational) tasks.push(['My donations', listMyDonations])

      const results = await Promise.all(
        tasks.map(async ([label, query]): Promise<QueryOutcome> => {
          try {
            return { label, value: await query(), error: null }
          } catch (queryError) {
            return {
              label,
              value: null,
              error: toUserFacingError(queryError, `${label} could not be loaded.`),
            }
          }
        }),
      )
      if (sequence !== requestSequence.current) return

      const resultByLabel = new Map(results.map((result) => [result.label, result]))
      const getValue = <T,>(label: string) => resultByLabel.get(label)?.value as T | undefined
      const queryErrors = results
        .filter((result) => result.error)
        .map(({ label, error: message }) => {
          failedLabels.push(label)
          return `${label}: ${message}`
        })

      const activityResult = getValue<Awaited<ReturnType<typeof listOperationalActivity>>>('Recent activity')
      if (activityResult) {
        setActivityLoaded(true)
        setActivity(
          (activityResult.items ?? [])
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .map((item) => ({
              id: item.id,
              type: item.type,
              title: item.title,
              detail: item.detail,
              timestampLabel: item.timestampLabel,
            })),
        )
      }

      if (operational) {
        const donations = getValue<Awaited<ReturnType<typeof listAllOperationalDonations>>>('Donation inventory')
        if (donations) {
          const validDonations = donations
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .filter((item) => item.status !== 'cancelled')
          setDonationsLoaded(true)
          output.push({
            label: 'Donation Batches',
            value: formatNumber(validDonations.length),
            detail: validDonations.length === 0 ? 'No active donation batches yet' : 'Authorized AWS inventory',
            tone: 'forest',
            icon: HeartHandshake,
          })
          output.push({
            label: 'Units Available',
            value: formatNumber(validDonations.reduce((sum, item) => sum + item.quantityAvailable, 0)),
            detail: 'Available across registered centres',
            tone: 'teal',
            icon: PackageCheck,
          })
          if (validDonations.length > 0) {
            setCategoryBars(
              ITEM_CATEGORIES.map((category, idx) => ({
                label: category,
                value: validDonations
                  .filter((item) => item.category === category)
                  .reduce((sum, item) => sum + item.quantityAvailable, 0),
                tone: idx % 3 === 0 ? 'forest' : idx % 3 === 1 ? 'teal' : 'amber',
              })),
            )
          }
        }

        const shelters = getValue<Awaited<ReturnType<typeof listAuthorizedShelters>>>('Shelters')
        const shelterList = shelters?.filter((item): item is NonNullable<typeof item> => Boolean(item)) ?? []
        const shelterNameMap = new Map(shelterList.map((item) => [item.id, item.name]))
        if (shelters) {
          output.push({
            label: 'Authorized Shelters',
            value: formatNumber(shelterList.length),
            detail: shelterList.length === 0 ? 'No shelters assigned yet' : 'Visible to your account',
            tone: 'forest',
            icon: Building2,
          })
        }

        const requests = getValue<Awaited<ReturnType<typeof listAuthorizedShelterRequests>>>('Shelter requests')
        if (requests) {
          const validRequests = requests.filter((item): item is NonNullable<typeof item> => Boolean(item))
          const openRequests = validRequests.filter(
            (item) => item.urgency !== 'fulfilled' && item.quantityFulfilled < item.quantityRequested,
          )
          const criticalCount = openRequests.filter((item) => item.urgency === 'critical').length
          setRequestsLoaded(true)
          output.push({
            label: 'Open Requests',
            value: formatNumber(openRequests.length),
            detail: `${criticalCount} critical cold-weather needs`,
            tone: 'amber',
            icon: AlertCircle,
          })
          setUrgentRequests(
            [...openRequests]
              .sort((a, b) => urgencyRank(a.urgency) - urgencyRank(b.urgency))
              .slice(0, 5)
              .map((req) => ({
                id: req.id,
                shelterName: shelterNameMap.get(req.shelterId) ?? 'Partner Shelter',
                category: req.category,
                quantityRequested: req.quantityRequested,
                quantityFulfilled: req.quantityFulfilled,
                urgency: req.urgency,
                neededBy: req.neededBy,
              })),
          )
        }

        const allocations = getValue<Awaited<ReturnType<typeof listAuthorizedAllocations>>>('Allocations')
        if (allocations) {
          const approvedCount = allocations
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .filter((item) => item.status === 'approved').length
          output.push({
            label: 'Approved Allocations',
            value: formatNumber(approvedCount),
            detail: 'Staged allocation records',
            tone: 'teal',
            icon: PackageCheck,
          })
        }
      }

      if (isAdmin || isVolunteer) {
        const volunteers = getValue<Awaited<ReturnType<typeof listAuthorizedVolunteers>>>('Volunteer profiles')
        if (volunteers) {
          const validVols = volunteers.filter((item): item is NonNullable<typeof item> => Boolean(item))
          output.push({
            label: isAdmin ? 'Volunteer Profiles' : 'My Volunteer Profile',
            value: formatNumber(validVols.length),
            detail: `${validVols.filter((item) => item.availability === 'available').length} currently available`,
            tone: 'teal',
            icon: Users,
          })
        }
      }

      if (isAdmin || isVolunteer || isCoordinator) {
        const deliveries = getValue<Awaited<ReturnType<typeof listAuthorizedDeliveries>>>('Deliveries')
        if (deliveries) {
          const visibleDeliveries = deliveries.filter((item): item is NonNullable<typeof item> => Boolean(item))
          output.push({
            label: 'Visible Deliveries',
            value: formatNumber(visibleDeliveries.length),
            detail: `${visibleDeliveries.filter((item) => item.status === 'pending').length} pending · ${visibleDeliveries.filter((item) => item.status === 'assigned').length} assigned · ${visibleDeliveries.filter((item) => item.status === 'completed').length} completed`,
            tone: 'forest',
            icon: Truck,
          })
        }
      }

      if (isDonor && !operational) {
        const donations = getValue<Awaited<ReturnType<typeof listMyDonations>>>('My donations')
        if (donations) {
          const ownDonations = donations.filter((item): item is NonNullable<typeof item> => Boolean(item))
          output.push({
            label: 'My Donation Records',
            value: formatNumber(ownDonations.length),
            detail: ownDonations.length === 0 ? 'No donations submitted yet' : 'Records owned by your account',
            tone: 'forest',
            icon: HeartHandshake,
          })
          output.push({
            label: 'My Available Units',
            value: formatNumber(ownDonations.reduce((sum, item) => sum + item.quantityAvailable, 0)),
            detail: 'Available units from your donations',
            tone: 'teal',
            icon: PackageCheck,
          })
        }
      }

      setMetrics(output)
      setUnavailableLabels(failedLabels)
      setErrors(queryErrors)
    } catch (loadError) {
      if (sequence !== requestSequence.current) return
      setErrors([toUserFacingError(loadError, 'Unable to load authorized AWS dashboard data.')])
      setMetrics([])
      setActivity([])
    } finally {
      if (sequence === requestSequence.current) setLoading(false)
    }
  }, [isAdmin, isCoordinator, isDonor, isVolunteer, operational])

  useEffect(() => {
    // Starts authorized asynchronous AWS reads; state updates resolve after completion.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    return () => { requestSequence.current += 1 }
  }, [refresh, user?.id])

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-end">
          <Button variant="outline" size="sm" disabled>
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Loading AWS data…
          </Button>
        </div>
        <LoadingSkeleton variant="cards" rows={3} />
      </div>
    )
  }

  return (
    <div className="space-y-6" aria-label="Authorized AWS operational overview">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          Showing live records authorized for your Cognito role. Failed sources are reported as unavailable rather than zero.
        </p>
        <Button variant="outline" size="sm" onClick={() => void refresh()}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Data
        </Button>
      </div>

      {errors.length > 0 ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-semibold">Some AWS data sources could not be loaded</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-rose-800">
            {errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
          {unavailableLabels.length > 0 ? (
            <p className="mt-2 text-xs text-rose-800">
              Unavailable metrics omitted: {unavailableLabels.join(', ')}.
            </p>
          ) : null}
        </div>
      ) : null}

      {metrics.length > 0 ? (
        <section aria-label="Key operational metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {metrics.map((metric) => {
            const Icon = metric.icon
            return (
              <StatCard
                key={metric.label}
                label={metric.label}
                value={metric.value}
                hint={metric.detail}
                icon={<Icon className="h-5 w-5" />}
                tone={metric.tone}
              />
            )
          })}
        </section>
      ) : errors.length === 0 ? (
        <EmptyState
          title="No operational metrics available"
          description="Your account currently has no accessible operational records in AWS."
        />
      ) : null}

      {operational ? (
        <section className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-6">
            <CardHeader
              title="Available Stock by Category"
              subtitle="Live AWS inventory totals across registered collection centres"
              action={
                isAdmin ? (
                  <Link
                    to="/donations"
                    className="inline-flex items-center gap-1 text-xs font-medium text-forest-700 hover:underline"
                  >
                    Inventory
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                ) : null
              }
            />
            <div className="p-5">
              {!donationsLoaded ? (
                <p className="text-sm text-rose-800">
                  Inventory data is currently unavailable.
                </p>
              ) : categoryBars.length > 0 ? (
                <CategoryBarChart items={categoryBars} />
              ) : (
                <EmptyState
                  icon={<PackageCheck className="h-5 w-5" />}
                  title="No donation inventory yet"
                  description="Available stock by category will appear once verified donations are registered."
                />
              )}
            </div>
          </Card>

          <Card className="lg:col-span-6">
            <CardHeader
              title="Urgent Shelter Requirements"
              subtitle="Authorized open requests ordered by severity"
              action={
                <Link
                  to="/shelters"
                  className="inline-flex items-center gap-1 text-xs font-medium text-forest-700 hover:underline"
                >
                  All Shelters
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              }
            />
            {!requestsLoaded ? (
              <div className="p-5 text-sm text-rose-800">
                Shelter request data is currently unavailable.
              </div>
            ) : urgentRequests.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<Building2 className="h-5 w-5" />}
                  title="No open shelter requests"
                  description="When authorized shelters submit winter supply requests, urgent items appear here."
                />
              </div>
            ) : (
              <div className="divide-y divide-border-warm/80">
                {urgentRequests.map((req) => {
                  const remaining = Math.max(0, req.quantityRequested - req.quantityFulfilled)
                  return (
                    <div key={req.id} className="space-y-2.5 p-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-ink">{req.shelterName}</span>
                            <Badge tone={URGENCY_TONE[req.urgency]} dot>
                              {urgencyLabelMap[req.urgency]}
                            </Badge>
                          </div>
                          <p className="mt-1 text-xs text-ink-muted">
                            {req.category} · {remaining} units still needed · Due {req.neededBy}
                          </p>
                        </div>
                        {isAdmin ? (
                          <Link to="/allocation">
                            <Button variant="outline" size="sm">Match Stock</Button>
                          </Link>
                        ) : (
                          <Link to="/shelters">
                            <Button variant="outline" size="sm">View Request</Button>
                          </Link>
                        )}
                      </div>
                      <ProgressBar
                        value={req.quantityFulfilled}
                        max={req.quantityRequested}
                        tone={req.urgency === 'critical' ? 'amber' : 'teal'}
                        label={`${req.quantityFulfilled} of ${req.quantityRequested} allocated`}
                        showPercent
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </Card>
        </section>
      ) : null}

      <Card>
        <CardHeader
          title="Recent Operational Activity"
          subtitle="Latest sanitized entries from AWS ActivityLog"
          action={<Activity className="h-4 w-4 text-ink-subtle" aria-hidden="true" />}
        />
        {!activityLoaded ? (
          <div className="p-5 text-sm text-rose-800">
            Activity feed is currently unavailable.
          </div>
        ) : activity.length === 0 ? (
          <div className="p-5">
            <p role="status" className="text-sm text-ink-muted">
              No operational activity has been logged in AWS yet.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border-warm/80">
            {activity.map((item) => (
              <li key={item.id} className="flex items-start gap-3 p-4">
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                    item.type === 'request'
                      ? 'bg-amber-50 text-amber-600'
                      : item.type === 'allocation'
                        ? 'bg-teal-50 text-teal-600'
                        : 'bg-forest-50 text-forest-700'
                  }`}
                  aria-hidden="true"
                >
                  {item.type === 'request' ? (
                    <AlertCircle className="h-4 w-4" />
                  ) : item.type === 'delivery' ? (
                    <Truck className="h-4 w-4" />
                  ) : (
                    <HeartHandshake className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{item.title}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">{item.detail}</p>
                  <p className="mt-1 text-[11px] text-ink-subtle">{item.timestampLabel}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
