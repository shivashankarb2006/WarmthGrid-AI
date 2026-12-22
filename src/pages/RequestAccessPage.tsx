import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../components/layout/PageHeader'
import { Button } from '../components/ui/Button'
import { isLocalDemoMode } from '../app/demoMode'
import { useAuth } from '../app/useAuth'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { useRoleApplications } from '../app/RoleApplicationsContext'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { submitRoleApplication } from '../lib/api'
import type { RoleApplicationInput, RoleApplicationType } from '../types/roleApplication'

const volunteerFields = [
  ['phone', 'Phone number', true, 40],
  ['address', 'Address', true, 240],
  ['city', 'City', true, 100],
  ['district', 'District', true, 100],
  ['availability', 'Availability', true, 200],
  ['preferredActivities', 'Preferred volunteering activities', true, 500],
  ['skillsAndExperience', 'Skills and experience', true, 2000],
  ['emergencyContact', 'Emergency contact', true, 200],
  ['additionalInformation', 'Additional information', false, 3000],
] as const
const shelterFields = [
  ['phone', 'Phone number', true, 40],
  ['shelterName', 'Shelter / organization name', true, 160],
  ['organizationType', 'Organization type', true, 100],
  ['address', 'Shelter address', true, 240],
  ['city', 'City', true, 100],
  ['district', 'District', true, 100],
  ['shelterCapacity', 'Shelter capacity', true, 10],
  ['residentsSupported', 'Residents supported', true, 10],
  ['contactPerson', 'Contact person', true, 120],
  ['registrationReference', 'Registration / reference information (optional)', false, 240],
  ['additionalInformation', 'Additional information', false, 3000],
] as const

