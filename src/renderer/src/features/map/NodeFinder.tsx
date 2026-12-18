import { useEffect, useMemo, useRef, useState } from 'react'
import { Crosshair, Footprints, Search, X } from 'lucide-react'
import { NodeIcon } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toHex } from '@/lib/meshcore/bytes'
import type { Contact } from '@/lib/meshcore/types'
import { hasLocation, relativeTime } from '@/lib/format'
import { useMesh } from '@/store/mesh'
import { displayName, useNotes } from '@/store/notes'
import { useTracking } from '@/store/tracking'
import { useUi } from '@/store/ui'
import { cn } from '@/lib/utils'

/** `self` is this radio; any other key is a contact. */
export type NodePick = (key: string | 'self') => void

interface Row {
  key: string
  name: string
  type: number | 'self'
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** Nodes with a location matching `q`, this radio first, then by name. Only worked out while the list is `open`. */
function useRows(located: Contact[], q: string, open = true): Row[] {
  const self = useMesh((s) => s.selfInfo)
  const notes = useNotes((s) => s.notes)
  return useMemo(() => {
    if (!open) return []
    const needle = q.trim().toLowerCase()
    const rows: Row[] = []
    for (const c of located) {
      const key = toHex(c.publicKey)
      const name = displayName(key, c.name, notes)
      if (!needle || name.toLowerCase().includes(needle) || c.name.toLowerCase().includes(needle)) rows.push({ key, name, type: c.type })
    }
    rows.sort((a, b) => byName.compare(a.name, b.name))
    if (self && hasLocation(self.lat, self.lon) && (!needle || self.name.toLowerCase().includes(needle) || 'you'.startsWith(needle))) {
      rows.unshift({ key: 'self', name: `${self.name} (you)`, type: 'self' })
    }
    return rows
  }, [located, q, notes, self, open])
}

function NodeRows({ rows, active, onHover, onPick, className }: { rows: Row[]; active?: number; onHover?: (i: number) => void; onPick: NodePick; className?: string }) {
  const contacts = useMesh((s) => s.contacts)
  const lastHeard = useMesh((s) => s.lastHeard)
  const tracked = useTracking((s) => s.nodes)
  const focusKey = useUi((s) => s.detailKey)
  return (
    <div role="listbox" aria-label="Nodes" className={className}>
      {rows.map((r, i) => {
        const c = r.type === 'self' ? undefined : contacts[r.key]
        return (
          <button
            key={r.key}
            id={`node-${r.key}`}
            role="option"
            aria-selected={i === active}
            onMouseMove={() => onHover?.(i)}
            onClick={() => onPick(r.key)}
            className={cn(
              'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors duration-150 pointer-coarse:py-3',
              i === active ? 'bg-accent' : onHover ? '' : 'hover:bg-accent/60',
              focusKey === r.key && 'font-medium',
            )}
          >
            {r.type === 'self' ? <Crosshair className="size-4 shrink-0 text-primary" /> : <NodeIcon type={r.type} className="text-muted-foreground" />}
            <span className="truncate">{r.name}</span>
            {r.key in tracked && <Footprints className="size-3.5 shrink-0 text-muted-foreground" role="img" aria-label="Tracked" />}
            {c && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{relativeTime(lastHeard[r.key] ?? c.lastAdvert * 1000)}</span>}
          </button>
        )
      })}
    </div>
  )
}

const HINT = (touch: boolean) => `${touch ? 'Press and hold' : 'Right-click'} the map to set your location, estimate coverage or draw a link profile.`

/** Desktop: a search field over the map. Its results drop down under it while it has focus. */
export function NodeFinder({ located, onPick }: { located: Contact[]; onPick: NodePick }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const rows = useRows(located, q, open)
  const at = Math.min(active, rows.length - 1)

  // Keep the highlighted row in view while arrowing through the list.
  useEffect(() => {
    if (open) document.getElementById(`node-${rows[at]?.key}`)?.scrollIntoView({ block: 'nearest' })
  }, [at, rows, open])

  const pick = (key: string) => {
    onPick(key)
    setQ('')
    setOpen(false)
    input.current?.blur()
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={input}
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setActive(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
            const d = e.key === 'ArrowDown' ? 1 : -1
            setActive((a) => (Math.min(a, rows.length - 1) + d + rows.length) % Math.max(rows.length, 1))
          } else if (e.key === 'Enter' && rows[at]) {
            e.preventDefault()
            pick(rows[at].key)
          } else if (e.key === 'Escape') {
            setQ('')
            setOpen(false)
            input.current?.blur()
          }
        }}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-activedescendant={open && rows[at] ? `node-${rows[at].key}` : undefined}
        placeholder="Find a node"
        className="h-8 w-60 bg-card pl-8 dark:bg-card"
      />
      {open && (
        // Mouse presses inside (the scrollbar too) keep focus in the field, so the list stays open.
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-full left-0 z-20 mt-1 w-72 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
        >
          {rows.length > 0 ? (
            <NodeRows rows={rows} active={at} onHover={setActive} onPick={pick} className="max-h-[min(360px,55vh)] overflow-y-auto py-1" />
          ) : (
            <p className="px-3 py-4 text-sm text-muted-foreground">
              {located.length === 0 ? 'No contacts have shared a location yet. Nodes appear once their adverts include one.' : 'No matches.'}
            </p>
          )}
          <p className="border-t px-3 py-2 text-xs text-muted-foreground">{HINT(false)}</p>
        </div>
      )}
    </div>
  )
}

/** Phones: the node list over the whole map, with the legend. */
export function NodeSheet({ located, onPick, onClose }: { located: Contact[]; onPick: NodePick; onClose: () => void }) {
  const [q, setQ] = useState('')
  const rows = useRows(located, q)
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-background">
      <div className="flex h-14 shrink-0 items-center border-b pr-2 pl-4">
        <h2 className="text-base font-semibold">Nodes</h2>
        <span className="ml-auto text-xs text-muted-foreground">{located.length} with location</span>
        <Button size="icon" variant="ghost" className="ml-2 size-10" onClick={onClose} aria-label="Close node list">
          <X className="size-4" />
        </Button>
      </div>
      <div className="relative p-3">
        <Search className="pointer-events-none absolute top-1/2 left-5.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a node" className="h-9 pl-8" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <NodeRows rows={rows} onPick={onPick} />
        {located.length === 0 && <p className="p-4 text-sm text-muted-foreground">No contacts have shared a location yet. Nodes appear here once their adverts include one.</p>}
      </div>
      <div className="space-y-2 border-t p-3 text-xs text-muted-foreground">
        <Legend />
        <p>{HINT(true)}</p>
      </div>
    </div>
  )
}

const KINDS = [
  ['var(--primary)', 'Companion'],
  ['var(--success)', 'Repeater'],
  ['var(--mention)', 'Room server'],
  ['var(--warning)', 'Sensor'],
] as const

/** `heard`: also explain the hollow markers of nodes heard but not added. */
export function Legend({ className, heard = false }: { className?: string; heard?: boolean }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
      {KINDS.map(([color, label]) => (
        <span key={label} className="flex items-center gap-1.5">
          <svg width="8" height="8" aria-hidden>
            <circle cx="4" cy="4" r="4" fill={color} />
          </svg>
          {label}
        </span>
      ))}
      {heard && (
        <span className="flex items-center gap-1.5">
          <svg width="8" height="8" aria-hidden>
            <circle cx="4" cy="4" r="3.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          Not added
        </span>
      )}
    </div>
  )
}
