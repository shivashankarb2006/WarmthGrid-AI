import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Database,
  HeartHandshake,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  ThermometerSnowflake,
  Truck,
  Users,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../app/useAuth'
import { getDefaultRouteForGroups } from '../lib/authRedirect'
import { BrandMark } from '../components/layout/BrandMark'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'

const PROBLEM_CARDS = [
  {
    icon: Layers,
    title: 'Fragmented Donation Inventory',
    description:
      'Winter coats, blankets, and thermal kits arrive across separate community drives and drop-off centres without unified stock visibility.',
  },
  {
    icon: ThermometerSnowflake,
    title: 'Uneven Shelter Urgency',
    description:
      'Cold snaps hit warming shelters unevenly, yet requests often rely on phone trees and spreadsheets instead of real-time priority signals.',
  },
  {
    icon: Truck,
    title: 'Unmatched Last-Mile Logistics',
    description:
      'Volunteers are eager to drive relief loads, but without clear pickup-to-shelter pairings, critical warmth sits idle in storage.',
  },
]

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Log & Inspect Donations',
    description:
      'Donors and administrators register verified winter supplies against real collection centres with transactional capacity checks.',
    icon: HeartHandshake,
  },
  {
    step: '02',
    title: 'Track Shelter Requirements',
    description:
      'Authorized shelter coordinators post prioritized winter needs with occupancy context and needed-by deadlines.',
    icon: Building2,
  },
  {
    step: '03',
    title: 'Explainable Allocation',
    description:
      'An AWS Lambda rule-based scoring engine pairs available stock with shelter demand and explains each score factor.',
    icon: Sparkles,
  },
  {
    step: '04',
    title: 'Coordinate Volunteers',
    description:
      'Administrators assign authorized volunteers and track deliveries safely from pending through completion.',
    icon: Users,
  },
]

const KEY_BENEFITS = [
  {
    title: 'Cold-Snap Prioritization',
    detail:
      'Evaluates request urgency, district proximity, inventory fit, and overnight temperature exposure before staging supplies.',
  },
  {
    title: 'Transactional Inventory Safety',
    detail:
      'DynamoDB conditional transactions protect against over-allocation, capacity overflows, and duplicate delivery assignments.',
  },
  {
    title: 'Role-Separated Access Control',
    detail:
      'Amazon Cognito groups, AppSync field-level authorization, filter guards, and Lambda checks enforce least privilege.',
  },
  {
    title: 'Donor Privacy by Design',
    detail:
      'Individual donor identities are masked in operational inventory queries while donors retain access to their own records.',
  },
]

const PLATFORM_PILLARS = [
  {
    icon: Lock,
    title: 'Amazon Cognito',
    detail: 'Authentication, email verification, password reset & 4 RBAC groups (Admins, Donors, ShelterCoordinators, Volunteers)',
    statusLabel: 'DEPLOYED AND VERIFIED',
    statusTone: 'forest' as const,
    tone: 'bg-forest-50 text-forest-700',
  },
  {
    icon: ShieldCheck,
    title: 'AWS AppSync',
    detail: 'GraphQL API with field-level authorization, ownership rules & restricted filter/mutation guards',
    statusLabel: 'DEPLOYED AND VERIFIED',
    statusTone: 'forest' as const,
    tone: 'bg-teal-50 text-teal-700',
  },
  {
    icon: Sparkles,
    title: 'AWS Lambda',
    detail: 'Validated backend logic for donations, profiles, support, notifications, applications, allocation & dispatch',
    statusLabel: 'DEPLOYED AND VERIFIED',
    statusTone: 'forest' as const,
    tone: 'bg-amber-50 text-amber-700',
  },
  {
    icon: Database,
    title: 'Amazon DynamoDB',
    detail: 'On-demand tables with exact GSI queries and atomic conditional transactions',
    statusLabel: 'DEPLOYED, AWAITING LIVE DATA',
    statusTone: 'teal' as const,
    tone: 'bg-surface-muted text-ink',
  },
]

