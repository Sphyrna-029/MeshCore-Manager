import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Activity, Ban, CheckCircle2, ChevronLeft, Copy, Footprints, Loader2, MapPin, MessageSquare, MoreHorizontal, RouteIcon, Share2, Star, Trash2, TriangleAlert, X, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/NodeIcon'
import { QrCode } from '@/components/QrCode'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { EmojiInput, EmojiTextarea } from '@/components/EmojiField'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { AdvType, AdvTypeName, ContactFlag } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import { formatPath, hopLabel, parsePathString, pathHashSize, splitPath } from '@/lib/meshcore/path'
import { formatLppValue, lppLabels, type LppValue } from '@/lib/meshcore/lpp'
import type { Contact, TraceResult } from '@/lib/meshcore/types'
import { contactConv, errorText, refreshContact, refreshContacts, requireClient } from '@/lib/session'
import { contactUri } from '@/lib/uri'
import { formatCoord, hasLocation, relativeTime } from '@/lib/format'
import { useMesh } from '@/store/mesh'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { buildTraceRoute } from '@/lib/trace'
import { contactRoute, hasStoredRoute, showRoute, traceRoute } from '@/store/route'
import { NICKNAME_MAX, NOTE_MAX, displayName, saveNote, useDisplayName, useNotes } from '@/store/notes'
import { useClashes } from '@/store/clashes'
import type { Clash } from '@/lib/prefixes'
import { NodeTabs } from '../remote/NodeTabs'
import { startTracking, stopTracking, useIsTracked, useTracking } from '@/store/tracking'
import { blockId } from '@/lib/blocks'
import { blockContact, unblock, useBlockedKey } from '@/store/blocks'
import { requestTelemetry } from '@/lib/telemetry'
import { cn } from '@/lib/utils'
import { notePathHash, usePathHash } from '@/store/pathHash'
import { TelemetryHistory } from './TelemetryHistory'
import { RepeaterChips, RouteNames } from './RepeaterChips'

/** A trace has to come back to us: out along the contact's path, turn around (a repeater at itself), and back. */
function roundTrip(contact: Contact) {
  const hops = splitPath(contact.outPathLen, contact.outPath)
  const size = hops[0]?.length ?? (useMesh.getState().deviceInfo?.pathHashMode ?? 0) + 1
  const isRepeater = contact.type === AdvType.Repeater
  const turn = isRepeater ? [contact.publicKey.slice(0, size)] : []
  const back = isRepeater ? [...hops].reverse() : hops.slice(0, -1).reverse()
  // the repeater's own SNR reading sits after the hops on the way out
  return { ...buildTraceRoute([...hops, ...turn, ...back]), turnIndex: hops.length }
}

interface Ping {
  at: number
  /** round trip time */
  ms?: number
  /** SNR the repeater heard our ping at, and the reply's SNR here */
  there?: number
  back?: number
  hops: number
  error?: string
}

/** Repeaters, room servers and sensors: nodes you log in to and manage. Their details open as a page, not a side panel. */
export const isManagedType = (type: number) => type === AdvType.Repeater || type === AdvType.Room || type === AdvType.Sensor