export function RequestAccessPage() {
  const demo = isLocalDemoMode()
  const { isDemoDataMode, setDataSourceMode } = useWarmthGrid()
  const { user } = useAuth()
  const { addDemoApplication } = useRoleApplications()
  const [type, setType] = useState<RoleApplicationType | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState('')

  function requireTrimmed(field: string, label: string, maxLen: number): string {
    const trimmed = (values[field] ?? '').trim()
    if (!trimmed) throw new Error(`${label} is required.`)
    if (trimmed.length > maxLen) throw new Error(`${label} must be ${maxLen} characters or fewer.`)
    return trimmed
  }

  function optionalTrimmed(field: string, maxLen: number): string | undefined {
    const trimmed = (values[field] ?? '').trim()
    return trimmed ? trimmed.slice(0, maxLen) : undefined
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!type || busy) return
    setError('')
    let payload: Parameters<typeof submitRoleApplication>[0]
    try {
      const applicantName = (values.applicantName ?? user?.name ?? user?.username ?? '').trim() || 'Demo applicant'
      if (applicantName.length > 120) throw new Error('Full name must be 120 characters or fewer.')
      const base = {
        applicationType: type,
        applicantName,
        phone: requireTrimmed('phone', 'Phone number', 40),
        address: requireTrimmed('address', 'Address', 240),
        city: requireTrimmed('city', 'City', 100),
        district: requireTrimmed('district', 'District', 100),
        additionalInformation: optionalTrimmed('additionalInformation', 3000),
      }
      if (type === 'Volunteer') {
        payload = {
          ...base,
          availability: requireTrimmed('availability', 'Availability', 200),
          preferredActivities: requireTrimmed('preferredActivities', 'Preferred volunteering activities', 500),
          skillsAndExperience: requireTrimmed('skillsAndExperience', 'Skills and experience', 2000),
          emergencyContact: requireTrimmed('emergencyContact', 'Emergency contact', 200),
        }
      } else {
        const capRaw = (values.shelterCapacity ?? '').trim()
        const resRaw = (values.residentsSupported ?? '').trim()
        const shelterCapacity = Number(capRaw)
        const residentsSupported = Number(resRaw)
        if (!capRaw || !Number.isInteger(shelterCapacity) || shelterCapacity < 1 || shelterCapacity > 100000) {
          throw new Error('Shelter capacity must be a whole number between 1 and 100,000.')
        }
        if (!resRaw || !Number.isInteger(residentsSupported) || residentsSupported < 1 || residentsSupported > shelterCapacity) {
          throw new Error(`Residents supported must be a whole number between 1 and ${shelterCapacity}.`)
        }
        payload = {
          ...base,
          shelterName: requireTrimmed('shelterName', 'Shelter / organization name', 160),
          organizationType: requireTrimmed('organizationType', 'Organization type', 100),
          shelterCapacity,
          residentsSupported,
          contactPerson: requireTrimmed('contactPerson', 'Contact person', 120),
          registrationReference: optionalTrimmed('registrationReference', 240),
        }
      }
    } catch (validationErr) {
      setError(validationErr instanceof Error ? validationErr.message : 'Please check all required fields.')
      return
    }

    setBusy(true)
    try {
      let result: { id: string }
      if (demo) result = addDemoApplication({ ...payload, applicantEmail: user?.email ?? 'demo@example.invalid' } as RoleApplicationInput, { id: user?.id ?? 'local-preview', name: payload.applicantName, email: user?.email ?? 'demo@example.invalid' })
      else {
        result = await submitRoleApplication(payload)
        window.dispatchEvent(new Event('warmthgrid:refresh-notifications'))
      }
      setSubmitted(result.id)
      setType(null); setValues({})
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The application could not be submitted. Please retry.')
    } finally { setBusy(false) }
  }

  if (isDemoDataMode && !demo) {
    return <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title="Request Access" description="Apply to participate as a Volunteer or Shelter Coordinator. Approval is reviewed by a WarmthGrid administrator." badgeLabel="DEMO · Live Action Paused" badgeTone="amber" />
      <DemoModePausedCard featureName="Role Access Requests" onSwitchToLive={() => setDataSourceMode('live')} />
    </div>
  }

  return <div className="mx-auto max-w-4xl space-y-6">
    <PageHeader title="Request Access" description="Apply to participate as a Volunteer or Shelter Coordinator. Approval is reviewed by a WarmthGrid administrator." badgeLabel={demo ? 'Local Demo Mode' : 'Cognito Donor access required'} />
    {demo ? <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">Demo Mode: this form stores a clearly labelled application in this browser session only. It never sends an AWS request.</p> : null}
    {submitted ? <div role="status" className="rounded-xl border border-forest-200 bg-forest-50 p-4 text-sm text-forest-950">Application submitted. Reference: <strong>{submitted}</strong>. Current status: Pending. Track it on <Link className="underline" to="/my-applications">My Applications</Link>.</div> : null}
    {!type ? <section className="grid gap-4 md:grid-cols-2">{([
      ['Volunteer', 'Support winter relief activities, delivery coordination, or community outreach.'],
      ['ShelterCoordinator', 'Request coordinator access for an existing shelter or community organization. Applying does not create a shelter record.'],
    ] as const).map(([kind, description]) => <article key={kind} className="rounded-2xl border border-border-warm bg-surface p-6"><h2 className="text-lg font-semibold">{kind === 'Volunteer' ? 'Become a Volunteer' : 'Become a Shelter Coordinator'}</h2><p className="my-3 text-sm text-ink-muted">{description}</p><Button onClick={() => { setType(kind); setValues({}); setError(''); setSubmitted('') }}>Apply Now</Button></article>)}</section> : <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-5 rounded-2xl border border-border-warm bg-surface p-5 sm:p-7">
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">{type === 'Volunteer' ? 'Volunteer application' : 'Shelter Coordinator application'}</h2><Button variant="ghost" disabled={busy} onClick={() => { setType(null); setValues({}); setError('') }}>Choose another</Button></div>
      <p className="text-sm text-ink-muted">Applicant identity is derived from the authenticated Cognito session in Live AWS Mode.</p>
      <div className="grid gap-4 sm:grid-cols-2"><label className="space-y-1 text-sm font-medium"><span>Full name *</span><input required maxLength={120} value={values.applicantName ?? user?.name ?? user?.username ?? ''} onChange={(e) => setValues((v) => ({ ...v, applicantName: e.target.value }))} className="w-full rounded-lg border border-border-warm bg-white p-2.5" /></label><label className="space-y-1 text-sm font-medium"><span>Email (Cognito)</span><input readOnly value={user?.email ?? 'Local-only demo identity'} className="w-full rounded-lg border border-border-warm bg-surface-muted p-2.5" /></label></div>
      <div className="grid gap-4 sm:grid-cols-2">{(type === 'Volunteer' ? volunteerFields : shelterFields).map(([key, label, required, maxLen]) => <label key={key} className={`space-y-1 text-sm font-medium ${['skillsAndExperience','additionalInformation','preferredActivities'].includes(key) ? 'sm:col-span-2' : ''}`}><span>{label}{required ? ' *' : ''}</span>{key === 'additionalInformation' || key === 'skillsAndExperience' || key === 'preferredActivities' ? <textarea value={values[key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} required={required} maxLength={maxLen} rows={3} className="w-full rounded-lg border border-border-warm bg-white p-2.5" /> : <input value={values[key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} type={key === 'shelterCapacity' || key === 'residentsSupported' ? 'number' : 'text'} step={key === 'shelterCapacity' || key === 'residentsSupported' ? 1 : undefined} min={key === 'shelterCapacity' || key === 'residentsSupported' ? 1 : undefined} max={key === 'shelterCapacity' ? 100000 : key === 'residentsSupported' && values.shelterCapacity ? Number(values.shelterCapacity) : undefined} required={required} maxLength={key === 'shelterCapacity' || key === 'residentsSupported' ? undefined : maxLen} className="w-full rounded-lg border border-border-warm bg-white p-2.5" />}</label>)}</div>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      <Button type="submit" disabled={busy}>{busy ? 'Submitting…' : demo ? 'Submit demo application' : 'Submit application'}</Button>
    </form>}
  </div>
}
