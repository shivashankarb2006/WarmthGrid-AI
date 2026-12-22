import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, type BadgeTone } from '../components/ui/Badge'
import { PageHeader } from '../components/layout/PageHeader'
import { isLocalDemoMode } from '../app/demoMode'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { useRoleApplications } from '../app/RoleApplicationsContext'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { listMyRoleApplications } from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'
import type { RoleApplication, RoleApplicationStatus } from '../types/roleApplication'

function statusTone(status: RoleApplicationStatus): BadgeTone {
  if (status === 'Approved') return 'forest'
  if (status === 'Rejected') return 'danger'
  if (status === 'UnderReview') return 'teal'
  return 'amber'
}

export function MyApplicationsPage() {
  const demo = isLocalDemoMode()
  const { isDemoDataMode, dataSourceVersion, setDataSourceMode } = useWarmthGrid()
  const { applications: demoApps } = useRoleApplications()
  const [records, setRecords] = useState<RoleApplication[]>([])
  const [loading, setLoading] = useState(!demo && !isDemoDataMode)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const visibleRecords = demo ? demoApps : records
  useEffect(() => {
    if (demo || isDemoDataMode) return
    let active = true
    void Promise.resolve().then(() => { if (active) { setLoading(true); setError('') }; return listMyRoleApplications() }).then((items) => { if (active) setRecords(items as RoleApplication[]) }).catch((cause: unknown) => { if (active) setError(toUserFacingError(cause, 'Applications could not be loaded.')) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [demo, isDemoDataMode, dataSourceVersion, demoApps, retry])
  if (isDemoDataMode && !demo) {
    return <div className="mx-auto max-w-4xl space-y-5"><PageHeader title="My Applications" description="Track application status and administrator feedback." badgeLabel="DEMO · Live Action Paused" badgeTone="amber" /><DemoModePausedCard featureName="My Applications" onSwitchToLive={() => setDataSourceMode('live')} /></div>
  }
  return <div className="mx-auto max-w-4xl space-y-5"><PageHeader title="My Applications" description="Track application status and administrator feedback." badgeLabel={demo ? 'Local Demo Mode' : 'Your Cognito account only'} />
    {demo ? <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Demonstration records are local to this browser session and are not AWS applications.</p> : null}
    {loading ? <p role="status" className="rounded-xl bg-surface p-5">Loading your applications…</p> : null}
    {error ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error}<button type="button" className="ml-3 underline" onClick={() => setRetry((n) => n + 1)}>Retry</button></div> : null}
    {!loading && !error && visibleRecords.length === 0 ? <div className="rounded-2xl border border-dashed border-border-warm p-8 text-center"><h2 className="font-semibold">No applications yet</h2><p className="mt-1 text-sm text-ink-muted">Your submissions will appear here.</p><Link to="/request-access" className="mt-4 inline-block font-semibold text-forest-800 underline">Request access</Link></div> : null}
    <section className="space-y-4">{visibleRecords.map((record) => { let history: Array<{ status?: string; timestamp?: string; remarks?: string }> = []; try { history = JSON.parse(record.reviewHistoryJson) as typeof history } catch { history = [] }; return <article key={record.id} className="rounded-2xl border border-border-warm bg-surface p-5"><div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{record.applicationType === 'Volunteer' ? 'Volunteer' : 'Shelter Coordinator'} application</h2><p className="mt-1 text-xs text-ink-muted">Reference: {record.id} · Submitted {new Date(record.createdAt).toLocaleString()}</p></div><Badge tone={statusTone(record.status)}>{record.status === 'UnderReview' ? 'Under Review' : record.status}</Badge></div>{record.adminRemarks ? <p className="mt-3 text-sm"><strong>Administrator remarks:</strong> {record.adminRemarks}</p> : null}{record.rejectionReason ? <p className="mt-2 text-sm text-red-800"><strong>Rejection reason:</strong> {record.rejectionReason}</p> : null}{record.status === 'Approved' ? <p role="status" className="mt-3 rounded-lg bg-forest-50 p-3 text-sm text-forest-900">Approved. Sign out and sign back in to refresh your Cognito role claims and role navigation.</p> : null}<details className="mt-3"><summary className="cursor-pointer text-sm font-medium">Application history</summary><ul className="mt-2 space-y-1 text-xs text-ink-muted">{history.map((entry, index) => <li key={`${entry.timestamp}-${index}`}>{entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '—'} · {entry.status ?? 'Updated'}{entry.remarks ? ` · ${entry.remarks}` : ''}</li>)}</ul></details></article> })}</section>
  </div>
}