export function ContactDetail({
  keyHex,
  onClose,
  panel = false,
  backLabel = 'Back to contacts',
  className,
}: {
  keyHex: string
  onClose: () => void
  /** Always the side panel, even for a repeater, room server or sensor (beside a chat, say). */
  panel?: boolean
  /** The phone layout's back button. */
  backLabel?: string
  /** Added to the side panel's own classes. */
  className?: string
}) {
  const contact = useMesh((s) => s.contacts[keyHex])
  const lastHeard = useMesh((s) => s.lastHeard[keyHex])
  const online = useMesh((s) => s.status === 'connected')
  const [busy, setBusy] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [pathOpen, setPathOpen] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [telemetry, setTelemetry] = useState<LppValue[] | null>(null)
  const [trace, setTrace] = useState<TraceResult | null>(null)
  const [pings, setPings] = useState<Ping[]>([])
  const use24h = useSettings((s) => s.use24h)
  const name = useDisplayName(keyHex, contact?.name ?? '')
  const clashes = useClashes()
  const blocked = useBlockedKey(keyHex)
  if (!contact) return null
  const clash = clashes.byKey.get(keyHex)

  // A managed node gets the whole content area, as a page of tabs; anything else opens beside the list.
  const page = isManagedType(contact.type) && !panel
  const fav = (contact.flags & ContactFlag.Favourite) !== 0

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name)
    try {
      await fn()
    } catch (e) {
      toast.error(`${name} failed`, { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  /** A trace to the repeater and back: needs no login, gives the round trip time and the SNR both ways. */
  async function ping() {
    setBusy('Ping')
    const at = Date.now()
    const { path, hashSize, turnIndex } = roundTrip(contact)
    try {
      const t0 = performance.now()
      const r = await requireClient().tracePath(path, hashSize)
      const ms = performance.now() - t0
      setPings((p) => [{ at, ms, there: r.snrs[turnIndex], back: r.finalSnr, hops: turnIndex }, ...p].slice(0, 5))
      useMesh.getState().set({ lastHeard: { ...useMesh.getState().lastHeard, [keyHex]: Date.now() } })
      // On the page the list is on Overview, which may not be the tab open.
      if (page) {
        const snr = (v: number | undefined) => (v === undefined ? '–' : `${v.toFixed(1)} dB`)
        toast.success(`Ping: ${(ms / 1000).toFixed(2)} s round trip`, {
          description: `SNR there ${snr(r.snrs[turnIndex])}, back ${snr(r.finalSnr)}.`,
          richColors: true,
        })
      }
    } catch (e) {
      setPings((p) => [{ at, hops: turnIndex, error: errorText(e) }, ...p].slice(0, 5))
      if (page) toast.error('Ping failed', { description: errorText(e), richColors: true })
    } finally {
      setBusy(null)
    }
  }

  const setFlags = (flags: number) =>
    run('Update', async () => {
      await requireClient().addOrUpdateContact({ ...contact, flags })
      await refreshContact(contact.publicKey)
    })

  const label = (text: string) => (page ? <span className="hidden sm:inline">{text}</span> : text)

  const actions = (
    <>
      {contact.type === AdvType.Repeater && (
        <Button size="sm" disabled={!online || !!busy} onClick={() => void ping()} title="Send a trace to the repeater and back" aria-label="Ping">
          {busy === 'Ping' ? <Loader2 className="size-4 animate-spin" /> : <Activity className="size-4" />} {label('Ping')}
        </Button>
      )}
      {(contact.type === AdvType.Chat || contact.type === AdvType.Room) && (
        <Button size="sm" onClick={() => useUi.getState().openConversation(contactConv(keyHex))} aria-label="Message">
          <MessageSquare className="size-4" /> {label('Message')}
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={!online || !!busy}
        onClick={() => void setFlags(contact.flags ^ ContactFlag.Favourite)}
        aria-label={fav ? 'Favorite' : 'Add to favorites'}
        aria-pressed={page ? fav : undefined}
      >
        <Star className={fav ? 'size-4 fill-warning text-warning' : 'size-4'} /> {label(fav ? 'Favorite' : 'Add to favorites')}
      </Button>
      {hasLocation(contact.lat, contact.lon) && (
        <Button size="sm" variant="outline" onClick={() => useUi.getState().set({ view: 'map', detailKey: keyHex })} aria-label="Map">
          <MapPin className="size-4" /> {label('Map')}
        </Button>
      )}
    </>
  )

  const blockedNote = blocked && (
    <div className="flex items-center gap-3 rounded-md border bg-muted px-3 py-2">
      <Ban className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">Blocked. Its messages are ignored on this computer.</p>
      <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => unblock(blockId(blocked))}>
        Unblock
      </Button>
    </div>
  )

  const pingList = pings.length > 0 && <PingList pings={pings} direct={contact.outPathLen === 0xff} use24h={use24h} />

  const facts = (
    <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
      <Field label="Public key">
        <button
          className="flex items-center gap-1.5 text-left font-mono text-xs break-all hover:underline"
          onClick={() => {
            void navigator.clipboard.writeText(keyHex)
            toast.success('Public key copied')
          }}
        >
          {keyHex}
          <Copy className="size-3 shrink-0" />
        </button>
      </Field>
      {contact.type === AdvType.Repeater && (
        <Field label="Path prefix">
          <span className="font-mono text-xs">{keyHex.slice(0, clashes.size * 2)}</span>
          {clash && <ClashNote clash={clash} keyHex={keyHex} />}
        </Field>
      )}
      <Field label="Route">
        {hopLabel(contact.outPathLen)}
        {splitPath(contact.outPathLen, contact.outPath).length > 0 && (
          <span className="block font-mono text-xs text-muted-foreground">{formatPath(contact.outPathLen, contact.outPath)}</span>
        )}
        <span className="flex gap-3">
          {hasStoredRoute(contact) && (
            <button className="text-xs text-primary hover:underline" onClick={() => showRoute(contactRoute(contact))}>
              Show on map
            </button>
          )}
          {online && (
            <button className="text-xs text-primary hover:underline" onClick={() => setPathOpen(true)}>
              {contact.outPathLen === 0xff ? 'Set route' : 'Change'}
            </button>
          )}
        </span>
      </Field>
      <PathHashField contact={contact} keyHex={keyHex} />
      <Field label="Last heard">{relativeTime(lastHeard ?? 0)}</Field>
      <Field label="Last advert">{contact.lastAdvert ? new Date(contact.lastAdvert * 1000).toLocaleString() : 'Never'}</Field>
      {hasLocation(contact.lat, contact.lon) && <Field label="Location">{formatCoord(contact.lat, contact.lon)}</Field>}
    </dl>
  )

  const routing = (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Routing</h3>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!online || !!busy}
          onClick={() =>
            void run('Path discovery', async () => {
              const r = await requireClient().discoverPath(contact.publicKey)
              await refreshContact(contact.publicKey)
              toast.success('Path found', {
                description: `Out: ${formatPath(r.outPathLen, r.outPath)}. Back: ${formatPath(r.inPathLen, r.inPath)}.`,
              })
            })
          }
        >
          {busy === 'Path discovery' && <Loader2 className="size-4 animate-spin" />}
          Discover path
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!online || !!busy || (contact.type !== AdvType.Repeater && splitPath(contact.outPathLen, contact.outPath).length === 0)}
          onClick={() =>
            void run('Trace', async () => {
              const { path, hashSize } = roundTrip(contact)
              setTrace(await requireClient().tracePath(path, hashSize))
            })
          }
        >
          {busy === 'Trace' && <Loader2 className="size-4 animate-spin" />}
          Trace route
        </Button>
        <Button size="sm" variant="outline" disabled={!online || !!busy} onClick={() => setPathOpen(true)}>
          Set route…
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!online || !!busy || contact.outPathLen === 0xff}
          onClick={() =>
            void run('Reset path', async () => {
              await requireClient().resetPath(contact.publicKey)
              await refreshContact(contact.publicKey)
              toast.success('Path reset: next message will flood')
            })
          }
        >
          Reset path
        </Button>
      </div>
      {trace && <TraceTable trace={trace} title={`Trace to ${name}`} />}
    </section>
  )

  const telemetrySection = (
    <section className={cn('space-y-2', page && 'max-w-md')}>
      <h3 className="text-sm font-medium">{page ? 'Latest reading' : 'Telemetry'}</h3>
      <Button
        size="sm"
        variant="outline"
        disabled={!online || !!busy}
        onClick={() => void run('Telemetry', async () => setTelemetry(await requestTelemetry(contact)))}
      >
        {busy === 'Telemetry' && <Loader2 className="size-4 animate-spin" />}
        Request telemetry
      </Button>
      {telemetry && <LppTable values={telemetry} />}
      {contact.type === AdvType.Chat && (
        <div className="space-y-1.5 pt-1">
          <p className="text-xs text-muted-foreground">
            What this contact may request from you (used when telemetry is set to "per contact" in Settings):
          </p>
          {(
            [
              [ContactFlag.TelemBase, 'Battery and basics'],
              [ContactFlag.TelemLocation, 'Location'],
              [ContactFlag.TelemEnvironment, 'Environment sensors'],
            ] as const
          ).map(([bit, label]) => (
            <label key={bit} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={(contact.flags & bit) !== 0}
                disabled={!online || !!busy}
                onCheckedChange={() => void setFlags(contact.flags ^ bit)}
              />
              {label}
            </label>
          ))}
        </div>
      )}
    </section>
  )

  const dialogs = (
    <>
      <ShareContactDialog contact={shareOpen ? contact : null} onOpenChange={setShareOpen} />
      <SetPathDialog contact={pathOpen ? contact : null} onOpenChange={setPathOpen} />
      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The contact is deleted from the radio. Saved messages stay on this computer. It can be re-added from its next advert.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                void run('Remove', async () => {
                  await requireClient().removeContact(contact.publicKey)
                  onClose()
                  await refreshContacts()
                })
              }
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )

  const title = (
    <>
      <Avatar name={name} seed={keyHex} type={contact.type} />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold">{name}</h2>
        <p className="truncate text-xs text-muted-foreground">
          {AdvTypeName[contact.type]}
          {name !== contact.name && contact.name && `, advertises as ${contact.name}`}
        </p>
      </div>
    </>
  )

  if (page) {
    return (
      // The whole content area, or the whole screen on a phone.
      <section className="fixed inset-0 z-40 flex flex-col bg-background md:static md:z-auto md:min-w-0 md:flex-1">
        <div className="box-content flex h-14 shrink-0 items-center gap-3 border-b pt-[env(safe-area-inset-top)] pr-4 pl-1 md:px-6">
          <Button size="icon" variant="ghost" className="-mr-2 size-10 md:hidden" onClick={onClose} aria-label="Back to contacts">
            <ChevronLeft className="size-5" />
          </Button>
          <Button size="sm" variant="ghost" className="-ml-2 hidden md:inline-flex" onClick={onClose}>
            <ChevronLeft className="size-4" /> Contacts
          </Button>
          {title}
          <div className="flex shrink-0 items-center gap-2">
            {actions}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" className="size-8" aria-label="More actions">
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setShareOpen(true)}>
                  <Share2 /> Share…
                </DropdownMenuItem>
                {blocked ? (
                  <DropdownMenuItem onClick={() => unblock(blockId(blocked))}>
                    <Ban /> Unblock
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem variant="destructive" onClick={() => blockContact(contact)}>
                    <Ban /> Block
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem variant="destructive" disabled={!online} onClick={() => setConfirmRemove(true)}>
                  <Trash2 /> Remove contact
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <NodeTabs
          contact={contact}
          overview={
            // Sections flow down the columns, as many as the width takes.
            <div className="gap-12 lg:columns-2 2xl:columns-3 [&>*]:mb-8 [&>*]:break-inside-avoid">
              {blockedNote}
              {pingList && (
                <section className="space-y-2">
                  <h3 className="text-sm font-medium">Ping</h3>
                  {pingList}
                </section>
              )}
              <section className="space-y-2">
                <h3 className="text-sm font-medium">Details</h3>
                {facts}
              </section>
              <NotesSection keyHex={keyHex} radioName={contact.name} type={contact.type} />
              {routing}
              <TrackingSection contactKey={keyHex} name={name} />
            </div>
          }
          telemetry={
            <div className="space-y-8">
              {telemetrySection}
              <TelemetryHistory contact={contact} keyHex={keyHex} name={name} />
            </div>
          }
        />
        {dialogs}
      </section>
    )
  }

  return (
    // On a phone the details cover the list, with a back button.
    <aside className={cn('fixed inset-0 z-40 flex flex-col bg-background md:static md:z-auto md:w-[400px] md:shrink-0 md:border-l', className)}>
      <div className="box-content flex h-14 shrink-0 items-center gap-3 border-b pt-[env(safe-area-inset-top)] pr-4 pl-1 md:px-4">
        <Button size="icon" variant="ghost" className="-mr-2 size-10 md:hidden" onClick={onClose} aria-label={backLabel}>
          <ChevronLeft className="size-5" />
        </Button>
        {title}
        <Button size="icon" variant="ghost" className="hidden size-8 md:inline-flex" onClick={onClose} aria-label="Close">
          <X className="size-4" />
        </Button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {blockedNote}
        <div className="flex flex-wrap gap-2">{actions}</div>
        {pingList}
        {facts}

        <Separator />
        <NotesSection keyHex={keyHex} radioName={contact.name} type={contact.type} />

        <Separator />
        {routing}

        <Separator />
        {telemetrySection}

        <Separator />
        <TelemetryHistory contact={contact} keyHex={keyHex} name={name} />

        <Separator />
        <TrackingSection contactKey={keyHex} name={name} />

        <Separator />
        <section className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setShareOpen(true)}>
            Share…
          </Button>
          {blocked ? (
            <Button size="sm" variant="outline" onClick={() => unblock(blockId(blocked))}>
              Unblock
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="text-destructive" onClick={() => blockContact(contact)}>
              <Ban className="size-4" /> Block
            </Button>
          )}
          <Button size="sm" variant="outline" className="text-destructive" disabled={!online} onClick={() => setConfirmRemove(true)}>
            Remove contact
          </Button>
        </section>
      </div>
      {dialogs}
    </aside>
  )
}

