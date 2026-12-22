import { useEffect, useState } from 'react'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge, type BadgeTone } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { Modal } from '../components/ui/Modal'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { listRoleApplications, reviewRoleApplication } from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'
import type { RoleApplication, RoleApplicationStatus, RoleApplicationType } from '../types/roleApplication'

const FIELD_LABELS: Record<string, string> = {
  applicantEmail: 'Email',
  phone: 'Phone',
  address: 'Address',
  city: 'City',
  district: 'District',
  availability: 'Availability',
  preferredActivities: 'Preferred Activities',
  skillsAndExperience: 'Skills & Experience',
  emergencyContact: 'Emergency Contact',
  shelterName: 'Shelter Name',
  organizationType: 'Organization Type',
  shelterCapacity: 'Shelter Capacity',
  residentsSupported: 'Residents Supported',
  contactPerson: 'Contact Person',
  registrationReference: 'Registration Reference',
  additionalInformation: 'Additional Information',
}

function statusTone(status: RoleApplicationStatus): BadgeTone {
  if (status === 'Approved') return 'forest'
  if (status === 'Rejected') return 'danger'
  if (status === 'UnderReview') return 'teal'
  return 'amber'
}

function parseHistory(raw: string): Array<{ status?: string; timestamp?: string; remarks?: string }> {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function AdminApplicationsPage() {
  const { isDemoDataMode, dataSourceVersion, setDataSourceMode } = useWarmthGrid()
  const [records, setRecords] = useState<RoleApplication[]>([])
  const [type, setType] = useState<RoleApplicationType | ''>('')
  const [status, setStatus] = useState<RoleApplicationStatus | ''>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [message, setMessage] = useState('')
  const [selected, setSelected] = useState<RoleApplication | null>(null)
  const [remarks, setRemarks] = useState('')
  const [rejectionReason, setRejectionReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (isDemoDataMode) return
    let active = true
    void Promise.resolve()
      .then(() => {
        if (active) {
          setLoading(true)
          setError('')
        }
        return listRoleApplications({
          applicationType: type || undefined,
          status: status || undefined,
        })
      })
      .then((data) => {
        if (active) setRecords(data as RoleApplication[])
      })
      .catch((cause: unknown) => {
        if (active)
          setError(toUserFacingError(cause, 'Applications could not be loaded.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [isDemoDataMode, dataSourceVersion, type, status, reload])
  if (isDemoDataMode) {
    return <div className="space-y-5"><PageHeader title="Role Applications" description="Review access requests in Live AWS Mode." badgeLabel="DEMO · Live Action Paused" badgeTone="amber" /><DemoModePausedCard featureName="Role Applications Review" onSwitchToLive={() => setDataSourceMode('live')} /></div>
  }
  async function review(decision: 'UnderReview' | 'Approve' | 'Reject') {
    if (!selected || busy) return
    if (decision === 'Reject' && !rejectionReason.trim()) {
      setReviewError('Please provide a rejection reason before rejecting this application.')
      return
    }
    const prompt = decision === 'Approve' ? `Approve ${selected.applicationType} application and assign its existing Cognito group?` : decision === 'Reject' ? 'Reject this application?' : 'Move this application under review?'
    if (!window.confirm(prompt)) return
    setBusy(true); setReviewError(''); setMessage('')
    try { await reviewRoleApplication({ applicationId: selected.id, decision, remarks, rejectionReason }); setMessage(decision === 'Approve' ? 'Application approved and the corresponding role group assigned. Applicant should sign out and sign back in.' : decision === 'Reject' ? 'Application rejected.' : 'Application moved under review.'); setSelected(null); setRemarks(''); setRejectionReason(''); setReload((n) => n + 1) } catch (cause) { setReviewError(toUserFacingError(cause, 'The review could not be saved.')) } finally { setBusy(false) }
  }
  const historyEntries = selected ? parseHistory(selected.reviewHistoryJson) : []
  return <div className="space-y-5"><PageHeader title="Role Applications" description="Review access requests. Approval assigns only the existing Volunteer or Shelter Coordinator Cognito group." badgeLabel="Cognito Admins group required" />
    {message ? <p role="status" className="rounded-lg bg-forest-50 p-3 text-sm text-forest-900">{message}</p> : null}{error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">{error} <button type="button" className="underline" onClick={() => setReload((n) => n + 1)}>Retry</button></p> : null}
    <div className="flex flex-wrap gap-3"><label className="text-sm">Type <select className="ml-2 rounded-lg border p-2" value={type} onChange={(e) => setType(e.target.value as RoleApplicationType | '')}><option value="">All types</option><option value="Volunteer">Volunteer</option><option value="ShelterCoordinator">Shelter Coordinator</option></select></label><label className="text-sm">Status <select className="ml-2 rounded-lg border p-2" value={status} onChange={(e) => setStatus(e.target.value as RoleApplicationStatus | '')}><option value="">All statuses</option>{(['Pending','UnderReview','Approved','Rejected'] as const).map((value) => <option key={value}>{value}</option>)}</select></label><Button variant="outline" disabled={loading} onClick={() => setReload((n) => n + 1)}>Refresh</Button></div>
    {loading ? <p role="status" className="p-4">Loading applications…</p> : records.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-ink-muted">No applications match these filters.</p> : <div className="overflow-x-auto rounded-xl border border-border-warm"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-surface-muted"><tr><th className="p-3">Applicant</th><th className="p-3">Type</th><th className="p-3">Status</th><th className="p-3">Submitted</th><th className="p-3"><span className="sr-only">Actions</span></th></tr></thead><tbody>{records.map((record) => <tr key={record.id} className="border-t border-border-warm"><td className="p-3">{record.applicantName}<span className="block text-xs text-ink-muted">{record.applicantEmail}</span></td><td className="p-3">{record.applicationType === 'ShelterCoordinator' ? 'Shelter Coordinator' : 'Volunteer'}</td><td className="p-3"><Badge tone={statusTone(record.status)}>{record.status === 'UnderReview' ? 'Under Review' : record.status}</Badge></td><td className="p-3">{new Date(record.createdAt).toLocaleDateString()}</td><td className="p-3"><Button size="sm" variant="outline" onClick={() => { setSelected(record); setRemarks(record.adminRemarks ?? ''); setRejectionReason(record.rejectionReason ?? ''); setReviewError('') }}>Review</Button></td></tr>)}</tbody></table></div>}
    <Modal isOpen={Boolean(selected)} onClose={() => { if (!busy) { setSelected(null); setReviewError('') } }} title={selected ? `Review ${selected.applicationType === 'ShelterCoordinator' ? 'Shelter Coordinator' : 'Volunteer'} · ${selected.applicantName}` : 'Review Application'} subtitle={selected ? `Reference: ${selected.id} · Current status: ${selected.status === 'UnderReview' ? 'Under Review' : selected.status}` : undefined}>
      {selected ? <div>{reviewError ? <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-900">{reviewError}</p> : null}<dl className="grid gap-2 text-sm sm:grid-cols-2">{Object.entries(selected).filter(([key, value]) => key in FIELD_LABELS && value != null).map(([key, value]) => <div key={key}><dt className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{FIELD_LABELS[key]}</dt><dd className="mt-0.5 break-words text-ink">{String(value)}</dd></div>)}</dl><label className="mt-4 block text-sm font-medium">Review remarks<textarea rows={3} maxLength={2000} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="mt-1 w-full rounded-lg border p-2" /></label><label className="mt-3 block text-sm font-medium">Rejection reason (required to reject)<textarea rows={2} maxLength={1000} value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} className="mt-1 w-full rounded-lg border p-2" /></label><details className="mt-3"><summary className="cursor-pointer text-sm font-medium">Application history</summary>{historyEntries.length === 0 ? <p className="mt-2 text-xs text-ink-muted">No review history recorded yet.</p> : <ul className="mt-2 space-y-1.5 rounded-lg bg-surface-muted p-3 text-xs text-ink-muted">{historyEntries.map((entry, index) => <li key={`${entry.timestamp ?? 'entry'}-${index}`}>{entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '—'} · <strong className="text-ink">{entry.status ?? 'Updated'}</strong>{entry.remarks ? ` · ${entry.remarks}` : ''}</li>)}</ul>}</details><div className="mt-5 flex flex-wrap justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={() => { setSelected(null); setReviewError('') }}>Cancel</Button>{['Pending','UnderReview'].includes(selected.status) ? <><Button variant="outline" disabled={busy} onClick={() => void review('UnderReview')}>Under Review</Button><Button variant="amber" disabled={busy} onClick={() => void review('Reject')}>Reject</Button><Button disabled={busy} onClick={() => void review('Approve')}>{busy ? 'Saving…' : 'Approve'}</Button></> : null}</div></div> : null}
    </Modal>
  </div>
}
