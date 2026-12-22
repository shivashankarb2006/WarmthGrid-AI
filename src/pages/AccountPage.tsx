import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  confirmUserAttribute,
  fetchMFAPreference,
  fetchUserAttributes,
  sendUserAttributeVerificationCode,
  updateMFAPreference,
  updatePassword,
  updateUserAttributes,
} from 'aws-amplify/auth'
import { CheckCircle2, KeyRound, Mail, RefreshCw, ShieldCheck, Smartphone, UserCircle } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import amplifyOutputs from '../../amplify_outputs.json'
import { useAuth } from '../app/useAuth'
import { useWarmthGrid } from '../app/useWarmthGrid'
import { isLocalDemoMode } from '../app/demoMode'
import { PageHeader } from '../components/layout/PageHeader'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card, CardHeader } from '../components/ui/Card'
import { DemoModePausedCard } from '../components/ui/DemoNoticeBanner'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton'
import {
  getMyProfile,
  syncMyVerifiedEmail,
  updateMyProfile,
} from '../lib/api'
import { toUserFacingError } from '../lib/apiErrors'
import {
  classifyMfaError,
  maskPhoneNumber,
  normalizeE164Phone,
  readPoolMfaCapabilities,
  sanitizeOtpInput,
  type SupportedMfaType,
} from '../lib/mfaAuth'

const ROLE_LABELS: Record<string, string> = {
  Admins: 'Administrator',
  Donors: 'Donor',
  ShelterCoordinators: 'Shelter Coordinator',
  Volunteers: 'Volunteer',
  admin: 'Administrator',
  donor: 'Donor',
  shelter_coordinator: 'Shelter Coordinator',
  volunteer: 'Volunteer',
}

interface BackendProfile {
  id: string
  displayName: string
  email: string
  role: string
  phoneMasked?: string | null
  isActive: boolean
  createdAt?: string | null
  updatedAt?: string | null
}

function splitFullName(fullName?: string): { firstName: string; lastName: string } {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { firstName: '', lastName: '' }
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') }
}

function formatSessionTimestamp(value?: number) {
  return value ? new Date(value * 1000).toLocaleString() : 'Not provided by Cognito'
}

