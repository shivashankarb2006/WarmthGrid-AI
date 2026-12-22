const DEMO_MODE_KEY = 'warmthgrid-local-demo-mode'
const DATA_SOURCE_MODE_KEY = 'warmthgrid-data-source-mode'

export type DataSourceMode = 'live' | 'demo'

/** The local unauthenticated preview switch is available only on Vite's development server. */
export function isLocalDemoMode(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(DEMO_MODE_KEY) === 'enabled'
  } catch {
    return false
  }
}

export function setLocalDemoMode(enabled: boolean): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return
  try {
    if (enabled) window.localStorage.setItem(DEMO_MODE_KEY, 'enabled')
    else window.localStorage.removeItem(DEMO_MODE_KEY)
  } catch {
    // A blocked localStorage should not interrupt normal Cognito/live use.
    return
  }
  window.location.assign('/dashboard')
}

/**
 * Reads the tab-scoped data source mode ('live' by default).
 * Unlike isLocalDemoMode(), this NEVER bypasses Cognito authentication or RBAC.
 */
export function getStoredDataSourceMode(): DataSourceMode {
  if (isLocalDemoMode()) return 'demo'
  if (typeof window === 'undefined') return 'live'
  try {
    return window.sessionStorage.getItem(DATA_SOURCE_MODE_KEY) === 'demo'
      ? 'demo'
      : 'live'
  } catch {
    return 'live'
  }
}

export function setStoredDataSourceMode(mode: DataSourceMode): void {
  if (typeof window === 'undefined') return
  try {
    if (mode === 'demo') window.sessionStorage.setItem(DATA_SOURCE_MODE_KEY, 'demo')
    else window.sessionStorage.removeItem(DATA_SOURCE_MODE_KEY)
  } catch {
    // Blocked sessionStorage should fail safely back to in-memory state.
  }
}

export function isDemoRecordId(id: string | null | undefined): boolean {
  return typeof id === 'string' && (id.startsWith('demo-') || id.startsWith('DEMO-'))
}
