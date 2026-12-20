import { Flame } from 'lucide-react'

interface BrandMarkProps {
  compact?: boolean
}

export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <div className="flex items-center gap-1.5 whitespace-nowrap sm:gap-2.5">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-forest-700 text-amber-300 shadow-xs sm:h-9 sm:w-9">
        <Flame className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
      </div>
      <div className="leading-tight">
        <div className="flex items-center gap-1 sm:gap-1.5">
          <span className="font-display text-sm font-bold tracking-tight text-ink sm:text-base">
            WarmthGrid
          </span>
          <span className="rounded-md bg-teal-50 px-1 py-0.5 text-[10px] font-bold uppercase tracking-wider text-teal-700 sm:px-1.5">
            AI
          </span>
        </div>
        {!compact ? (
          <p className="text-[11px] text-ink-subtle">
            Turning donated warmth into delivered warmth
          </p>
        ) : null}
      </div>
    </div>
  )
}