function PingList({ pings, direct, use24h }: { pings: Ping[]; direct: boolean; use24h: boolean }) {
  const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: !use24h })
  const db = (v: number | undefined) => (v === undefined ? '' : `${v.toFixed(1)} dB`)
  const latest = pings[0]
  return (
    <section aria-label="Ping results" aria-live="polite" className="space-y-2">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="py-1.5 text-left font-medium">Round trip</th>
            <th className="py-1.5 text-right font-medium" title="SNR the repeater heard the ping at">
              At repeater
            </th>
            <th className="py-1.5 text-right font-medium" title="SNR the reply arrived at">
              Reply
            </th>
            <th className="py-1.5 text-right font-medium">Sent</th>
          </tr>
        </thead>
        <tbody>
          {pings.map((p) => (
            <tr key={p.at} className="border-b last:border-0">
              <td className="py-1.5">
                <span className="inline-flex items-center gap-1.5">
                  {p.error ? (
                    <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
                  ) : (
                    <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden />
                  )}
                  {p.error ? 'No reply' : <span className="font-mono text-xs">{(p.ms! / 1000).toFixed(2)} s</span>}
                </span>
              </td>
              {p.error ? (
                <td className="py-1.5 text-right text-xs text-muted-foreground" colSpan={2}>
                  {p.error}
                </td>
              ) : (
                <>
                  <td className="py-1.5 text-right font-mono text-xs">{db(p.there)}</td>
                  <td className="py-1.5 text-right font-mono text-xs">{db(p.back)}</td>
                </>
              )}
              <td className="py-1.5 text-right font-mono text-xs text-muted-foreground">{time(p.at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {latest.error && direct && (
        <p className="text-xs text-muted-foreground">No path is known, so the ping went direct. Discover a path if the repeater is out of range.</p>
      )}
      {!latest.error && latest.hops > 0 && (
        <p className="text-xs text-muted-foreground">
          Through {latest.hops} {latest.hops === 1 ? 'repeater' : 'repeaters'} each way. The reply SNR is from the nearest one.
        </p>
      )}
    </section>
  )
}

/** A repeater whose path prefix another repeater shares: names them, and says whether a larger hash size would help. */
function ClashNote({ clash, keyHex }: { clash: Clash; keyHex: string }) {
  const notes = useNotes((s) => s.notes)
  const multiByte = (useMesh((s) => s.deviceInfo?.firmwareVer) ?? 0) >= 10
  const others = clash.nodes.filter((n) => n.key !== keyHex)
  return (
    <div className="mt-1 flex gap-1.5 text-xs">
      <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
      <div className="space-y-1">
        <p>
          <span className="sr-only">Warning: </span>
          Shared with{' '}
          {others.map((n, i) => (
            <span key={n.key}>
              {i > 0 && (i === others.length - 1 ? ' and ' : ', ')}
              {n.known ? (
                <button className="text-primary hover:underline" onClick={() => useUi.getState().set({ detailKey: n.key })}>
                  {displayName(n.key, n.name, notes)}
                </button>
              ) : (
                <span>
                  {n.name || n.key.slice(0, 8)} <span className="text-muted-foreground">(heard, not a contact)</span>
                </span>
              )}
            </span>
          ))}
          . Routes and traces through <span className="font-mono">{clash.prefix}</span> can't tell them apart.
        </p>
        {multiByte && clash.resolvedAt && (
          <p className="text-muted-foreground">
            {clash.resolvedAt}-byte path hashes would tell them apart (Settings, Radio), if the repeaters on your mesh support
            them.
          </p>
        )}
      </div>
    </div>
  )
}

/** Your own nickname and notes for the contact. Saved when a field loses focus, and when the panel closes. */
function NotesSection({ keyHex, radioName, type }: { keyHex: string; radioName: string; type: number }) {
  const saved = useNotes((s) => s.notes[keyHex])
  const [nickname, setNickname] = useState(saved?.nickname ?? '')
  const [note, setNote] = useState(saved?.note ?? '')
  const [flash, setFlash] = useState(false)
  const draft = useRef({ nickname, note })
  draft.current = { nickname, note }

  const save = async (quiet = false) => {
    const before = useNotes.getState().notes[keyHex]
    try {
      await saveNote(keyHex, draft.current)
    } catch (e) {
      toast.error('Could not save the note', { description: errorText(e) })
      return
    }
    if (!quiet && useNotes.getState().notes[keyHex] !== before) {
      setFlash(true)
      setTimeout(() => setFlash(false), 1500)
    }
  }
  // Closing the panel or picking another contact can unmount it before the field blurs.
  useEffect(() => () => void save(true), []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-medium">Nickname and notes</h3>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {flash ? 'Saved' : ''}
        </span>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">Kept on this computer only. Not sent to the radio or the mesh.</p>
      <div className="space-y-1.5">
        <Label htmlFor="contact-nickname">Nickname</Label>
        <EmojiInput
          id="contact-nickname"
          value={nickname}
          maxLength={NICKNAME_MAX}
          placeholder={radioName || keyHex.slice(0, 8)}
          onChange={(e) => setNickname(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {nickname.trim() && radioName && (
          <p className="text-xs text-muted-foreground">
            Shown in place of {radioName} across the app.{type === AdvType.Chat && ` Mentions still use ${radioName}, the name others see.`}
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="contact-note">Notes</Label>
        <EmojiTextarea
          id="contact-note"
          value={note}
          maxLength={NOTE_MAX}
          rows={3}
          placeholder="Where it is, who runs it, anything worth remembering"
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => void save()}
        />
      </div>
    </section>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  )
}

const byteCount = (n: number) => `${n} ${n === 1 ? 'byte' : 'bytes'}`

/**
 * The path hash size the node floods with, from the last flooded advert or message heard from it. On opening, the
 * radio is asked for the path of the last advert it heard from the node, which covers adverts heard while the app was
 * closed.
 */
function PathHashField({ contact, keyHex }: { contact: Contact; keyHex: string }) {
  const seen = usePathHash((s) => s.nodes[keyHex])
  const online = useMesh((s) => s.status === 'connected')
  const mine = useMesh((s) => s.deviceInfo?.pathHashMode)

  useEffect(() => {
    if (!online) return
    requireClient()
      .getAdvertPath(contact.publicKey)
      .then(({ pathLen, recvTimestamp }) => {
        // An empty path is a zero-hop advert, or a 1-byte one heard first hand: it doesn't say which.
        if (pathLen === 0) return
        const at = recvTimestamp * 1000
        const plausible = at > Date.now() - 365 * 86_400_000 && at < Date.now() + 5 * 60_000
        notePathHash(keyHex, pathHashSize(pathLen), 'advert', plausible ? at : 0)
      })
      .catch(() => {})
  }, [online, keyHex]) // eslint-disable-line react-hooks/exhaustive-deps

  const ours = mine !== undefined && seen && mine + 1 !== seen.size ? ` Your radio uses ${byteCount(mine + 1)}.` : ''
  return (
    <Field label="Path hash size">
      {seen ? (
        <>
          {byteCount(seen.size)}
          <span className="block text-xs text-muted-foreground">
            From {seen.from === 'advert' ? 'its last flooded advert' : 'a message it flooded'}
            {seen.at ? `, ${relativeTime(seen.at)}` : ''}.{ours}
          </span>
        </>
      ) : (
        <>
          <span className="text-muted-foreground">Not known yet</span>
          <span className="block text-xs text-muted-foreground">Shown once it floods an advert or a message that reaches you.</span>
        </>
      )}
    </Field>
  )
}

export function LppTable({ values }: { values: LppValue[] }) {
  if (values.length === 0) return <p className="text-sm text-muted-foreground">No telemetry values returned.</p>
  const labels = lppLabels(values)
  return (
    <table className="w-full text-sm">
      <tbody>
        {values.map((v, i) => (
          <tr key={i} className="border-b last:border-b-0">
            <td className="py-1.5 text-muted-foreground">{labels[i]}</td>
            <td className="py-1.5 text-right font-mono text-xs">{formatLppValue(v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function TraceTable({ trace, title }: { trace: TraceResult; title?: string }) {
  const contacts = useMesh((s) => s.contacts)
  const notes = useNotes((s) => s.notes)
  // A shared prefix can't say which repeater answered, so name them all.
  const nameFor = (h: Uint8Array) => {
    const prefix = toHex(h)
    const names = Object.entries(contacts)
      .filter(([key, c]) => c.type === AdvType.Repeater && key.startsWith(prefix))
      .map(([key, c]) => displayName(key, c.name, notes))
    return names.length > 2 ? `one of ${names.length} repeaters` : names.join(' or ')
  }
  return (
    <div className="space-y-2">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="py-1.5 text-left font-medium">Hop</th>
            <th className="py-1.5 text-left font-medium">Node</th>
            <th className="py-1.5 text-right font-medium">SNR heard</th>
          </tr>
        </thead>
        <tbody>
          {trace.pathHashes.map((h, i) => (
            <tr key={i} className="border-b">
              <td className="py-1.5">{i + 1}</td>
              <td className="py-1.5">
                <span className="font-mono text-xs">{toHex(h)}</span> {nameFor(h) && <span className="text-muted-foreground">{nameFor(h)}</span>}
              </td>
              <td className="py-1.5 text-right font-mono text-xs">{trace.snrs[i]?.toFixed(2)} dB</td>
            </tr>
          ))}
          <tr>
            <td className="py-1.5" colSpan={2}>
              Back to you
            </td>
            <td className="py-1.5 text-right font-mono text-xs">{trace.finalSnr.toFixed(2)} dB</td>
          </tr>
        </tbody>
      </table>
      <Button size="sm" variant="outline" onClick={() => showRoute(traceRoute(trace, title))}>
        <RouteIcon className="size-4" />
        Show on map
      </Button>
    </div>
  )
}

function ShareContactDialog({ contact, onOpenChange }: { contact: Contact | null; onOpenChange: (o: boolean) => void }) {
  const online = useMesh((s) => s.status === 'connected')
  const uri = contact ? contactUri(contact.name, contact.publicKey, contact.type) : ''
  return (
    <Dialog open={!!contact} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Share {contact && displayName(toHex(contact.publicKey), contact.name)}</DialogTitle>
          <DialogDescription>Scan with the MeshCore app, copy the link, or broadcast the contact to radios nearby.</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center">{uri && <QrCode value={uri} />}</div>
        <div className="grid gap-2">
          <Button
            variant="outline"
            onClick={() => {
              void navigator.clipboard.writeText(uri)
              toast.success('Contact link copied')
            }}
          >
            <Copy className="size-4" /> Copy link
          </Button>
          <Button
            variant="outline"
            disabled={!online}
            onClick={async () => {
              try {
                const advert = await requireClient().exportContact(contact!.publicKey)
                await navigator.clipboard.writeText(toHex(advert))
                toast.success('Signed advert copied as hex', { description: 'Paste it into "Add contact" on another radio.' })
              } catch (e) {
                toast.error('Export failed', { description: errorText(e) })
              }
            }}
          >
            Copy signed advert
          </Button>
          <Button
            variant="outline"
            disabled={!online}
            onClick={async () => {
              try {
                await requireClient().shareContact(contact!.publicKey)
                toast.success('Contact broadcast to nearby radios (zero hop)')
              } catch (e) {
                toast.error('Share failed', { description: errorText(e) })
              }
            }}
          >
            Broadcast to nearby radios
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** The route a contact has now, as typed in the route box: hop hashes, comma separated. Empty when direct or flooding. */
function routeText(contact: Contact): string {
  return splitPath(contact.outPathLen, contact.outPath)
    .map((h) => toHex(h))
    .join(',')
}

/** Type the repeaters that messages to a contact go through, by hash, or pick them from your repeaters by name. */
function SetPathDialog({ contact, onOpenChange }: { contact: Contact | null; onOpenChange: (o: boolean) => void }) {
  const hashMode = useMesh((s) => s.deviceInfo?.pathHashMode ?? 0)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  // Each time it opens, start from the route the contact has now.
  if (!!contact !== shown) {
    setShown(!!contact)
    if (contact) {
      setValue(routeText(contact))
      setError(null)
    }
  }
  const name = contact ? displayName(toHex(contact.publicKey), contact.name) : ''
  let hops: string[] | null = null
  try {
    const parsed = parsePathString(value)
    hops = splitPath(parsed.pathLen, parsed.path).map((h) => toHex(h))
  } catch {
    // shown when saving
  }
  // Repeaters are added at the size of the hashes already typed, or the radio's own.
  const first = value.split(/[\s,>→-]+/).find(Boolean)
  const size = first && [2, 4, 6].includes(first.length) ? first.length / 2 : hashMode + 1

  return (
    <Dialog open={!!contact} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="min-w-0 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!contact) return
            try {
              const { pathLen, path } = parsePathString(value)
              const outPath = new Uint8Array(64)
              outPath.set(path)
              await requireClient().addOrUpdateContact({ ...contact, outPathLen: pathLen, outPath })
              await refreshContact(contact.publicKey)
              onOpenChange(false)
              toast.success('Route saved', { description: `Messages to ${name} now go ${pathLen === 0 ? 'direct' : formatPath(pathLen, path)}.` })
            } catch (err) {
              setError(errorText(err))
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Route to {name}</DialogTitle>
            <DialogDescription>
              The repeaters messages to {name} go through, in order, by hash: <span className="font-mono">a1,b2,c3</span>. Leave it empty to
              send direct, with no repeaters.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="path">Route</Label>
            <Input
              id="path"
              value={value}
              onChange={(e) => {
                setValue(e.target.value)
                setError(null)
              }}
              placeholder="Direct"
              className="font-mono"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
            />
            {error ? (
              <p className="text-xs text-destructive">{error}</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {hops === null ? 'Hashes are 1, 2 or 3 bytes of hex, all the same size.' : hops.length === 0 ? 'Direct: no repeaters.' : <RouteNames hops={hops} />}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">Add a repeater:</p>
            <RepeaterChips
              size={size}
              className="max-h-36 overflow-y-auto"
              onPick={(h) => {
                setValue((v) => {
                  const t = v.trim().replace(/[\s,]+$/, '')
                  return t ? `${t},${h}` : h
                })
                setError(null)
              }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Save route</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Follow this node's position on the map in the background. */
function TrackingSection({ contactKey, name }: { contactKey: string; name: string }) {
  const tracked = useIsTracked(contactKey)
  const problem = useTracking((s) => s.status[contactKey]?.problem)
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Tracking</h3>
      <p className="text-xs text-muted-foreground">
        {tracked
          ? 'Its position is drawn as a trail on the map, in the background, until you stop.'
          : 'Draw its position as a trail on the map. It carries on in the background while you use the rest of the app.'}
      </p>
      {tracked && problem && <p className="text-xs text-warning">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => (tracked ? void stopTracking([contactKey], name) : startTracking(contactKey))}>
          <Footprints className="size-4" />
          {tracked ? 'Stop tracking' : 'Track on map'}
        </Button>
        {tracked && (
          <Button size="sm" variant="outline" onClick={() => useUi.getState().set({ view: 'map', detailKey: contactKey })}>
            <MapPin className="size-4" />
            Show on map
          </Button>
        )}
      </div>
    </section>
  )
}
