import { Database, FlaskConical, RotateCcw, ShieldCheck } from 'lucide-react'
import { Badge } from './Badge'
import { Button } from './Button'

interface DemoNoticeBannerProps {
  compact?: boolean
  roleLabel?: string
  onReset?: () => void
  onExitDemo?: () => void
}

export function DemoNoticeBanner({
  compact = false,
  roleLabel,
  onReset,
  onExitDemo,
}: DemoNoticeBannerProps) {
  if (compact) {
    return (
      <div
        role="note"
        aria-label="Demo Data Mode notice"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950"
      >
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge tone="amber" dot>
            DEMO MODE
          </Badge>
          <span>
            Viewing isolated sample data only. No real-world deliveries occurred and
            nothing is written to AWS.
          </span>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {onReset ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onReset}
              className="h-7 text-amber-900 hover:bg-amber-100"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset demo
            </Button>
          ) : null}
          {onExitDemo ? (
            <Button
              variant="outline"
              size="sm"
              onClick={onExitDemo}
              className="h-7 border-amber-300 bg-white text-amber-950 hover:bg-amber-100"
            >
              <Database className="h-3 w-3" aria-hidden="true" />
              Switch to Live AWS
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      role="note"
      aria-label="Demo Data Mode active"
      className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/95 p-4 text-sm text-amber-950 shadow-xs lg:flex-row lg:items-center"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
          <FlaskConical className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="amber" dot>
              DEMO DATA MODE
            </Badge>
            <p className="font-semibold text-amber-950">
              Isolated Sample Records — Live AWS Data Hidden
            </p>
            {roleLabel ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                <ShieldCheck className="h-3 w-3 text-forest-700" aria-hidden="true" />
                RBAC: {roleLabel}
              </span>
            ) : null}
          </div>
          <p className="text-xs leading-relaxed text-amber-900">
            All records shown below are clearly labelled <strong>DEMO</strong> sample
            data stored strictly in browser memory. Zero changes are sent to Amazon
            DynamoDB or Cognito, and no actual winter-relief deliveries are represented.
            Role-based permissions remain enforced.
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {onReset ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={onReset}
            className="text-amber-950 hover:bg-amber-100"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Demo Data
          </Button>
        ) : null}
        {onExitDemo ? (
          <Button
            variant="outline"
            size="sm"
            onClick={onExitDemo}
            className="border-amber-300 bg-white text-amber-950 hover:bg-amber-100"
          >
            <Database className="h-3.5 w-3.5" aria-hidden="true" />
            Switch to Live AWS Mode
          </Button>
        ) : null}
      </div>
    </div>
  )
}

interface DemoModePausedCardProps {
  featureName: string
  description?: string
  onSwitchToLive: () => void
}

export function DemoModePausedCard({
  featureName,
  description,
  onSwitchToLive,
}: DemoModePausedCardProps) {
  return (
    <section
      role="status"
      aria-label={`${featureName} paused in Demo Data Mode`}
      className="rounded-2xl border border-amber-300 bg-amber-50/70 p-6 text-amber-950"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="amber" dot>
          DEMO MODE
        </Badge>
        <h2 className="text-base font-semibold text-amber-950">
          {featureName} is paused in Demo Data Mode
        </h2>
      </div>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-amber-900">
        {description ??
          `To keep sample data strictly isolated from real AWS accounts and DynamoDB records, ${featureName.toLowerCase()} does not read or modify production AWS data while Demo Data Mode is active.`}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="mt-4 border-amber-300 bg-white text-amber-950 hover:bg-amber-100"
        onClick={onSwitchToLive}
      >
        <Database className="h-3.5 w-3.5" aria-hidden="true" />
        Switch to Live AWS Mode
      </Button>
    </section>
  )
}
