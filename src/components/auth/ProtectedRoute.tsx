import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../app/useAuth'
import { isLocalDemoMode } from '../../app/demoMode'
import { isTokenExpired } from '../../lib/authRedirect'

export function ProtectedRoute() {
  const { user, loading, refreshSession } = useAuth()
  const location = useLocation()
  const demoMode = isLocalDemoMode()

  const expired =
    Boolean(user) &&
    typeof user?.sessionExpiresAt === 'number' &&
    isTokenExpired(user.sessionExpiresAt)

  useEffect(() => {
    if (!demoMode && expired) {
      void refreshSession()
    }
  }, [demoMode, expired, refreshSession])

  if (demoMode) return <Outlet />

  if (loading || expired) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div role="status" aria-live="polite" className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-forest-700 border-t-transparent" />
          <p className="mt-4 text-sm text-gray-600">
            Checking your session...
          </p>
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location }}
      />
    )
  }

  return <Outlet />
}
