import { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { NodeIcon } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { db } from '@/lib/db'
import { AdvType, AdvTypeName } from '@/lib/meshcore/constants'
import { hopLabel } from '@/lib/meshcore/path'
import { cleanupCandidates, DAY_MS, HOUR_MS, type CleanupRules, type Distance } from '@/lib/cleanup'
import { relativeTime } from '@/lib/format'
import { errorText, removeContacts } from '@/lib/session'
import { useMesh } from '@/store/mesh'
import { displayName, useNotes } from '@/store/notes'
import { cn } from '@/lib/utils'

const TYPES = [
  [AdvType.Chat, 'Companions'],
  [AdvType.Repeater, 'Repeaters'],
  [AdvType.Room, 'Rooms'],
  [AdvType.Sensor, 'Sensors'],
] as const

/** Last-heard presets: id, label, and how long ago in ms (null for any time). "custom" takes a number and a unit. */
const HEARD: Array<[string, string, number | null]> = [
  ['any', 'Any time', null],
  ['6h', 'More than 6 hours ago', 6 * HOUR_MS],
  ['12h', 'More than 12 hours ago', 12 * HOUR_MS],
  ['1d', 'More than a day ago', DAY_MS],
  ['3d', 'More than 3 days ago', 3 * DAY_MS],
  ['7d', 'More than a week ago', 7 * DAY_MS],
  ['14d', 'More than 2 weeks ago', 14 * DAY_MS],
  ['30d', 'More than 30 days ago', 30 * DAY_MS],
  ['60d', 'More than 60 days ago', 60 * DAY_MS],
  ['90d', 'More than 90 days ago', 90 * DAY_MS],
  ['180d', 'More than 6 months ago', 180 * DAY_MS],
  ['365d', 'More than a year ago', 365 * DAY_MS],
  ['custom', 'Custom', null],
]
const DEFAULT_HEARD = '30d'

type Unit = 'hours' | 'days' | 'weeks' | 'months'
const UNITS: Array<[Unit, string, string, number]> = [
  ['hours', 'hour', 'hours', HOUR_MS],
  ['days', 'day', 'days', DAY_MS],
  ['weeks', 'week', 'weeks', 7 * DAY_MS],
  ['months', 'month', 'months', 30 * DAY_MS],
]
const DEFAULT_CUSTOM = { amount: '30', unit: 'days' as Unit }

/** A whole number from 1 to 999, or null. */
const parseAmount = (s: string) => (/^\d{1,3}$/.test(s.trim()) && Number(s) >= 1 ? Number(s) : null)

/** A custom amount and unit that says the same as a preset, so switching to Custom doesn't change the list. */
function customFrom(ms: number | null): { amount: string; unit: Unit } {
  if (ms === null) return DEFAULT_CUSTOM
  return ms % DAY_MS === 0 ? { amount: String(ms / DAY_MS), unit: 'days' } : { amount: String(ms / HOUR_MS), unit: 'hours' }
}

const ROUTE: Array<[Distance, string]> = [
  ['any', 'Any route'],
  ['flood', 'No stored route'],
  ['2', '2 or more hops'],
  ['3', '3 or more hops'],
]

const DEFAULT_RULES: Omit<CleanupRules, 'notHeardMs'> = {
  types: TYPES.map(([t]) => t),
  distance: 'any',
  keepMessaged: true,
  keepNoted: true,
}

export function CleanupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const contacts = useMesh((s) => s.contacts)
  const lastHeard = useMesh((s) => s.lastHeard)
  const maxContacts = useMesh((s) => s.deviceInfo?.maxContacts)
  const online = useMesh((s) => s.status === 'connected')
  const deviceKey = useMesh((s) => s.deviceKey)
  const notes = useNotes((s) => s.notes)
  const convs = useLiveQuery(() => (deviceKey ? db.conversations.where('deviceKey').equals(deviceKey).toArray() : []), [deviceKey])

  const [rules, setRules] = useState(DEFAULT_RULES)
  const [heard, setHeard] = useState(DEFAULT_HEARD)
  const [custom, setCustom] = useState(DEFAULT_CUSTOM)
  const amountRef = useRef<HTMLInputElement>(null)
  /** Matches you unticked. */
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [confirm, setConfirm] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const stopRef = useRef(false)

  const keep = useMemo(
    () => ({
      messaged: new Set((convs ?? []).filter((c) => c.convKey.startsWith('c:') && c.lastMessageAt > 0).map((c) => c.convKey.slice(2))),
      noted: new Set(Object.keys(notes)),
    }),
    [convs, notes],
  )
  const amount = parseAmount(custom.amount)
  const unitMs = UNITS.find(([u]) => u === custom.unit)![3]
  const presetMs = HEARD.find(([id]) => id === heard)?.[2] ?? null
  const badAmount = heard === 'custom' && amount === null
  const notHeardMs = heard === 'custom' ? (amount ?? 0) * unitMs : presetMs
  const matches = useMemo(
    () => (badAmount ? [] : cleanupCandidates(contacts, lastHeard, { ...rules, notHeardMs }, keep, Date.now())),
    [contacts, lastHeard, rules, notHeardMs, badAmount, keep],
  )
  const selected = matches.filter((c) => !skipped.has(c.key))
  const count = Object.keys(contacts).length
  const running = progress !== null
  const set = (patch: Partial<typeof DEFAULT_RULES>) => setRules((r) => ({ ...r, ...patch }))
  const plural = (n: number) => `${n} ${n === 1 ? 'contact' : 'contacts'}`

  function close(next: boolean) {
    if (running) return
    if (!next) {
      setRules(DEFAULT_RULES)
      setHeard(DEFAULT_HEARD)
      setCustom(DEFAULT_CUSTOM)
      setSkipped(new Set())
    }
    onOpenChange(next)
  }

  async function remove() {
    setConfirm(false)
    const keys = selected.map((c) => c.key)
    stopRef.current = false
    setProgress({ done: 0, total: keys.length })
    try {
      const r = await removeContacts(keys, (done) => setProgress({ done, total: keys.length }), () => stopRef.current)
      const summary = `Removed ${plural(r.removed)}`
      if (r.failed) toast.error(`${summary}. ${r.failed} could not be removed`, { description: 'The radio refused them. Try again, or remove them one by one.' })
      else if (r.stopped) toast(`${summary}, then stopped`)
      else toast.success(summary)
      setProgress(null)
      setSkipped(new Set())
      if (!r.failed && !r.stopped) close(false)
    } catch (e) {
      setProgress(null)
      toast.error('Cleanup failed', { description: errorText(e) })
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl" onEscapeKeyDown={(e) => running && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Clean up contacts</DialogTitle>
          <DialogDescription>Remove contacts you no longer need, to make room on the radio for new ones.</DialogDescription>
        </DialogHeader>

        {maxContacts ? <StorageMeter used={count} removing={selected.length} max={maxContacts} /> : null}

        <fieldset disabled={running} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cleanup-heard">Last heard</Label>
              <Select
                value={heard}
                onValueChange={(v) => {
                  if (v === 'custom') setCustom(customFrom(presetMs))
                  setHeard(v)
                }}
              >
                <SelectTrigger id="cleanup-heard" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent
                  onCloseAutoFocus={(e) => {
                    if (heard !== 'custom') return
                    e.preventDefault()
                    amountRef.current?.select()
                  }}
                >
                  {HEARD.map(([v, label]) => (
                    <SelectItem key={v} value={v}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {heard === 'custom' && (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">More than</span>
                  <Input
                    ref={amountRef}
                    aria-label="How many"
                    aria-invalid={badAmount || undefined}
                    inputMode="numeric"
                    maxLength={3}
                    className="w-16 tabular-nums"
                    value={custom.amount}
                    onChange={(e) => setCustom((c) => ({ ...c, amount: e.target.value }))}
                  />
                  <Select value={custom.unit} onValueChange={(v) => setCustom((c) => ({ ...c, unit: v as Unit }))}>
                    <SelectTrigger aria-label="Unit" className="min-w-0 flex-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UNITS.map(([u, one, many]) => (
                        <SelectItem key={u} value={u}>
                          {amount === 1 ? one : many}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="text-sm text-muted-foreground">ago</span>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cleanup-route">Route</Label>
              <Select value={rules.distance} onValueChange={(v) => set({ distance: v as Distance })}>
                <SelectTrigger id="cleanup-route" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROUTE.map(([v, label]) => (
                    <SelectItem key={v} value={v}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {TYPES.map(([type, label]) => (
              <label key={type} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={rules.types.includes(type)}
                  onCheckedChange={(on) => set({ types: on ? [...rules.types, type] : rules.types.filter((t) => t !== type) })}
                />
                {label}
              </label>
            ))}
          </div>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={rules.keepMessaged} onCheckedChange={(on) => set({ keepMessaged: on === true })} />
              Keep anyone you've messaged
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={rules.keepNoted} onCheckedChange={(on) => set({ keepNoted: on === true })} />
              Keep contacts with a nickname or notes
            </label>
            <p className="text-xs text-muted-foreground">Favorites are always kept.</p>
          </div>
        </fieldset>

        <MatchList
          matches={matches}
          skipped={skipped}
          setSkipped={setSkipped}
          disabled={running}
          notes={notes}
          empty={badAmount ? 'Enter how long ago as a whole number, from 1 to 999.' : undefined}
        />

        <DialogFooter className="items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {progress
              ? `Removing ${progress.done} of ${progress.total}…`
              : !online
                ? 'Connect the radio to remove contacts.'
                : `${plural(selected.length)} selected`}
          </p>
          <div className="flex gap-2">
            {running ? (
              <Button variant="outline" onClick={() => (stopRef.current = true)}>
                <Loader2 className="size-4 animate-spin" />
                Stop
              </Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => close(false)}>
                  Cancel
                </Button>
                <Button variant="destructive" disabled={!online || selected.length === 0} onClick={() => setConfirm(true)}>
                  Remove {plural(selected.length)}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>

        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {plural(selected.length)} from the radio?</AlertDialogTitle>
              <AlertDialogDescription>
                Messages, nicknames and notes stay on this computer. A contact comes back if you add it again, or when it
                next advertises if the radio adds new nodes automatically.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => void remove()}>
                Remove {plural(selected.length)}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}

/** How full the radio's contact storage is, with the part the cleanup would free. */
function StorageMeter({ used, removing, max }: { used: number; removing: number; max: number }) {
  const share = (n: number) => `${Math.min(100, (n / max) * 100)}%`
  const full = used / max >= 0.9
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between gap-3 text-sm">
        <span>
          {used} of {max} contact slots used{full && <span className="text-warning">, nearly full</span>}
        </span>
        {removing > 0 && <span className="text-muted-foreground">{used - removing} after cleanup</span>}
      </div>
      <div
        role="meter"
        aria-label="Contact storage"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={used}
        className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn('h-full rounded-full', full ? 'bg-warning' : 'bg-primary')} style={{ width: share(used - removing) }} />
        {removing > 0 && <div className="h-full rounded-full bg-destructive/50" style={{ width: share(removing) }} />}
      </div>
    </div>
  )
}

function MatchList({
  matches,
  skipped,
  setSkipped,
  disabled,
  notes,
  empty = 'Nothing matches. Loosen the rules above to see more.',
}: {
  matches: ReturnType<typeof cleanupCandidates>
  skipped: Set<string>
  setSkipped: (s: Set<string>) => void
  disabled: boolean
  notes: ReturnType<typeof useNotes.getState>['notes']
  /** Shown when nothing matches. */
  empty?: string
}) {
  const ticked = matches.filter((c) => !skipped.has(c.key)).length
  const all = ticked === matches.length
  const toggle = (key: string) => {
    const next = new Set(skipped)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setSkipped(next)
  }
  if (matches.length === 0) {
    return <p className="rounded-md border px-3 py-6 text-center text-sm text-muted-foreground">{empty}</p>
  }
  return (
    <div className="space-y-1.5">
      <div className="max-h-64 overflow-y-auto rounded-md border">
        <table className="w-full table-fixed text-sm">
          <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="w-10 py-2 pl-3 text-left font-medium">
                <Checkbox
                  aria-label={all ? 'Untick all' : 'Tick all'}
                  checked={all ? true : ticked === 0 ? false : 'indeterminate'}
                  disabled={disabled}
                  onCheckedChange={() => setSkipped(all ? new Set(matches.map((c) => c.key)) : new Set())}
                />
              </th>
              <th className="py-2 text-left font-medium">Name</th>
              <th className="hidden w-28 px-3 py-2 text-left font-medium sm:table-cell">Type</th>
              <th className="hidden w-24 px-3 py-2 text-left font-medium sm:table-cell">Route</th>
              <th className="w-28 py-2 pr-3 text-left font-medium">Last heard</th>
            </tr>
          </thead>
          <tbody>
            {matches.map(({ key, contact: c, heardAt }) => {
              const name = displayName(key, c.name, notes)
              return (
                <tr key={key} className="border-b last:border-b-0">
                  <td className="py-1.5 pl-3">
                    <Checkbox aria-label={`Remove ${name}`} checked={!skipped.has(key)} disabled={disabled} onCheckedChange={() => toggle(key)} />
                  </td>
                  <td className="py-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <NodeIcon type={c.type} className="shrink-0 text-muted-foreground" />
                      <span className="truncate">{name}</span>
                    </div>
                  </td>
                  <td className="hidden px-3 py-1.5 whitespace-nowrap text-muted-foreground sm:table-cell">{AdvTypeName[c.type]}</td>
                  <td className="hidden px-3 py-1.5 whitespace-nowrap text-muted-foreground sm:table-cell">{hopLabel(c.outPathLen)}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap text-muted-foreground">{heardAt ? relativeTime(heardAt) : 'Never'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        For contacts this app hasn't heard, last heard comes from the time in their last advert, so one with a wrong clock
        can look older than it is.
      </p>
    </div>
  )
}
