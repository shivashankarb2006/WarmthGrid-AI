import { useEffect, useState } from 'react'
import { Database, FlaskConical, Menu, X } from 'lucide-react'
import { Outlet } from 'react-router-dom'
import { useAuth } from '../../app/useAuth'
import { useWarmthGrid } from '../../app/useWarmthGrid'
import { NotificationBell } from '../notifications/NotificationBell'
import { DemoNoticeBanner } from '../ui/DemoNoticeBanner'
import { BrandMark } from './BrandMark'
import { ProfileDropdown } from './ProfileDropdown'
import { SidebarNav } from './SidebarNav'

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const { user } = useAuth()
  const {
    isDemoDataMode,
    isDevAuthBypassDemo,
    dataSourceVersion,
    setDataSourceMode,
    resetDemoState,
  } = useWarmthGrid()

  const roleLabel = user?.groups?.length
    ? user.groups.join(', ')
    : isDevAuthBypassDemo
      ? 'Local Dev Preview'
      : 'Authenticated'

  useEffect(() => {
    if (!mobileOpen) return
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false)
    }
    window.addEventListener('keydown', handleEsc)
    return () => window.removeEventListener('keydown', handleEsc)
  }, [mobileOpen])

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:sticky lg:top-0 lg:block lg:h-screen">
        <SidebarNav />
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation menu"
          className="fixed inset-0 z-50 flex lg:hidden"
        >
          <div
            className="fixed inset-0 bg-forest-900/45 backdrop-blur-[2px]"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            aria-label="Mobile navigation drawer"
            className="relative z-10 h-full w-72 max-w-[85vw] shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-4 rounded-lg p-1.5 text-ink-subtle hover:bg-surface-muted hover:text-ink"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <SidebarNav onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`sticky top-0 z-30 border-b px-3 py-3 backdrop-blur-md sm:px-6 lg:px-8 ${
            isDemoDataMode
              ? 'border-amber-300 bg-amber-50/95'
              : 'border-border-warm bg-surface/90'
          }`}
        >
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 sm:gap-3">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileOpen}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-warm bg-surface text-ink hover:bg-surface-muted lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="shrink-0 lg:hidden">
                <BrandMark compact />
              </div>
              <span className="hidden truncate text-xs font-medium text-ink-subtle lg:inline">
                Winter Relief Coordination Platform
              </span>
              {isDemoDataMode ? (
                <span className="hidden items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900 sm:inline-flex">
                  <FlaskConical className="h-3 w-3" aria-hidden="true" />
                  Demo
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
              <div
                role="group"
                aria-label="Data source mode"
                className="inline-flex items-center rounded-xl border border-border-warm bg-canvas p-0.5 text-[11px] font-semibold"
              >
                <button
                  type="button"
                  aria-pressed={!isDemoDataMode}
                  onClick={() => setDataSourceMode('live')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 transition focus-visible:outline-2 focus-visible:outline-forest-600 sm:px-2.5 ${
                    !isDemoDataMode
                      ? 'bg-forest-700 text-white shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Database className="h-3 w-3" aria-hidden="true" />
                  <span>Live</span>
                </button>
                <button
                  type="button"
                  aria-pressed={isDemoDataMode}
                  onClick={() => setDataSourceMode('demo')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 transition focus-visible:outline-2 focus-visible:outline-amber-600 sm:px-2.5 ${
                    isDemoDataMode
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <FlaskConical className="h-3 w-3" aria-hidden="true" />
                  <span>Demo</span>
                </button>
              </div>
              <NotificationBell />
              <ProfileDropdown />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          {isDemoDataMode ? (
            <DemoNoticeBanner
              roleLabel={roleLabel}
              onReset={resetDemoState}
              onExitDemo={() => setDataSourceMode('live')}
            />
          ) : null}
          <div
            key={`${isDemoDataMode ? 'demo' : 'live'}:${dataSourceVersion}`}
            className="animate-fade-up"
          >
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
