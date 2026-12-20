import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  ClipboardList,
  HeartHandshake,
  History,
  Home,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquare,
  Package,
  PackagePlus,
  ShieldCheck,
  Sparkles,
  Truck,
  UserCircle,
  UserPlus,
  Users,
} from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../app/useAuth'
import { BrandMark } from './BrandMark'

interface SidebarNavProps {
  onNavigate?: () => void
}

interface NavItem {
  to: string
  label: string
  icon: typeof LayoutDashboard
  matchTab?: string | null
}

interface NavGroup {
  label: string
  items: NavItem[]
}

function buildNavGroups(groups: string[]): NavGroup[] {
  const isAdmin = groups.includes('Admins')
  const isDonor = groups.includes('Donors')
  const isCoordinator = groups.includes('ShelterCoordinators')
  const isVolunteer = groups.includes('Volunteers')

  if (isAdmin) {
    return [
      {
        label: 'Administration',
        items: [
          { to: '/admin', label: 'Admin Dashboard', icon: LayoutDashboard },
          { to: '/admin/applications', label: 'Admin Applications', icon: ClipboardList },
          { to: '/admin/users', label: 'User Management', icon: Users },
          { to: '/admin/centres', label: 'Collection Centre Management', icon: ShieldCheck },
          { to: '/admin/activity', label: 'Activity Feed', icon: Activity },
          { to: '/admin/support', label: 'Support Management', icon: MessageSquare },
        ],
      },
      {
        label: 'Operations',
        items: [
          { to: '/donations', label: 'Donation Management', icon: HeartHandshake, matchTab: null },
          { to: '/shelters', label: 'Shelter Management', icon: Building2 },
          { to: '/allocation', label: 'Smart Allocation', icon: Sparkles },
          { to: '/volunteers', label: 'Volunteer Management', icon: Users },
          { to: '/deliveries', label: 'Delivery Management', icon: Truck },
          { to: '/analytics', label: 'Impact Analytics', icon: BarChart3 },
        ],
      },
      {
        label: 'Account',
        items: [
          { to: '/notifications', label: 'Notifications', icon: Bell },
          { to: '/profile', label: 'My Profile', icon: UserCircle },
        ],
      },
    ]
  }

  const result: NavGroup[] = []

  if (isCoordinator) {
    result.push({
      label: 'Shelter Coordination',
      items: [
        { to: '/dashboard', label: 'Shelter Dashboard', icon: LayoutDashboard },
        { to: '/shelters', label: 'Shelter Requests', icon: Building2 },
        { to: '/inventory', label: 'Shelter Inventory', icon: Package },
      ],
    })
  } else if (isVolunteer) {
    result.push({
      label: 'Volunteer Operations',
      items: [
        { to: '/dashboard', label: 'Volunteer Dashboard', icon: LayoutDashboard },
        { to: '/deliveries', label: 'Assigned Deliveries', icon: Truck },
        { to: '/volunteers', label: 'Delivery Status', icon: MapPin },
      ],
    })
  } else if (isDonor) {
    result.push({
      label: 'Donor Overview',
      items: [
        { to: '/dashboard', label: 'Donor Dashboard', icon: LayoutDashboard },
        { to: '/donations?tab=register', label: 'Register Donation', icon: PackagePlus, matchTab: 'register' },
        { to: '/donations', label: 'My Donations', icon: HeartHandshake, matchTab: null },
        { to: '/donations?tab=history', label: 'Donation History', icon: History, matchTab: 'history' },
        { to: '/donations?tab=tracking', label: 'Donation Tracking', icon: MapPin, matchTab: 'tracking' },
      ],
    })
  }

  if (isDonor && (isCoordinator || isVolunteer)) {
    result.push({
      label: 'Donor Actions',
      items: [
        { to: '/donations?tab=register', label: 'Register Donation', icon: PackagePlus, matchTab: 'register' },
        { to: '/donations', label: 'My Donations', icon: HeartHandshake, matchTab: null },
        { to: '/donations?tab=history', label: 'Donation History', icon: History, matchTab: 'history' },
        { to: '/donations?tab=tracking', label: 'Donation Tracking', icon: MapPin, matchTab: 'tracking' },
      ],
    })
  }

  if (isCoordinator && isVolunteer) {
    result.push({
      label: 'Volunteer Actions',
      items: [
        { to: '/deliveries', label: 'Assigned Deliveries', icon: Truck },
        { to: '/volunteers', label: 'Delivery Status', icon: MapPin },
      ],
    })
  }

  const appItems: NavItem[] = []
  if (isDonor) {
    appItems.push({ to: '/request-access', label: 'Request Access', icon: UserPlus })
  }
  if (isDonor || isCoordinator || isVolunteer) {
    appItems.push({ to: '/my-applications', label: 'My Applications', icon: ClipboardList })
  }
  if (appItems.length > 0) {
    result.push({ label: 'Applications', items: appItems })
  }

  result.push({
    label: 'Account & Support',
    items: [
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/support', label: 'Support & Messages', icon: MessageSquare },
      { to: '/profile', label: 'My Profile', icon: UserCircle },
    ],
  })

  return result
}

