import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { create } from 'zustand'
import { Loader2, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { relativeTime } from '@/lib/format'
import { toHex } from '@/lib/meshcore/bytes'
import type { Contact } from '@/lib/meshcore/types'
import {
  applyEdit,
  checkReply,
  editCommand,
  MAX_REGIONS,
  nameProblem,
  readRegions,
  regionName,
  regionRows,
  RegionsUnsupported,
  savesAll,
  type RegionEdit,
  type RegionRow,
  type RegionSettings,
} from '@/lib/regions'
import { errorText, runCli } from '@/lib/session'
import { cn } from '@/lib/utils'

interface Read {
  settings: RegionSettings
  at: number
  /** Changed here since the node last saved: it forgets these when it restarts. */
  unsaved: boolean
}

/** What was last read from each repeater, so coming back to the tab doesn't ask again over the mesh. */
const useReads = create<Record<string, Read>>(() => ({}))

/** Reads under way, so opening the tab again while one runs joins it instead of asking twice. */
const reading = new Map<string, Promise<RegionSettings>>()
function readFrom(key: string) {
  let p = reading.get(key)
  if (!p) {
    p = readRegions((c) => runCli(key, c)).finally(() => reading.delete(key))
    reading.set(key, p)
  }
  return p
}

/** A repeater's regions: which flood scopes it forwards, its home region and the scope of its own floods. */
export function RegionsTab({ contact }: { contact: Contact }) {
  const key = toHex(contact.publicKey)
  const read = useReads((s) => s[key])
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ text: string; reply?: string } | null>(null)
  const [parent, setParent] = useState<string | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)

  async function load() {
    setBusy('load')
    setFailure(null)
    try {
      const settings = await readFrom(key)
      useReads.setState({ [key]: { settings, at: Date.now(), unsaved: useReads.getState()[key]?.unsaved ?? false } })
    } catch (e) {
      setFailure(e instanceof RegionsUnsupported ? { text: e.message, reply: e.reply } : { text: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  // Whenever there's nothing to show. A read already under way is joined, not repeated; one that failed waits for Try again.
  useEffect(() => {
    if (!read) void load()
  }, [read, key])

  /** Sends one change; true once the node has taken it. */
  async function edit(e: RegionEdit, what: string) {
    setBusy(what)
    try {
      checkReply(await runCli(key, editCommand(e)), e)
      const now = useReads.getState()[key]
      if (now) useReads.setState({ [key]: { ...now, settings: applyEdit(now.settings, e), unsaved: !savesAll(e) } })
      if (e.kind === 'save') toast.success(`Saved on ${contact.name}`)
      return true
    } catch (err) {
      toast.error(e.kind === 'save' ? 'Not saved' : 'Not changed', { description: errorText(err) })
      return false
    } finally {
      setBusy(null)
    }
  }

  if (!read) {
    if (busy === 'load' || !failure) {
      return (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Reading regions from {contact.name}…
        </p>
      )
    }
    return (
      <section className="max-w-prose space-y-3">
        <p className="text-sm">{failure.text}</p>
        {failure.reply !== undefined && (
          <p className="text-xs text-muted-foreground">
            Regions need repeater firmware 1.10 or newer, and reading them over the mesh needs 1.12 or newer. It replied{' '}
            <span className="font-mono">{failure.reply ? `“${failure.reply}”` : 'with nothing'}</span>.
          </p>
        )}
        <Button size="sm" variant="outline" onClick={() => void load()}>
          Try again
        </Button>
      </section>
    )
  }

  const s = read.settings
  const rows = regionRows(s.regions)
  const locked = busy !== null

  const floodSwitch = (name: string, on: boolean, label: string) => (
    <span className="inline-flex items-center gap-2">
      {busy === `flood:${name}` && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      <Switch checked={on} disabled={locked} aria-label={label} onCheckedChange={(v) => void edit({ kind: 'flood', name, on: v }, `flood:${name}`)} />
    </span>
  )

  return (
    <div className="max-w-2xl space-y-8">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <p className="max-w-prose text-sm text-muted-foreground">
            {contact.name} repeats a flood message scoped to a region only when the region is listed here with Forward on.
            The tree is for tidiness: each region’s own setting applies.
          </p>
          <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            Read {relativeTime(read.at)}
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={locked}>
              {busy === 'load' && <Loader2 className="size-4 animate-spin" />}
              Refresh
            </Button>
          </div>
        </div>
        {read.unsaved && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border px-3 py-2">
            <p className="text-sm">Not saved. {contact.name} uses these changes now, but forgets them when it restarts.</p>
            <Button size="sm" onClick={() => void edit({ kind: 'save' }, 'save')} disabled={locked}>
              {busy === 'save' && <Loader2 className="size-4 animate-spin" />}
              Save
            </Button>
          </div>
        )}
        {failure && <p className="text-xs text-destructive">{failure.text}</p>}
      </div>

      <section className="space-y-4">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-1.5 text-left font-medium">Region</th>
              <th className="py-1.5 text-right font-medium">Forward</th>
              <th className="w-9" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            <tr className="border-b">
              <td className="py-2">
                Unscoped
                <p className="text-xs text-muted-foreground">Floods sent without a region</p>
              </td>
              <td className="py-2 text-right">{floodSwitch('*', s.unscoped, 'Forward unscoped floods')}</td>
              <td />
            </tr>
            {rows.map((r) => (
              <tr key={r.name} className="border-b last:border-b-0">
                <td className="py-2" style={{ paddingLeft: `${r.depth * 1.25}rem` }}>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-all">#{r.name}</span>
                    {r.name === s.home && <Badge variant="outline">Home</Badge>}
                    {r.name === s.defaultScope && <Badge variant="outline">Default scope</Badge>}
                  </span>
                </td>
                <td className="py-2 text-right">{floodSwitch(r.name, r.flood, `Forward floods scoped to #${r.name}`)}</td>
                <td className="py-2 pl-1 text-right">
                  <RowMenu
                    row={r}
                    isDefault={r.name === s.defaultScope}
                    disabled={locked}
                    busy={busy === `remove:${r.name}`}
                    onAddInside={() => {
                      setParent(r.name)
                      nameInput.current?.focus()
                    }}
                    onRemove={() => void edit({ kind: 'remove', name: r.name }, `remove:${r.name}`)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">No regions yet.</p>}
        {s.incomplete && (
          <p className="text-xs text-muted-foreground">
            {contact.name} has more regions than its replies can carry, so some aren’t shown. Connect to it over USB to see them all.
          </p>
        )}
        <AddRegion
          rows={rows}
          full={s.regions.length >= MAX_REGIONS}
          parent={parent}
          setParent={setParent}
          inputRef={nameInput}
          busy={busy === 'add'}
          disabled={locked}
          onAdd={(name) => edit({ kind: 'add', name, parent }, 'add')}
        />
      </section>

      <section className="space-y-5">
        <SettingRow label="Home region" hint="Where this repeater is. The firmware keeps it, but doesn’t use it for forwarding yet.">
          <RegionSelect
            label="Home region"
            value={s.home}
            rows={rows}
            none="None"
            disabled={locked}
            busy={busy === 'home'}
            onChange={(name) => void edit({ kind: 'home', name }, 'home')}
          />
        </SettingRow>
        {s.defaultScope !== undefined && (
          <SettingRow
            label="Default scope"
            hint="Its own flood messages, like its adverts, go out scoped to this region, so only repeaters that forward the region pass them on. Changing it saves straight away."
          >
            <RegionSelect
              label="Default scope"
              value={s.defaultScope}
              rows={rows}
              none="None (unscoped)"
              disabled={locked}
              busy={busy === 'default'}
              onChange={(name) => void edit({ kind: 'default', name }, 'default')}
            />
          </SettingRow>
        )}
      </section>
    </div>
  )
}

function RowMenu({
  row,
  isDefault,
  disabled,
  busy,
  onAddInside,
  onRemove,
}: {
  row: RegionRow
  isDefault: boolean
  disabled: boolean
  busy: boolean
  onAddInside: () => void
  onRemove: () => void
}) {
  const why = row.hasChildren ? 'Remove the regions inside it first' : isDefault ? 'It’s the default scope' : null
  // Closing the menu would put focus back on its button, after the name box has taken it.
  const adding = useRef(false)
  if (busy) return <Loader2 className="ml-auto size-4 animate-spin text-muted-foreground" />
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-7" disabled={disabled} aria-label={`Actions for #${row.name}`}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          if (!adding.current) return
          adding.current = false
          e.preventDefault()
          onAddInside()
        }}
      >
        <DropdownMenuItem onClick={() => (adding.current = true)}>
          <Plus /> Add a region inside
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" disabled={!!why} onClick={onRemove}>
          <Trash2 />
          <span>
            Remove
            {why && <span className="block text-xs text-muted-foreground">{why}</span>}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AddRegion({
  rows,
  full,
  parent,
  setParent,
  inputRef,
  busy,
  disabled,
  onAdd,
}: {
  rows: RegionRow[]
  full: boolean
  parent: string | null
  setParent: (p: string | null) => void
  inputRef: RefObject<HTMLInputElement | null>
  busy: boolean
  disabled: boolean
  onAdd: (name: string) => Promise<boolean>
}) {
  const [input, setInput] = useState('')
  const problem = nameProblem(input, rows)
  const name = regionName(input)
  // A parent that has since been removed.
  const inside = parent !== null && rows.some((r) => r.name === parent) ? parent : null
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!name || problem || full) return
        if (await onAdd(name)) setInput('')
      }}
    >
      <Label htmlFor="new-region">Add a region</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="new-region"
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value.replace(/\s/g, ''))}
          placeholder="Name"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!problem}
          className="w-48"
          disabled={full}
        />
        <Select value={inside ?? '*'} onValueChange={(v) => setParent(v === '*' ? null : v)} disabled={full}>
          <SelectTrigger className="w-52" aria-label="Where to add it">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            <SelectItem value="*">At the top level</SelectItem>
            {rows.map((r) => (
              <SelectItem key={r.name} value={r.name}>
                Inside #{r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" size="sm" variant="outline" disabled={disabled || full || !name || !!problem}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          Add
        </Button>
      </div>
      <p className={cn('text-xs', problem ? 'text-destructive' : 'text-muted-foreground')}>
        {full
          ? `The list is full: a repeater holds ${MAX_REGIONS} regions.`
          : (problem ?? 'Use the name the rest of your mesh uses, capitals and all. A new region is forwarded.')}
      </p>
    </form>
  )
}

/** One of the regions, or none. */
function RegionSelect({
  label,
  value,
  rows,
  none,
  disabled,
  busy,
  onChange,
}: {
  label: string
  value: string | null
  rows: RegionRow[]
  none: string
  disabled: boolean
  busy: boolean
  onChange: (name: string | null) => void
}) {
  return (
    <span className="inline-flex items-center gap-2">
      {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      <Select value={value ?? '*'} onValueChange={(v) => onChange(v === '*' ? null : v)} disabled={disabled}>
        <SelectTrigger className="w-52" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          <SelectItem value="*">{none}</SelectItem>
          {/* One the list couldn't show, so the current value still has a name. */}
          {value !== null && !rows.some((r) => r.name === value) && <SelectItem value={value}>#{value}</SelectItem>}
          {rows.map((r) => (
            <SelectItem key={r.name} value={r.name}>
              #{r.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </span>
  )
}

/** A label with its control: side by side on a wide page, the control underneath on a phone. */
function SettingRow({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 sm:pt-1.5">
        <p className="text-sm font-medium">{label}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}
