import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, RefreshCw } from 'lucide-react'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card, CardHeader } from '../components/ui/Card'
import { EmptyState } from '../components/ui/EmptyState'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import { listOperationalActivity } from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'

interface FeedRow {
  id: string
  type: string
  title: string
  detail: string
  timestampLabel: string
  createdAt?: string | null
}

const ACTIVITY_TYPES = [
  'donation',
  'request',
  'allocation',
  'delivery',
] as const

export function AdminActivityPage() {
  const {
    isDemoDataMode,
    dataSourceVersion,
    demoDataLoaded,
    activities: demoActivities,
    resetDemoState,
  } = useWarmthGrid()
  const [items, setItems] = useState<FeedRow[]>([])
  const [typeFilter, setTypeFilter] = useState('')
  const [nextToken, setNextToken] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const requestSequence = useRef(0)

  const loadFeed = useCallback(
    async (token?: string, append = false) => {
      const sequence = ++requestSequence.current
      if (isDemoDataMode) {
        setItems([])
        setNextToken(null)
        setError(null)
        setLoading(false)
        setLoadingMore(false)
        return
      }
      if (append) setLoadingMore(true)
      else {
        setLoading(true)
        setError(null)
      }
      try {
        const page = await listOperationalActivity({
          type: (typeFilter || undefined) as
            | (typeof ACTIVITY_TYPES)[number]
            | undefined,
          limit: 30,
          nextToken: token,
        })
        if (sequence !== requestSequence.current) return
        const safe: FeedRow[] = (page?.items ?? [])
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .map((r) => ({
            id: r.id,
            type: r.type,
            title: r.title,
            detail: r.detail,
            timestampLabel: r.timestampLabel,
            createdAt: r.createdAt,
          }))
        setItems((prev) => (append ? [...prev, ...safe] : safe))
        setNextToken(page?.nextToken ?? null)
      } catch (err) {
        if (sequence !== requestSequence.current) return
        if (!append) setItems([])
        setError(toUserFacingError(err, 'Could not load activity feed.'))
      } finally {
        if (sequence === requestSequence.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [isDemoDataMode, typeFilter],
  )

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) return loadFeed()
    })
    return () => {
      active = false
    }
  }, [loadFeed, dataSourceVersion])

  const activeItems = useMemo<FeedRow[]>(() => {
    if (!isDemoDataMode) return items
    return demoActivities
      .filter((row) => !typeFilter || row.type === typeFilter)
      .map((row) => ({
        id: row.id,
        type: row.type,
        title: row.title,
        detail: row.detail,
        timestampLabel: row.timestampLabel,
      }))
  }, [isDemoDataMode, items, demoActivities, typeFilter])

  const effectiveLoading = isDemoDataMode ? !demoDataLoaded : loading
  const effectiveError = isDemoDataMode ? null : error

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity Feed"
        description={
          isDemoDataMode
            ? 'Simulated local DEMO activity entries — zero AWS events are read or modified.'
            : 'Chronological audit trail of verified AWS backend operations.'
        }
        badgeLabel={isDemoDataMode ? 'DEMO · Sample Data' : 'Cognito Admins group required'}
        badgeTone={isDemoDataMode ? 'amber' : 'forest'}
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={effectiveLoading}
            onClick={() => (isDemoDataMode ? resetDemoState() : void loadFeed())}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${effectiveLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isDemoDataMode ? 'Reset Demo' : 'Refresh'}
          </Button>
        }
      />

      {effectiveError ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <p className="font-semibold">Could not load activity feed</p>
          <p className="mt-1 text-xs">{effectiveError}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void loadFeed()}
          >
            Retry
          </Button>
        </div>
      ) : null}

      <Card>
        <CardHeader
          title={isDemoDataMode ? 'Recent Sample Events (DEMO)' : 'Recent Events'}
          subtitle={
            isDemoDataMode
              ? 'Local sample timeline mirroring ActivityLog structure.'
              : 'Powered by the chronological ActivityLog index.'
          }
          action={
            <select
              aria-label="Filter activity by type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-9 rounded-xl border border-border-warm bg-canvas px-3 text-xs text-ink focus:border-forest-600 focus:outline-none"
            >
              <option value="">All event types</option>
              {ACTIVITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          }
        />
        <div className="p-5">
          {effectiveLoading ? (
            <LoadingSkeleton variant="table" rows={4} />
          ) : activeItems.length === 0 ? (
            <EmptyState
              icon={<Activity className="h-6 w-6" />}
              title="No activity recorded yet"
              description="Actions such as donation registrations, shelter requests, allocations, and deliveries will appear here."
            />
          ) : (
            <ol className="space-y-3">
              {activeItems.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl border border-border-warm bg-canvas p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {isDemoDataMode ? <Badge tone="amber">DEMO</Badge> : null}
                      <Badge tone="teal">{item.type}</Badge>
                      <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                    </div>
                    <span className="text-xs text-ink-subtle">
                      {item.createdAt
                        ? new Date(item.createdAt).toLocaleString()
                        : item.timestampLabel}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-ink-muted">{item.detail}</p>
                </li>
              ))}
            </ol>
          )}

          {!isDemoDataMode && nextToken ? (
            <div className="mt-5 flex justify-center">
              <Button
                variant="outline"
                size="sm"
                disabled={loadingMore}
                onClick={() => void loadFeed(nextToken, true)}
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          ) : null}
        </div>
      </Card>
    </div>
  )
}