export function LandingPage() {
  const { user, signOutUser } = useAuth()
  const navigate = useNavigate()
  const homeRoute = user ? getDefaultRouteForGroups(user.groups) : '/dashboard'
  const isAdmin = user?.groups.includes('Admins') ?? false

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-border-warm bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-4 sm:px-6 sm:py-3.5 lg:px-8">
          <Link
            to="/"
            className="shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-forest-600"
          >
            <span className="xl:hidden">
              <BrandMark compact />
            </span>
            <span className="hidden xl:inline-flex">
              <BrandMark />
            </span>
          </Link>

          <nav
            aria-label="Landing sections"
            className="hidden items-center gap-6 whitespace-nowrap text-sm font-medium text-ink-muted lg:flex"
          >
            <a href="#problem" className="transition hover:text-forest-700">
              Problem
            </a>
            <a href="#how-it-works" className="transition hover:text-forest-700">
              How It Works
            </a>
            <a href="#benefits" className="transition hover:text-forest-700">
              Benefits
            </a>
            <a href="#platform" className="transition hover:text-forest-700">
              Platform Scope
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {user ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="whitespace-nowrap px-2.5 sm:h-10 sm:px-4 sm:text-sm"
                  onClick={() => {
                    void signOutUser().finally(() => navigate('/login', { replace: true }))
                  }}
                >
                  Sign Out
                </Button>
                <Link to={homeRoute} className="shrink-0">
                  <Button
                    variant="primary"
                    size="sm"
                    className="whitespace-nowrap px-2.5 sm:h-10 sm:px-4 sm:text-sm"
                  >
                    {isAdmin ? 'Admin' : 'Dashboard'}
                    <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                  </Button>
                </Link>
              </>
            ) : (
              <>
                <Link to="/login" className="shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    className="whitespace-nowrap px-2.5 sm:h-10 sm:px-4 sm:text-sm"
                  >
                    Sign In
                  </Button>
                </Link>
                <Link to="/dashboard" className="shrink-0">
                  <Button
                    variant="primary"
                    size="sm"
                    className="whitespace-nowrap px-2.5 sm:h-10 sm:px-4 sm:text-sm"
                  >
                    Get Started
                    <ArrowRight className="hidden h-3.5 w-3.5 sm:inline sm:h-4 sm:w-4" aria-hidden="true" />
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-border-warm bg-gradient-to-b from-surface to-canvas">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:px-8 lg:py-24">
          <div className="space-y-6 lg:col-span-7">
            <Badge tone="forest" dot>
              AWS-Backed Winter Relief Coordination Platform
            </Badge>

            <h1 className="text-4xl font-extrabold tracking-tight text-ink sm:text-5xl lg:text-[3.4rem] lg:leading-[1.08]">
              Turning donated warmth into{' '}
              <span className="text-forest-700">delivered warmth.</span>
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-ink-muted sm:text-lg">
              <strong className="font-semibold text-ink">WarmthGrid AI</strong>{' '}
              connects winter donors, collection centres, partner shelters, and
              volunteer couriers in one role-secured workspace powered by AWS
              Amplify Gen 2, Cognito, AppSync, Lambda, and DynamoDB.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link to={homeRoute}>
                <Button variant="primary" size="lg">
                  {user
                    ? isAdmin
                      ? 'Open Admin Dashboard'
                      : 'Open Your Dashboard'
                    : 'Get Started'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </Link>
              {user ? (
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => {
                    void signOutUser().finally(() => navigate('/login', { replace: true }))
                  }}
                >
                  Switch Account
                </Button>
              ) : (
                <Link to="/register">
                  <Button variant="outline" size="lg">
                    Create Donor Account
                  </Button>
                </Link>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-ink-subtle">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-forest-600" aria-hidden="true" />
                Real Cognito sign-in &amp; role separation
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-teal-600" aria-hidden="true" />
                Live AWS by default; optional isolated Demo Mode clearly labelled
              </span>
            </div>
          </div>

          {/* Architecture Overview Card */}
          <div className="lg:col-span-5">
            <Card className="overflow-hidden border-forest-200/70 bg-surface p-6">
              <div className="flex items-center justify-between border-b border-border-warm pb-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-forest-700">
                    System Architecture
                  </p>
                  <p className="text-sm font-semibold text-ink">
                    WarmthGrid AWS Backend
                  </p>
                </div>
                <Badge tone="forest">Cloud Backend</Badge>
              </div>

              <div className="mt-5 grid gap-3">
                {PLATFORM_PILLARS.map((pillar) => {
                  const Icon = pillar.icon
                  return (
                    <div
                      key={pillar.title}
                      className="flex items-start gap-3 rounded-xl border border-border-warm/80 bg-canvas p-3.5"
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${pillar.tone}`}
                        aria-hidden="true"
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-ink">
                            {pillar.title}
                          </p>
                          <Badge tone={pillar.statusTone} className="text-[10px]">
                            {pillar.statusLabel}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                          {pillar.detail}
                        </p>
                      </div>
                    </div>
                  )
                })}
              </div>
            </Card>
          </div>
        </div>
      </section>

      {/* Problem Statement */}
      <section id="problem" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-600">
            The Coordination Gap
          </p>
          <h2 className="mt-2 text-2xl font-bold text-ink sm:text-3xl">
            Generosity rarely fails—coordination does.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-muted sm:text-base">
            During winter cold waves, donors give generously, yet shelters still
            face shortages of the exact coats, blankets, and sleeping bags they
            need overnight.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {PROBLEM_CARDS.map((card) => {
            const Icon = card.icon
            return (
              <Card key={card.title} hover className="p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="mt-4 text-lg font-semibold text-ink">
                  {card.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                  {card.description}
                </p>
              </Card>
            )
          })}
        </div>
      </section>

      {/* How It Works */}
      <section
        id="how-it-works"
        className="border-y border-border-warm bg-surface py-16"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-forest-700">
              How It Works
            </p>
            <h2 className="mt-2 text-2xl font-bold text-ink sm:text-3xl">
              Four structured stages from drop-off to shelter handoff
            </h2>
          </div>

          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {WORKFLOW_STEPS.map((item) => {
              const Icon = item.icon
              return (
                <div
                  key={item.step}
                  className="rounded-2xl border border-border-warm bg-canvas p-5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-teal-700">
                      STEP {item.step}
                    </span>
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-ink">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                    {item.description}
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* Key Benefits & Honest Platform Scope */}
      <section id="benefits" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <p className="text-xs font-semibold uppercase tracking-wider text-forest-700">
              Key Benefits
            </p>
            <h2 className="mt-2 text-2xl font-bold text-ink sm:text-3xl">
              Built for clarity under winter pressure
            </h2>

            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {KEY_BENEFITS.map((benefit) => (
                <Card key={benefit.title} className="p-5">
                  <h3 className="text-base font-semibold text-ink">
                    {benefit.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                    {benefit.detail}
                  </p>
                </Card>
              ))}
            </div>
          </div>

          <div id="platform" className="lg:col-span-5">
            <Card className="h-full border-teal-200 bg-teal-50/40 p-6">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-teal-700">
                  Platform Scope
                </span>
                <Badge tone="forest">AWS Backend</Badge>
              </div>
              <h3 className="mt-2 text-xl font-bold text-ink">
                Transparent Operational Capabilities
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                Every operational number in Live AWS Mode reflects authorized
                AWS records. Where no records exist yet, pages display clean
                empty states. An optional in-memory Demo Data Mode displays
                clearly labelled DEMO sample records without touching AWS.
              </p>

              <ul className="mt-5 space-y-3 text-sm">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-forest-700"
                    aria-hidden="true"
                  />
                  <span>
                    <strong>Deployed &amp; verified:</strong> Role-based access
                    (Cognito, AppSync, Lambda), user profiles, in-app support
                    messaging, notification centre, role applications, and
                    donation/shelter/allocation/delivery workflows.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Clock
                    className="mt-0.5 h-4 w-4 shrink-0 text-teal-700"
                    aria-hidden="true"
                  />
                  <span>
                    <strong>Awaiting live data &amp; configuration:</strong>{' '}
                    Live donation submission requires an Admin-registered
                    collection centre. Outbound email requires sender
                    verification and approval before leaving sandbox mode.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Clock
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                    aria-hidden="true"
                  />
                  <span>
                    <strong>Not implemented:</strong> Historical date-range
                    analytics and CSV exports, ML demand forecasting, live GPS
                    telemetry, SMS/push alerts, and QR delivery sign-off.
                  </span>
                </li>
              </ul>

              <div className="mt-6">
                <Link to={homeRoute}>
                  <Button variant="primary" className="w-full">
                    {user && isAdmin
                      ? 'Open Admin Dashboard'
                      : 'Open Operations Dashboard'}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </Link>
              </div>
            </Card>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border-warm bg-surface py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 text-xs text-ink-subtle sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2">
            <strong className="text-ink">WarmthGrid AI</strong>
            <span>·</span>
            <span>Turning donated warmth into delivered warmth.</span>
          </div>
          <p>
            Secured by Amazon Cognito, AWS AppSync, AWS Lambda, and Amazon DynamoDB.
          </p>
        </div>
      </footer>
    </div>
  )
}