export function AccountPage() {
  const { user, signOutUser, refreshSession } = useAuth()
  const { isDemoDataMode, dataSourceVersion, setDataSourceMode } = useWarmthGrid()
  const navigate = useNavigate()
  const demo = isLocalDemoMode()
  const pausedForDemo = demo || isDemoDataMode

  const [profile, setProfile] = useState<BackendProfile | null>(null)
  const [profileLoading, setProfileLoading] = useState(Boolean(user) && !pausedForDemo)
  const [profileError, setProfileError] = useState<string | null>(null)

  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [phone, setPhone] = useState('')
  const [savedSnapshot, setSavedSnapshot] = useState({ firstName: '', lastName: '', phone: '' })
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null)
  const [profileFormError, setProfileFormError] = useState<string | null>(null)

  const [newEmail, setNewEmail] = useState('')
  const [emailCode, setEmailCode] = useState('')
  const [emailVerificationPending, setEmailVerificationPending] = useState(false)
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)

  const poolMfa = readPoolMfaCapabilities(
    (amplifyOutputs as { auth?: { mfa_configuration?: string; mfa_methods?: string[] } }).auth,
  )
  const [cognitoPhone, setCognitoPhone] = useState('')
  const [cognitoPhoneVerified, setCognitoPhoneVerified] = useState(false)
  const [newPhoneInput, setNewPhoneInput] = useState('')
  const [confirmReplacePhone, setConfirmReplacePhone] = useState(false)
  const [phoneCode, setPhoneCode] = useState('')
  const [phoneVerificationPending, setPhoneVerificationPending] = useState(false)
  const [phoneBusy, setPhoneBusy] = useState(false)
  const [phoneSuccess, setPhoneSuccess] = useState<string | null>(null)
  const [phoneError, setPhoneError] = useState<string | null>(null)

  const [mfaEnabledMethods, setMfaEnabledMethods] = useState<SupportedMfaType[]>([])
  const [mfaPreferred, setMfaPreferred] = useState<SupportedMfaType | null>(null)
  const [mfaBusy, setMfaBusy] = useState(false)
  const [mfaSuccess, setMfaSuccess] = useState<string | null>(null)
  const [mfaError, setMfaError] = useState<string | null>(null)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)

  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)

  const userId = user?.id
  const userNameFallback = user?.name
  const loadAccountData = useCallback(async () => {
    if (!userId || pausedForDemo) return
    setProfileLoading(true)
    setProfileError(null)

    let attrs: Record<string, string | undefined>
    try {
      attrs = await fetchUserAttributes()
    } catch {
      attrs = {}
      setProfileError('Some Cognito account attributes could not be loaded right now.')
    }

    const fallbackName = splitFullName(attrs.name || userNameFallback)
    let resolvedFirst = attrs.given_name ?? fallbackName.firstName
    let resolvedLast = attrs.family_name ?? fallbackName.lastName
    let resolvedPhone = attrs.phone_number ?? ''
    setCognitoPhone(attrs.phone_number ?? '')
    setCognitoPhoneVerified(attrs.phone_number_verified === 'true')

    if (poolMfa.mode !== 'OFF') {
      try {
        const pref = await fetchMFAPreference()
        setMfaEnabledMethods((pref.enabled ?? []) as SupportedMfaType[])
        setMfaPreferred((pref.preferred ?? null) as SupportedMfaType | null)
      } catch {
        setMfaEnabledMethods([])
        setMfaPreferred(null)
        setProfileError((prev) => prev ?? 'Unable to read current MFA preferences from Cognito.')
      }
    }

    try {
      const backendProfile = await getMyProfile()
      setProfile({
        id: backendProfile.id,
        displayName: backendProfile.displayName,
        email: backendProfile.email,
        role: backendProfile.role,
        phoneMasked: backendProfile.phoneMasked,
        isActive: backendProfile.isActive,
        createdAt: backendProfile.createdAt,
        updatedAt: backendProfile.updatedAt,
      })
      if (!resolvedFirst && !resolvedLast) {
        const backendSplit = splitFullName(backendProfile.displayName)
        resolvedFirst = backendSplit.firstName
        resolvedLast = backendSplit.lastName
      }
      if (!resolvedPhone && backendProfile.phoneMasked) {
        resolvedPhone = backendProfile.phoneMasked
      }
    } catch (err) {
      setProfile(null)
      setProfileError(
        toUserFacingError(
          err,
          'Profile details from the backend service could not be loaded.',
        ),
      )
    } finally {
      setFirstName(resolvedFirst)
      setLastName(resolvedLast)
      setPhone(resolvedPhone)
      setSavedSnapshot({
        firstName: resolvedFirst,
        lastName: resolvedLast,
        phone: resolvedPhone,
      })
      setProfileLoading(false)
    }
  }, [userId, userNameFallback, pausedForDemo, poolMfa.mode])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) return loadAccountData()
    })
    return () => {
      active = false
    }
  }, [loadAccountData, dataSourceVersion])

  const handleSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setProfileSuccess(null)
    setProfileFormError(null)

    const cleanFirst = firstName.trim()
    const cleanLast = lastName.trim()
    const cleanPhone = phone.trim()
    const fullName = [cleanFirst, cleanLast].filter(Boolean).join(' ').trim()

    if (!fullName) {
      setProfileFormError('Please enter your first name or full name.')
      return
    }
    if (fullName.length > 100) {
      setProfileFormError('Display name must be 100 characters or fewer.')
      return
    }
    if (cleanPhone && !/^[0-9+\-()\s*xX]{6,32}$/.test(cleanPhone)) {
      setProfileFormError('Please enter a valid phone number.')
      return
    }

    setSavingProfile(true)
    const warnings: string[] = []
    try {
      const attrsToUpdate: Record<string, string> = {
        name: fullName,
        given_name: cleanFirst,
        family_name: cleanLast,
      }
      // Never overwrite Cognito phone_number silently from the profile form;
      // verified phone changes go through the dedicated Phone Verification section.
      await updateUserAttributes({ userAttributes: attrsToUpdate })
      await refreshSession()

      try {
        const updated = await updateMyProfile({
          displayName: fullName,
          phoneMasked: cleanPhone || undefined,
        })
        setProfile({
          id: updated.id,
          displayName: updated.displayName,
          email: updated.email,
          role: updated.role,
          phoneMasked: updated.phoneMasked,
          isActive: updated.isActive,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        })
      } catch (backendErr) {
        warnings.push(
          `Cognito attributes updated, but backend profile sync failed: ${toUserFacingError(
            backendErr,
            'Backend sync unavailable.',
          )}`,
        )
      }

      setSavedSnapshot({
        firstName: cleanFirst,
        lastName: cleanLast,
        phone: cleanPhone,
      })
      setProfileSuccess(
        warnings.length > 0
          ? `Profile updated with a note: ${warnings.join(' ')}`
          : 'Your profile has been updated.',
      )
    } catch (err) {
      setProfileFormError(
        toUserFacingError(err, 'Could not update your profile. Please try again.'),
      )
    } finally {
      setSavingProfile(false)
    }
  }

  const handleRequestEmailChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setEmailSuccess(null)
    setEmailError(null)
    const normalized = newEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setEmailError('Please enter a valid email address.')
      return
    }
    if (normalized === user?.email.toLowerCase()) {
      setEmailError('Enter a different email address from your current verified email.')
      return
    }

    setEmailBusy(true)
    try {
      const result = await updateUserAttributes({
        userAttributes: { email: normalized },
      })
      const step = result.email?.nextStep?.updateAttributeStep
      if (step === 'CONFIRM_ATTRIBUTE_WITH_CODE') {
        setEmailVerificationPending(true)
        setEmailSuccess(
          `A verification code has been requested from Amazon Cognito for ${normalized}. Enter the code below to confirm.`,
        )
      } else {
        await refreshSession()
        setEmailSuccess('Email update submitted to Amazon Cognito.')
      }
    } catch (err) {
      setEmailError(
        toUserFacingError(err, 'Could not start the email change process.'),
      )
    } finally {
      setEmailBusy(false)
    }
  }

  const handleConfirmEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setEmailSuccess(null)
    setEmailError(null)
    if (!emailCode.trim()) {
      setEmailError('Enter the verification code sent to your new email address.')
      return
    }

    setEmailBusy(true)
    try {
      await confirmUserAttribute({
        userAttributeKey: 'email',
        confirmationCode: emailCode.trim(),
      })
      await refreshSession()
      let syncNote = ''
      try {
        const synced = await syncMyVerifiedEmail()
        setProfile((prev) =>
          prev
            ? { ...prev, email: synced.email, updatedAt: synced.updatedAt }
            : prev,
        )
      } catch (syncErr) {
        syncNote = ` Note: backend profile sync reported: ${toUserFacingError(
          syncErr,
          'Service not yet available.',
        )}`
      }
      setEmailVerificationPending(false)
      setNewEmail('')
      setEmailCode('')
      setEmailSuccess(`Email address verified and updated.${syncNote}`)
    } catch (err) {
      setEmailError(
        toUserFacingError(err, 'Verification code could not be confirmed.'),
      )
    } finally {
      setEmailBusy(false)
    }
  }

  const handleResendEmailCode = async () => {
    setEmailBusy(true)
    setEmailError(null)
    setEmailSuccess(null)
    try {
      await sendUserAttributeVerificationCode({ userAttributeKey: 'email' })
      setEmailSuccess('A new verification code was requested from Amazon Cognito.')
    } catch (err) {
      setEmailError(toUserFacingError(err, 'Could not resend verification code.'))
    } finally {
      setEmailBusy(false)
    }
  }

  const handleRequestPhoneVerification = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault()
    setPhoneSuccess(null)
    setPhoneError(null)
    const check = normalizeE164Phone(newPhoneInput)
    if (check.error || !check.value) {
      setPhoneError(
        check.error ?? 'Enter a valid international phone number (for example, +919876543210).',
      )
      return
    }
    if (cognitoPhone && cognitoPhoneVerified && check.value !== cognitoPhone && !confirmReplacePhone) {
      setPhoneError(
        'Please confirm that you want to replace your existing verified phone number.',
      )
      return
    }
    setPhoneBusy(true)
    try {
      const result = await updateUserAttributes({
        userAttributes: { phone_number: check.value },
      })
      const step = result.phone_number?.nextStep?.updateAttributeStep
      setCognitoPhone(check.value)
      setCognitoPhoneVerified(false)
      setConfirmReplacePhone(false)
      if (step === 'CONFIRM_ATTRIBUTE_WITH_CODE') {
        setPhoneVerificationPending(true)
        setPhoneSuccess(
          `A verification SMS was requested from Amazon Cognito for ${maskPhoneNumber(check.value)}. Enter the 6-digit code below.`,
        )
      } else {
        await sendUserAttributeVerificationCode({
          userAttributeKey: 'phone_number',
        })
        setPhoneVerificationPending(true)
        setPhoneSuccess(
          `A verification SMS was requested from Amazon Cognito for ${maskPhoneNumber(check.value)}.`,
        )
      }
    } catch (err) {
      setPhoneError(classifyMfaError(err).message)
    } finally {
      setPhoneBusy(false)
    }
  }

  const handleConfirmPhoneCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPhoneSuccess(null)
    setPhoneError(null)
    if (!/^\d{6}$/.test(phoneCode.trim())) {
      setPhoneError('Enter the 6-digit SMS verification code from Cognito.')
      return
    }
    setPhoneBusy(true)
    try {
      await confirmUserAttribute({
        userAttributeKey: 'phone_number',
        confirmationCode: phoneCode.trim(),
      })
      setCognitoPhoneVerified(true)
      setPhoneVerificationPending(false)
      setPhoneCode('')
      setNewPhoneInput('')
      await refreshSession()
      setPhoneSuccess(
        'Phone number verified by Amazon Cognito. SMS OTP MFA can now be used once enabled on the user pool.',
      )
    } catch (err) {
      setPhoneError(classifyMfaError(err).message)
    } finally {
      setPhoneBusy(false)
    }
  }

  const handleResendPhoneCode = async () => {
    setPhoneBusy(true)
    setPhoneError(null)
    setPhoneSuccess(null)
    try {
      await sendUserAttributeVerificationCode({
        userAttributeKey: 'phone_number',
      })
      setPhoneSuccess('A new SMS verification code was requested from Amazon Cognito.')
    } catch (err) {
      setPhoneError(classifyMfaError(err).message)
    } finally {
      setPhoneBusy(false)
    }
  }

  const handleUpdateMfaPreference = async (
    preferred: SupportedMfaType | 'OFF',
  ) => {
    setMfaSuccess(null)
    setMfaError(null)
    if (poolMfa.mode === 'OFF') {
      setMfaError(
        'MFA is not yet enabled on the Cognito User Pool. Complete AWS SES/SMS prerequisites first.',
      )
      return
    }
    if (preferred === 'SMS' && !cognitoPhoneVerified) {
      setMfaError(
        'SMS OTP cannot be enabled until a valid international phone number is added and verified.',
      )
      return
    }
    if (preferred === 'EMAIL' && !user?.emailVerified) {
      setMfaError(
        'Email OTP requires a verified email address on your Cognito account.',
      )
      return
    }
    if (preferred === 'OFF' && poolMfa.mode === 'REQUIRED') {
      setMfaError('MFA is required by your organization policy and cannot be disabled.')
      return
    }

    setMfaBusy(true)
    try {
      if (preferred === 'OFF') {
        await updateMFAPreference({
          email: 'DISABLED',
          sms: 'DISABLED',
        })
        setMfaEnabledMethods([])
        setMfaPreferred(null)
        setMfaSuccess('Optional MFA preferences disabled for your account.')
      } else {
        await updateMFAPreference({
          email:
            preferred === 'EMAIL'
              ? 'PREFERRED'
              : poolMfa.enabledMethods.includes('EMAIL') && user?.emailVerified
                ? 'ENABLED'
                : 'DISABLED',
          sms:
            preferred === 'SMS'
              ? 'PREFERRED'
              : poolMfa.enabledMethods.includes('SMS') && cognitoPhoneVerified
                ? 'ENABLED'
                : 'DISABLED',
        })
        const refreshed = await fetchMFAPreference()
        setMfaEnabledMethods((refreshed.enabled ?? []) as SupportedMfaType[])
        setMfaPreferred((refreshed.preferred ?? preferred) as SupportedMfaType)
        setMfaSuccess(
          preferred === 'EMAIL'
            ? 'Email OTP set as your preferred MFA method.'
            : 'SMS OTP set as your preferred MFA method.',
        )
      }
    } catch (err) {
      setMfaError(classifyMfaError(err).message)
    } finally {
      setMfaBusy(false)
    }
  }

  const handleChangePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPasswordSuccess(null)
    setPasswordError(null)

    if (!currentPassword || !newPassword) {
      setPasswordError('Please enter your current password and a new password.')
      return
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters long.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.')
      return
    }
    if (currentPassword === newPassword) {
      setPasswordError('Choose a new password different from your current password.')
      return
    }

    setPasswordBusy(true)
    try {
      await updatePassword({ oldPassword: currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPasswordSuccess('Your password has been changed in Amazon Cognito.')
    } catch (err) {
      setPasswordError(
        toUserFacingError(err, 'Password change failed. Check your current password and password policy.'),
      )
    } finally {
      setPasswordBusy(false)
    }
  }

  const handleSignOut = async () => {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await signOutUser()
    } catch {
      setSignOutError(
        'Cognito sign-out could not be confirmed. Local access was cleared; sign in again to continue.',
      )
    } finally {
      navigate('/login', { replace: true })
      setSigningOut(false)
    }
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Profile"
          description="Identity, contact settings, and security controls for your WarmthGrid AI account."
        />
        <section
          role="status"
          className="max-w-2xl rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950"
        >
          <p>
            {demo
              ? 'This local Demo Mode session is not a Cognito account. No profile or role is being simulated.'
              : 'No signed-in Cognito account is available.'}
          </p>
          <Link className="mt-3 inline-flex font-semibold underline" to="/login">
            Sign in to view your profile
          </Link>
        </section>
      </div>
    )
  }

  if (pausedForDemo && user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Profile"
          description="Identity, contact settings, and security controls for your WarmthGrid AI account."
          badgeLabel="DEMO · Live Action Paused"
          badgeTone="amber"
        />
        <DemoModePausedCard
          featureName="My Profile & Security Settings"
          onSwitchToLive={() => setDataSourceMode('live')}
        />
      </div>
    )
  }

  const isDirty =
    firstName !== savedSnapshot.firstName ||
    lastName !== savedSnapshot.lastName ||
    phone !== savedSnapshot.phone

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Profile"
        description="Manage your personal information, email verification, and password. Role assignments are read-only and controlled by administrators."
        badgeLabel="Amazon Cognito"
        badgeTone="forest"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadAccountData()}
            disabled={profileLoading}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${profileLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        }
      />

      {signOutError ? (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
        >
          {signOutError}
        </p>
      ) : null}

      {profileError ? (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <p className="font-semibold">Backend profile record unavailable</p>
          <p className="mt-1 text-xs">{profileError}</p>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title="Personal Information"
              subtitle="Updates your Amazon Cognito profile attributes and synchronized User record."
              action={<UserCircle className="h-5 w-5 text-forest-700" aria-hidden="true" />}
            />
            <div className="p-5">
              {profileLoading ? (
                <LoadingSkeleton variant="table" rows={3} />
              ) : (
                <form onSubmit={handleSaveProfile} noValidate className="space-y-4">
                  {profileSuccess ? (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-xl border border-forest-200 bg-forest-50 p-3 text-xs text-forest-800"
                    >
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{profileSuccess}</span>
                    </div>
                  ) : null}
                  {profileFormError ? (
                    <p
                      role="alert"
                      className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800"
                    >
                      {profileFormError}
                    </p>
                  ) : null}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-ink">
                      First name *
                      <input
                        type="text"
                        required
                        maxLength={60}
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs font-medium text-ink">
                      Last name
                      <input
                        type="text"
                        maxLength={60}
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-ink">
                      Phone number
                      <input
                        type="tel"
                        maxLength={32}
                        placeholder="+91 98765 43210"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                      />
                    </label>
                    <div>
                      <span className="block text-xs font-medium text-ink">
                        Verified email (read-only here)
                      </span>
                      <p className="mt-1.5 flex h-10 items-center truncate rounded-xl border border-border-warm bg-surface-muted px-3 text-sm text-ink-muted">
                        {user.email || profile?.email || 'Not provided'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 border-t border-border-warm pt-4">
                    <Button
                      variant="ghost"
                      disabled={savingProfile || !isDirty}
                      onClick={() => {
                        setFirstName(savedSnapshot.firstName)
                        setLastName(savedSnapshot.lastName)
                        setPhone(savedSnapshot.phone)
                        setProfileFormError(null)
                        setProfileSuccess(null)
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={savingProfile || !isDirty}>
                      {savingProfile ? 'Saving…' : 'Save Changes'}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Change Email Address"
              subtitle="Verified through Amazon Cognito before your profile record is updated."
              action={<Mail className="h-5 w-5 text-forest-700" aria-hidden="true" />}
            />
            <div className="space-y-4 p-5">
              {emailSuccess ? (
                <p
                  role="status"
                  className="rounded-xl border border-forest-200 bg-forest-50 p-3 text-xs text-forest-800"
                >
                  {emailSuccess}
                </p>
              ) : null}
              {emailError ? (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800"
                >
                  {emailError}
                </p>
              ) : null}

              <form onSubmit={handleRequestEmailChange} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="block flex-1 text-xs font-medium text-ink">
                  New email address
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="name@example.org"
                    className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                  />
                </label>
                <Button type="submit" variant="outline" disabled={emailBusy || !newEmail.trim()}>
                  {emailBusy ? 'Sending…' : 'Send verification code'}
                </Button>
              </form>

              {emailVerificationPending ? (
                <form
                  onSubmit={handleConfirmEmail}
                  noValidate
                  className="flex flex-col gap-3 rounded-xl border border-border-warm bg-canvas p-4 sm:flex-row sm:items-end"
                >
                  <label className="block flex-1 text-xs font-medium text-ink">
                    Verification code
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={emailCode}
                      onChange={(e) => setEmailCode(e.target.value)}
                      placeholder="Enter 6-digit code"
                      className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-surface px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                    />
                  </label>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={emailBusy || !emailCode.trim()}>
                      Verify &amp; update
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={emailBusy}
                      onClick={() => void handleResendEmailCode()}
                    >
                      Resend
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Phone Number Verification"
              subtitle="Add and verify an international mobile number (+91...) via Amazon Cognito for SMS OTP MFA."
              action={<Smartphone className="h-5 w-5 text-forest-700" aria-hidden="true" />}
            />
            <div className="space-y-4 p-5">
              <p className="text-xs text-ink-muted">
                Current phone:{' '}
                <strong className="text-ink">
                  {cognitoPhone ? maskPhoneNumber(cognitoPhone) : 'Not added'}
                </strong>{' '}
                {cognitoPhone ? (
                  <Badge tone={cognitoPhoneVerified ? 'forest' : 'amber'}>
                    {cognitoPhoneVerified ? 'Verified' : 'Unverified'}
                  </Badge>
                ) : null}
              </p>

              {!poolMfa.enabledMethods.includes('SMS') ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                  SMS verification and SMS OTP delivery are not enabled on the live AWS Cognito User Pool yet (SNS caller role and SMS sandbox exit pending). Phone verification is paused until AWS SMS delivery is configured.
                </p>
              ) : !cognitoPhoneVerified ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                  SMS OTP cannot be enabled until a valid phone number is added and verified through Amazon Cognito.
                </p>
              ) : null}

              {phoneSuccess ? (
                <p role="status" className="rounded-xl border border-forest-200 bg-forest-50 p-3 text-xs text-forest-800">
                  {phoneSuccess}
                </p>
              ) : null}
              {phoneError ? (
                <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800">
                  {phoneError}
                </p>
              ) : null}

              <form onSubmit={handleRequestPhoneVerification} noValidate className="space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="block flex-1 text-xs font-medium text-ink">
                    Mobile number (E.164 format)
                    <input
                      type="tel"
                      disabled={!poolMfa.enabledMethods.includes('SMS') || phoneBusy}
                      value={newPhoneInput}
                      onChange={(e) => setNewPhoneInput(e.target.value)}
                      placeholder="+919876543210"
                      className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                    />
                  </label>
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={!poolMfa.enabledMethods.includes('SMS') || phoneBusy || !newPhoneInput.trim()}
                  >
                    {phoneBusy ? 'Sending…' : 'Send SMS code'}
                  </Button>
                </div>
                {cognitoPhone && cognitoPhoneVerified ? (
                  <label className="flex items-start gap-2 text-xs text-ink-muted">
                    <input
                      type="checkbox"
                      checked={confirmReplacePhone}
                      onChange={(e) => setConfirmReplacePhone(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>I confirm I want to replace my existing verified phone number.</span>
                  </label>
                ) : null}
              </form>

              {phoneVerificationPending ? (
                <form
                  onSubmit={handleConfirmPhoneCode}
                  noValidate
                  className="flex flex-col gap-3 rounded-xl border border-border-warm bg-canvas p-4 sm:flex-row sm:items-end"
                >
                  <label className="block flex-1 text-xs font-medium text-ink">
                    SMS verification code
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={phoneCode}
                      onChange={(e) => setPhoneCode(sanitizeOtpInput(e.target.value))}
                      placeholder="000000"
                      className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-surface px-3 font-mono text-sm tracking-widest text-ink focus:border-forest-600 focus:outline-none"
                    />
                  </label>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={phoneBusy || phoneCode.length !== 6}>
                      Verify phone
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={phoneBusy}
                      onClick={() => void handleResendPhoneCode()}
                    >
                      Resend
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Multi-Factor Authentication (MFA)"
              subtitle="Standard Cognito MFA sends one code per sign-in using your preferred verified factor."
              action={<ShieldCheck className="h-5 w-5 text-forest-700" aria-hidden="true" />}
            />
            <div className="space-y-4 p-5">
              {mfaSuccess ? (
                <p role="status" className="rounded-xl border border-forest-200 bg-forest-50 p-3 text-xs text-forest-800">
                  {mfaSuccess}
                </p>
              ) : null}
              {mfaError ? (
                <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800">
                  {mfaError}
                </p>
              ) : null}

              {poolMfa.mode === 'OFF' ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
                  <p className="font-semibold">Cognito MFA is not enabled on the server yet</p>
                  <p className="mt-1 leading-relaxed">
                    This frontend already handles Email OTP and SMS OTP challenges, but the live Cognito User Pool currently reports <code className="font-mono">MFA: NONE</code>. Enablement requires AWS SES sender verification (for Email OTP) and SNS/SMS configuration (for SMS OTP) before activating Optional MFA on the existing pool.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 text-sm">
                  <p className="text-xs text-ink-muted">
                    Pool mode: <strong className="text-ink">{poolMfa.mode}</strong> · Preferred:{' '}
                    <strong className="text-ink">{mfaPreferred ?? 'None selected'}</strong>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {poolMfa.enabledMethods.includes('EMAIL') ? (
                      <Button
                        variant={mfaPreferred === 'EMAIL' ? 'primary' : 'outline'}
                        size="sm"
                        disabled={mfaBusy || !user.emailVerified}
                        onClick={() => void handleUpdateMfaPreference('EMAIL')}
                      >
                        Prefer Email OTP
                      </Button>
                    ) : null}
                    {poolMfa.enabledMethods.includes('SMS') ? (
                      <Button
                        variant={mfaPreferred === 'SMS' ? 'primary' : 'outline'}
                        size="sm"
                        disabled={mfaBusy || !cognitoPhoneVerified}
                        onClick={() => void handleUpdateMfaPreference('SMS')}
                      >
                        Prefer SMS OTP
                      </Button>
                    ) : null}
                    {poolMfa.mode === 'OPTIONAL' && mfaEnabledMethods.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={mfaBusy}
                        onClick={() => void handleUpdateMfaPreference('OFF')}
                      >
                        Disable MFA
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-xs text-ink-subtle">
                    Keep an alternate verified account-recovery method available so MFA never locks you out of password recovery.
                  </p>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Change Password"
              subtitle="Updates your password directly in Amazon Cognito."
              action={<KeyRound className="h-5 w-5 text-forest-700" aria-hidden="true" />}
            />
            <div className="p-5">
              <form onSubmit={handleChangePassword} noValidate className="space-y-4">
                {passwordSuccess ? (
                  <p
                    role="status"
                    className="rounded-xl border border-forest-200 bg-forest-50 p-3 text-xs text-forest-800"
                  >
                    {passwordSuccess}
                  </p>
                ) : null}
                {passwordError ? (
                  <p
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800"
                  >
                    {passwordError}
                  </p>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="block text-xs font-medium text-ink">
                    Current password *
                    <input
                      type="password"
                      autoComplete="current-password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                    />
                  </label>
                  <label className="block text-xs font-medium text-ink">
                    New password *
                    <input
                      type="password"
                      autoComplete="new-password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                    />
                  </label>
                  <label className="block text-xs font-medium text-ink">
                    Confirm new password *
                    <input
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-border-warm bg-canvas px-3 text-sm text-ink focus:border-forest-600 focus:outline-none"
                    />
                  </label>
                </div>

                <div className="flex justify-end">
                  <Button type="submit" disabled={passwordBusy}>
                    {passwordBusy ? 'Updating password…' : 'Update Password'}
                  </Button>
                </div>
              </form>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Account Status & Role"
              subtitle="Read-only security attributes enforced server-side."
              action={<ShieldCheck className="h-5 w-5 text-forest-700" aria-hidden="true" />}
            />
            <dl className="space-y-3.5 p-5 text-sm">
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Role Groups
                </dt>
                <dd className="mt-1.5 flex flex-wrap gap-1.5">
                  {user.groups.length ? (
                    user.groups.map((group) => (
                      <Badge key={group} tone="forest">
                        {ROLE_LABELS[group] ?? group}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-xs text-ink-muted">No role group assigned</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Account Status
                </dt>
                <dd className="mt-1">
                  <Badge tone={profile?.isActive === false ? 'danger' : 'teal'} dot>
                    {profile ? (profile.isActive ? 'Active' : 'Inactive') : 'Verified in Cognito'}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Email Verification
                </dt>
                <dd className="mt-1 text-ink">
                  {user.emailVerified === undefined
                    ? 'Not provided by Cognito'
                    : user.emailVerified
                      ? 'Verified'
                      : 'Not verified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Phone Verification
                </dt>
                <dd className="mt-1 text-ink">
                  {!cognitoPhone
                    ? 'Not added'
                    : cognitoPhoneVerified
                      ? `Verified (${maskPhoneNumber(cognitoPhone)})`
                      : `Unverified (${maskPhoneNumber(cognitoPhone)})`}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Account Created
                </dt>
                <dd className="mt-1 text-ink">
                  {profile?.createdAt
                    ? new Date(profile.createdAt).toLocaleString()
                    : 'Not yet returned by backend'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Cognito User ID
                </dt>
                <dd className="mt-1 break-all font-mono text-xs text-ink-muted">
                  {user.id}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Session Issued
                </dt>
                <dd className="mt-1 text-xs text-ink-muted">
                  {formatSessionTimestamp(user.sessionIssuedAt)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-subtle">
                  Session Expires
                </dt>
                <dd className="mt-1 text-xs text-ink-muted">
                  {formatSessionTimestamp(user.sessionExpiresAt)}
                </dd>
              </div>

              <div className="border-t border-border-warm pt-4">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => void handleSignOut()}
                  disabled={signingOut}
                >
                  {signingOut ? 'Signing out…' : 'Sign out'}
                </Button>
              </div>
            </dl>
          </Card>
        </div>
      </div>
    </div>
  )
}
