import { useMemo } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AdvType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import { otherNames } from '@/lib/prefixes'
import { useMesh } from '@/store/mesh'
import { displayName, useNotes } from '@/store/notes'
import { useClashes } from '@/store/clashes'
import { cn } from '@/lib/utils'

/** Repeater contacts by name, for typing routes. */
function useRepeaters() {
  const contacts = useMesh((s) => s.contacts)
  const notes = useNotes((s) => s.notes)
  return useMemo(
    () =>
      Object.entries(contacts)
        .filter(([, c]) => c.type === AdvType.Repeater)
        .map(([key, c]) => ({ key, c, name: displayName(key, c.name, notes) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [contacts, notes],
  )
}

/** Your repeaters as buttons that add their hash to a route being typed, so nobody has to know the hex. */
export function RepeaterChips({ size, onPick, className }: { size: number; onPick: (hash: string) => void; className?: string }) {
  const repeaters = useRepeaters()
  const notes = useNotes((s) => s.notes)
  const clashes = useClashes()
  if (repeaters.length === 0) return null
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {repeaters.map(({ key, c, name }) => {
        const h = toHex(c.publicKey.slice(0, size))
        // Clashes are worked out at the radio's hash size; longer hashes may tell the repeaters apart.
        const clash = clashes.size === size ? clashes.byKey.get(key) : undefined
        return (
          <Button
            key={key}
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            title={clash ? `Shares ${h} with ${otherNames(clash, key, (n) => displayName(n.key, n.name, notes))}, so it's ambiguous` : undefined}
            onClick={() => onPick(h)}
          >
            {clash && <TriangleAlert className="size-3 text-warning" aria-label="Prefix shared with another repeater" />}
            {name} <span className="font-mono text-muted-foreground">{h}</span>
          </Button>
        )
      })}
    </div>
  )
}

/** The repeaters a typed route passes, by name, so a mistyped hash stands out. */
export function RouteNames({ hops }: { hops: string[] }) {
  const repeaters = useRepeaters()
  return (
    <>
      {hops.map((h, i) => {
        const names = repeaters.filter((r) => r.key.startsWith(h)).map((r) => r.name)
        return (
          <span key={i}>
            {i > 0 && ' → '}
            {names.length > 0 ? (
              names.join(' or ')
            ) : (
              <>
                <span className="font-mono">{h}</span> (not a repeater you know)
              </>
            )}
          </span>
        )
      })}
    </>
  )
}
