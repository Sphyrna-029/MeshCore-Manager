import { Gauge, Hash, RadioTower, SquareTerminal, User, Users } from 'lucide-react'
import { AdvType } from '@/lib/meshcore/constants'
import { cn } from '@/lib/utils'

export function NodeIcon({ type, className }: { type: number | 'channel' | 'cli'; className?: string }) {
  const cls = cn('size-4 shrink-0', className)
  if (type === 'channel') return <Hash className={cls} aria-label="Channel" />
  if (type === 'cli') return <SquareTerminal className={cls} aria-label="Console" />
  if (type === AdvType.Repeater) return <RadioTower className={cls} aria-label="Repeater" />
  if (type === AdvType.Room) return <Users className={cls} aria-label="Room server" />
  if (type === AdvType.Sensor) return <Gauge className={cls} aria-label="Sensor" />
  return <User className={cls} aria-label="Companion" />
}

/** Initials avatar with a stable hue per key; a plain filled square, no gradient. */
export function Avatar({ name, seed, type, size = 32 }: { name: string; seed: string; type: number | 'channel'; size?: number }) {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360
  const initials =
    type === 'channel'
      ? null
      : name
          .replace(/[^\p{L}\p{N}\s]/gu, '')
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase())
          .join('') || '?'
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-md text-xs font-semibold text-white"
      style={{ width: size, height: size, background: `hsl(${h} 45% 42%)` }}
      aria-hidden
    >
      {type === 'channel' || type === AdvType.Repeater || type === AdvType.Sensor ? <NodeIcon type={type} /> : initials}
    </div>
  )
}
