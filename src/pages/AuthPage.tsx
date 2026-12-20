import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Eye, EyeOff } from 'lucide-react'
import { useAuth } from '../app/useAuth'
import { MfaChallengePanel } from '../components/auth/MfaChallengePanel'
import {
  getDefaultRouteForGroups,
  resolvePostAuthDestination,
} from '../lib/authRedirect'
import { classifyMfaError, normalizeE164Phone } from '../lib/mfaAuth'

type AuthMode = 'login' | 'register' | 'confirm' | 'forgot' | 'reset'

export function AuthPage() {
  const navigate = useNavigate()
  const location = useLocation()

  const {
    user,
    loading,
    sessionNotice,
    pendingChallenge,
    canResendChallenge,
    clearSessionNotice,
    signInUser,
    confirmSignInChallenge,
    resendSignInChallengeCode,
    cancelSignInChallenge,
    signUpDonor,
    confirmRegistration,
    resendConfirmationCode,
    resetPasswordRequest,
    confirmPasswordReset,
    signOutUser,
  } = useAuth()

  const routeMode: AuthMode =
    location.pathname === '/register'
      ? 'register'
      : location.pathname === '/confirm'
        ? 'confirm'
        : 'login'

  const [subMode, setSubMode] = useState<'forgot' | 'reset' | null>(null)
  const mode: AuthMode = subMode ?? routeMode

  const [name, setName] = useState('')
  const [email, setEmail] = useState(
    () => sessionStorage.getItem('warmthgrid_registration_email') ?? '',
  )
  const [phoneNumber, setPhoneNumber] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [switchingAccount, setSwitchingAccount] = useState(false)

  const fromPathname = (
    location.state as { from?: { pathname?: string; search?: string } } | null
  )?.from
    ? `${(location.state as { from?: { pathname?: string; search?: string } }).from?.pathname ?? ''}${(location.state as { from?: { pathname?: string; search?: string } }).from?.search ?? ''}`
    : null

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      setSubMode(null)
      setShowPassword(false)
      setError('')
      setMessage('')
    })
    return () => {
      active = false
    }
  }, [location.pathname])

  useEffect(() => {
    if (!loading && user && !switchingAccount) {
      const destination = resolvePostAuthDestination(fromPathname, user.groups)
      navigate(destination, { replace: true })
    }
  }, [loading, user, switchingAccount, fromPathname, navigate])

  const changeMode = (nextMode: AuthMode) => {
    setShowPassword(false)
    setError('')
    setMessage('')
    clearSessionNotice()

    if (nextMode === 'forgot' || nextMode === 'reset') {
      setSubMode(nextMode)
      return
    }

    setSubMode(null)
    const path =
      nextMode === 'register'
        ? '/register'
        : nextMode === 'confirm'
          ? '/confirm'
          : '/login'
    navigate(path)
  }

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (loading || busy) return
    setError('')
    setMessage('')
    setBusy(true)

    try {
      const result = await signInUser(email, password)
      if (result.status === 'CHALLENGE_REQUIRED') {
        setPassword('')
        setShowPassword(false)
        if (result.challenge.step === 'CONFIRM_SIGN_UP') {
          const normalized = email.trim().toLowerCase()
          sessionStorage.setItem('warmthgrid_registration_email', normalized)
          changeMode('confirm')
          setMessage('Please confirm your email address before signing in.')
          return
        }
        if (result.challenge.step === 'RESET_PASSWORD') {
          changeMode('forgot')
          setMessage('A password reset is required before you can sign in.')
          return
        }
        return
      }
      setShowPassword(false)
      const destination = resolvePostAuthDestination(
        fromPathname,
        result.user.groups,
      )
      navigate(destination, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.')
    } finally {
      setBusy(false)
    }
  }

  const handleMfaResponse = async (challengeResponse: string) => {
    if (busy) return
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const result = await confirmSignInChallenge(challengeResponse)
      if (result.status === 'CHALLENGE_REQUIRED') {
        if (result.challenge.step === 'CONFIRM_SIGN_UP') {
          cancelSignInChallenge()
          changeMode('confirm')
          setMessage('Please verify your email address to complete sign-in.')
          return
        }
        if (result.challenge.step === 'RESET_PASSWORD') {
          cancelSignInChallenge()
          changeMode('forgot')
          setMessage('Please reset your password to continue.')
          return
        }
        return
      }
      setShowPassword(false)
      const destination = resolvePostAuthDestination(
        fromPathname,
        result.user.groups,
      )
      navigate(destination, { replace: true })
    } catch (err) {
      setError(classifyMfaError(err).message)
    } finally {
      setBusy(false)
    }
  }

  const handleResendMfaCode = async () => {
    if (busy) return
    setError('')
    setMessage('')
    setBusy(true)
    try {
      await resendSignInChallengeCode()
      setMessage('A new verification code has been requested from Amazon Cognito.')
    } catch (err) {
      setError(classifyMfaError(err).message)
    } finally {
      setBusy(false)
    }
  }

  const handleCancelMfa = () => {
    cancelSignInChallenge()
    setPassword('')
    setShowPassword(false)
    setError('')
    setMessage('')
  }

  const handleRegister = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (loading || busy) return
    setError('')
    setMessage('')
    const phoneCheck = normalizeE164Phone(phoneNumber)
    if (phoneCheck.error) {
      setError(phoneCheck.error)
      return
    }
    setBusy(true)

    try {
      await signUpDonor(name, email, password, phoneCheck.value ?? undefined)
      const normalizedEmail = email.trim().toLowerCase()
      sessionStorage.setItem('warmthgrid_registration_email', normalizedEmail)
      setEmail(normalizedEmail)
      setPassword('')
      setPhoneNumber('')
      changeMode('confirm')
      setMessage(
        'Registration submitted. Check your email for the verification code. Phone numbers can also be verified later in My Profile if SMS OTP MFA is enabled.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register.')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (loading || busy) return
    setError('')
    setMessage('')
    setBusy(true)

    try {
      await confirmRegistration(email, code)
      sessionStorage.removeItem('warmthgrid_registration_email')
      setCode('')
      changeMode('login')
      setMessage('Email verified successfully. You can now sign in.')
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Email verification failed.',
      )
    } finally {
      setBusy(false)
    }
  }

  const handleResendCode = async () => {
    setError('')
    setMessage('')
    setBusy(true)

    try {
      await resendConfirmationCode(email)
      setMessage('A new verification code has been requested.')
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to resend the code.',
      )
    } finally {
      setBusy(false)
    }
  }

  const handleForgotSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setMessage('')
    if (!email.trim()) {
      setError('Enter your registered email address.')
      return
    }
    setBusy(true)
    try {
      await resetPasswordRequest(email)
      setSubMode('reset')
      setMessage(
        'Password reset requested. If that account exists, Amazon Cognito sent a reset code to your email.',
      )
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to request password reset.',
      )
    } finally {
      setBusy(false)
    }
  }

  const handleResetSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setMessage('')
    if (password.length < 8) {
      setError('New password must be at least 8 characters long.')
      return
    }
    if (password !== confirmNewPassword) {
      setError('New password and confirmation do not match.')
      return
    }
    setBusy(true)
    try {
      await confirmPasswordReset(email, code, password)
      setPassword('')
      setConfirmNewPassword('')
      setCode('')
      setSubMode(null)
      navigate('/login', { replace: true })
      setMessage('Password reset successfully. You can now sign in.')
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reset password.',
      )
    } finally {
      setBusy(false)
    }
  }

  const handleSwitchAccount = async () => {
    setSwitchingAccount(true)
    setError('')
    setMessage('')
    try {
      await signOutUser()
      setEmail('')
      setPassword('')
      setShowPassword(false)
      setMessage('Signed out. Enter credentials for another account below.')
    } catch {
      setError('Could not confirm remote sign-out, but local session state was cleared.')
    } finally {
      setSwitchingAccount(false)
    }
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
        <section
          role="status"
          className="w-full max-w-md rounded-2xl border border-border-warm bg-surface p-8 text-center shadow-sm"
        >
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-forest-700 border-t-transparent" />
          <p className="mt-4 text-sm font-medium text-ink-muted">
            Checking your session…
          </p>
        </section>
      </main>
    )
  }

  if (user) {
    const dashboardPath = getDefaultRouteForGroups(user.groups)
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
        <section
          role="status"
          className="w-full max-w-md space-y-5 rounded-2xl border border-border-warm bg-surface p-8 text-center shadow-sm"
        >
          <Link to="/" className="text-sm font-semibold text-forest-700 hover:underline">
            WarmthGrid AI
          </Link>
          <div>
            <h1 className="text-xl font-bold text-ink">Already signed in</h1>
            <p className="mt-2 text-sm text-ink-muted">
              Redirecting <strong>{user.email || user.name || 'your account'}</strong> to your dashboard…
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <Link
              to={dashboardPath}
              className="w-full rounded-lg bg-forest-700 px-4 py-3 text-sm font-semibold text-white hover:bg-forest-800"
            >
              Continue to {dashboardPath === '/admin' ? 'Admin Dashboard' : 'Dashboard'}
            </Link>
            <button
              type="button"
              disabled={switchingAccount}
              onClick={() => void handleSwitchAccount()}
              className="w-full rounded-lg border border-border-warm px-4 py-2.5 text-sm font-semibold text-ink-muted hover:bg-surface-muted disabled:opacity-50"
            >
              {switchingAccount ? 'Signing out…' : 'Sign out & switch account'}
            </button>
          </div>
        </section>
      </main>
    )
  }

  if (pendingChallenge && mode === 'login') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
        <section className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <div className="mb-4 text-center">
            <Link
              to="/"
              className="text-sm font-semibold text-forest-700 hover:underline"
            >
              WarmthGrid AI
            </Link>
          </div>
          <MfaChallengePanel
            challenge={pendingChallenge}
            busy={busy}
            canResend={canResendChallenge}
            error={error}
            message={message}
            onSubmitResponse={handleMfaResponse}
            onResendCode={handleResendMfaCode}
            onCancel={handleCancelMfa}
          />
        </section>
      </main>
    )
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
        <div className="mb-8 text-center">
          <Link
            to="/"
            className="text-sm font-semibold text-forest-700 hover:underline"
          >
            WarmthGrid AI
          </Link>

          <h1 className="mt-5 text-2xl font-bold text-gray-900">
            {mode === 'login'
              ? 'Welcome back'
              : mode === 'register'
                ? 'Create your account'
                : mode === 'confirm'
                  ? 'Verify your email'
                  : mode === 'forgot'
                    ? 'Reset your password'
                    : 'Set a new password'}
          </h1>

          <p className="mt-2 text-sm text-gray-600">
            {mode === 'login'
              ? 'Sign in to continue to WarmthGrid AI.'
              : mode === 'register'
                ? 'Register as a donor to get started.'
                : mode === 'confirm'
                  ? 'Enter the verification code sent to your email.'
                  : mode === 'forgot'
                    ? 'Enter your email address to receive a Cognito reset code.'
                    : 'Enter the reset code from your email and choose a new password.'}
          </p>
        </div>

        {sessionNotice && !error && (
          <div
            role="status"
            className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
          >
            {sessionNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {message && (
          <div
            role="status"
            className="mb-5 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700"
          >
            {message}
          </div>
        )}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-5">
            <div>
              <label htmlFor="login-email" className="mb-1 block text-sm font-medium text-gray-700">
                Email address
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                disabled={busy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="login-password" className="block text-sm font-medium text-gray-700">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => changeMode('forgot')}
                  className="text-xs font-semibold text-forest-700 hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  disabled={busy}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-4 py-3 pr-12 outline-none focus:border-forest-700"
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute inset-y-px right-px flex w-11 items-center justify-center rounded-r-[7px] text-ink-muted transition-colors hover:bg-forest-50 hover:text-forest-700 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-forest-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {showPassword ? (
                    <EyeOff className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Eye className="h-5 w-5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-forest-700 px-4 py-3 font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? 'Signing in...' : 'Sign in'}
            </button>

            <p className="text-center text-sm text-gray-600">
              New donor?{' '}
              <button
                type="button"
                onClick={() => changeMode('register')}
                className="font-semibold text-forest-700 hover:underline"
              >
                Create an account
              </button>
            </p>
          </form>
        )}

        {mode === 'register' && (
          <form onSubmit={handleRegister} className="space-y-5">
            <div>
              <label htmlFor="register-name" className="mb-1 block text-sm font-medium text-gray-700">
                Full name
              </label>
              <input
                id="register-name"
                type="text"
                required
                autoComplete="name"
                disabled={busy}
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="Your full name"
              />
            </div>

            <div>
              <label htmlFor="register-email" className="mb-1 block text-sm font-medium text-gray-700">
                Email address
              </label>
              <input
                id="register-email"
                type="email"
                required
                autoComplete="email"
                disabled={busy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <label htmlFor="register-password" className="mb-1 block text-sm font-medium text-gray-700">
                Password
              </label>
              <input
                id="register-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="Create a password"
              />
              <p className="mt-1 text-xs text-gray-500">
                Minimum 8 characters, including uppercase, lowercase, number and symbol.
              </p>
            </div>

            <div>
              <label htmlFor="register-phone" className="mb-1 block text-sm font-medium text-gray-700">
                Mobile number <span className="font-normal text-gray-500">(optional)</span>
              </label>
              <input
                id="register-phone"
                type="tel"
                autoComplete="tel"
                disabled={busy}
                value={phoneNumber}
                onChange={(event) => setPhoneNumber(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="+919876543210"
              />
              <p className="mt-1 text-xs text-gray-500">
                International E.164 format. Optional now — required only if you later enable SMS OTP MFA.
              </p>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-forest-700 px-4 py-3 font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? 'Creating account...' : 'Create donor account'}
            </button>

            <p className="text-center text-sm text-gray-600">
              Already registered?{' '}
              <button
                type="button"
                onClick={() => changeMode('login')}
                className="font-semibold text-forest-700 hover:underline"
              >
                Sign in
              </button>
            </p>
          </form>
        )}

        {mode === 'confirm' && (
          <form onSubmit={handleConfirmation} className="space-y-5">
            <div>
              <label htmlFor="confirm-email" className="mb-1 block text-sm font-medium text-gray-700">
                Email address
              </label>
              <input
                id="confirm-email"
                type="email"
                required
                autoComplete="email"
                disabled={busy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <label htmlFor="confirm-code" className="mb-1 block text-sm font-medium text-gray-700">
                Verification code
              </label>
              <input
                id="confirm-code"
                type="text"
                required
                autoComplete="one-time-code"
                disabled={busy}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="Enter email verification code"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-forest-700 px-4 py-3 font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? 'Verifying...' : 'Verify email'}
            </button>

            <button
              type="button"
              disabled={busy || !email}
              onClick={handleResendCode}
              className="w-full text-sm font-semibold text-forest-700 hover:underline disabled:opacity-50"
            >
              Resend verification code
            </button>

            <p className="text-center text-sm text-gray-600">
              <button
                type="button"
                onClick={() => changeMode('login')}
                className="font-semibold text-forest-700 hover:underline"
              >
                Back to sign in
              </button>
            </p>
          </form>
        )}

        {mode === 'forgot' && (
          <form onSubmit={handleForgotSubmit} className="space-y-5">
            <div>
              <label htmlFor="forgot-email" className="mb-1 block text-sm font-medium text-gray-700">
                Registered email address
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                autoComplete="email"
                disabled={busy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="you@example.com"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-forest-700 px-4 py-3 font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? 'Sending reset code...' : 'Send reset code'}
            </button>

            <p className="text-center text-sm text-gray-600">
              <button
                type="button"
                onClick={() => changeMode('login')}
                className="font-semibold text-forest-700 hover:underline"
              >
                Back to sign in
              </button>
            </p>
          </form>
        )}

        {mode === 'reset' && (
          <form onSubmit={handleResetSubmit} className="space-y-5">
            <div>
              <label htmlFor="reset-email" className="mb-1 block text-sm font-medium text-gray-700">
                Email address
              </label>
              <input
                id="reset-email"
                type="email"
                required
                autoComplete="email"
                disabled={busy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
              />
            </div>
            <div>
              <label htmlFor="reset-code" className="mb-1 block text-sm font-medium text-gray-700">
                Reset code
              </label>
              <input
                id="reset-code"
                type="text"
                required
                autoComplete="one-time-code"
                disabled={busy}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
                placeholder="Enter code from email"
              />
            </div>
            <div>
              <label htmlFor="reset-password" className="mb-1 block text-sm font-medium text-gray-700">
                New password
              </label>
              <input
                id="reset-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
              />
            </div>
            <div>
              <label htmlFor="reset-confirm-password" className="mb-1 block text-sm font-medium text-gray-700">
                Confirm new password
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                disabled={busy}
                value={confirmNewPassword}
                onChange={(event) => setConfirmNewPassword(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-forest-700"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-forest-700 px-4 py-3 font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? 'Resetting password...' : 'Confirm password reset'}
            </button>
            <p className="text-center text-sm text-gray-600">
              <button
                type="button"
                onClick={() => changeMode('login')}
                className="font-semibold text-forest-700 hover:underline"
              >
                Back to sign in
              </button>
            </p>
          </form>
        )}
      </section>
    </main>
  )
}

export default AuthPage
