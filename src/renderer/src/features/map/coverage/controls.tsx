import { Signal, SignalHigh, SignalMedium, SignalZero } from 'lucide-react'
import { Slider } from '@/components/ui/slider'
import { cn } from '@/lib/utils'

/** A compact group of mutually exclusive options (bordered, square-cornered segments: not pills). */
export function Segmented<T extends string | number | boolean>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: ReadonlyArray<{ value: T; label: string; title?: string }>
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-md border">
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-7 px-2.5 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground',
            i > 0 && 'border-l',
            o.value === value && 'bg-secondary font-medium text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between gap-3', className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

export function SliderField({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  format,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit: string
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums">
          {format ? format(value) : value}
          {unit === '°' ? '°' : ` ${unit}`}
        </span>
      </div>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} aria-label={label} />
    </div>
  )
}

/** Signal bars icon for a link quality of 0-3 bars, always with a text label next to it. */
export function Bars({ bars, className }: { bars: number; className?: string }) {
  const Icon = bars >= 3 ? Signal : bars === 2 ? SignalHigh : bars === 1 ? SignalMedium : SignalZero
  return <Icon className={cn('size-3.5', className)} aria-hidden />
}

export const barsLabel = (bars: number) => (bars >= 3 ? 'Strong' : bars === 2 ? 'Good' : bars === 1 ? 'Weak' : 'None')