export function SidebarNav({ onNavigate }: SidebarNavProps) {
  const { user, signOutUser } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const currentTab = new URLSearchParams(location.search).get('tab')

  const visibleGroups = buildNavGroups(user?.groups ?? [])

  const isItemActive = (item: NavItem, routerIsActive: boolean): boolean => {
    if (item.matchTab !== undefined) {
      const targetPath = item.to.split('?')[0]
      if (location.pathname !== targetPath) return false
      if (item.matchTab === null) {
        return !currentTab || currentTab === 'overview'
      }
      return currentTab === item.matchTab
    }
    if (item.to === '/profile' && location.pathname === '/account') return true
    if (item.to === '/admin') return location.pathname === '/admin'
    return routerIsActive
  }

  return (
    <div className="flex h-full flex-col justify-between overflow-y-auto border-r border-border-warm bg-surface px-4 py-5">
      <div>
        <div className="px-2 pb-5">
          <NavLink
            to="/"
            onClick={onNavigate}
            aria-label="WarmthGrid AI Home"
            className="block rounded-xl focus-visible:outline-2 focus-visible:outline-forest-600"
          >
            <BrandMark compact />
          </NavLink>
        </div>

        <nav aria-label="Main navigation" className="space-y-5">
          {visibleGroups.map((group) => (
            <div key={group.label}>
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
                {group.label}
              </p>

              <ul className="mt-1.5 space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon

                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === '/admin'}
                        onClick={onNavigate}
                        className={({ isActive }) => {
                          const active = isItemActive(item, isActive)
                          return `flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-forest-600 ${
                            active
                              ? 'bg-forest-700 text-white shadow-xs'
                              : 'text-ink-muted hover:bg-forest-50 hover:text-forest-800'
                          }`
                        }}
                      >
                        <Icon
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.label}</span>
                      </NavLink>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="mt-6 space-y-3 border-t border-border-warm pt-4">
        <div className="rounded-xl border border-border-warm bg-canvas p-3 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-ink">
            <ShieldCheck
              className="h-3.5 w-3.5 text-forest-700"
              aria-hidden="true"
            />
            <span>Role-Based Access</span>
          </div>
          <p className="mt-1 leading-relaxed text-ink-subtle">
            Enforced server-side by Amazon Cognito, AppSync, and Lambda.
          </p>
        </div>

        {user ? (
          <button
            type="button"
            onClick={() => {
              void signOutUser().finally(() =>
                navigate('/login', { replace: true }),
              )
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-ink hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-forest-600"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign Out
          </button>
        ) : null}

        <NavLink
          to="/"
          onClick={onNavigate}
          className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-ink-muted transition hover:bg-surface-muted hover:text-ink"
        >
          <Home className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Landing Page
        </NavLink>
      </div>
    </div>
  )
}
