import { useEffect, useRef, useState, type ReactNode } from 'react'
import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { Loader2, SendHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { db } from '@/lib/db'
import { toHex, bytesEqual } from '@/lib/meshcore/bytes'
import { AdvType } from '@/lib/meshcore/constants'
import type { Contact, Neighbour, RepeaterStatus } from '@/lib/meshcore/types'
import { cliConv, errorText, requireClient, sendMessage } from '@/lib/session'
import { logoutFrom, roleName } from '@/lib/remote'
import { batteryPercent, formatDuration, relativeTime } from '@/lib/format'
import { useMesh } from '@/store/mesh'
import { contactName, useNotes } from '@/store/notes'
import { cn } from '@/lib/utils'
import { LoginForm } from './LoginForm'
import { RegionsTab } from './RegionsTab'

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'status', label: 'Status' },
  { value: 'neighbours', label: 'Neighbours' },
  { value: 'telemetry', label: 'Telemetry' },
  { value: 'regions', label: 'Regions' },
  { value: 'console', label: 'Console' },
  { value: 'access', label: 'Access' },
] as const
type Tab = (typeof TABS)[number]['value']

/** The tab last opened, so the next node opens on it too (on Console, say, when that's what you've been using). */
let lastTab: Tab = 'overview'

/**
 * A repeater, room server or sensor as a page: a row of tabs across the content area, each using all of it. Overview
 * and Telemetry come from the contact's details; the rest are remote management, behind a login.
 */
export function NodeTabs({ contact, overview, telemetry }: { contact: Contact; overview: ReactNode; telemetry: ReactNode }) {
  const login = useMesh((s) => s.logins[toHex(contact.publicKey)])
  const [tab, setTab] = useState<Tab>(lastTab)
  // Only repeaters forward floods by region.
  const tabs = TABS.filter((t) => t.value !== 'regions' || contact.type === AdvType.Repeater)
  const shown = tabs.some((t) => t.value === tab) ? tab : 'overview'
  const pane = 'min-h-0 flex-1 overflow-y-auto px-4 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:px-6'

  return (
    <Tabs
      value={shown}
      onValueChange={(v) => {
        lastTab = v as Tab
        setTab(v as Tab)
      }}
      className="min-h-0 flex-1 gap-0"
    >
      <div className="tab-rule flex items-end gap-4 px-4 pt-3 md:px-6">
        <TabsList className="min-w-0 flex-1 overflow-x-auto pointer-coarse:[scrollbar-width:none]">
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {login && (
          // No taller than the tabs, so logging in doesn't shift them.
          <div className="hidden shrink-0 items-center gap-1 pb-1.5 text-xs text-muted-foreground sm:flex">
            Logged in as {roleName(login).toLowerCase()}, {relativeTime(login.at)}
            <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => void logoutFrom(contact)}>
              Log out
            </Button>
          </div>
        )}
      </div>
      <TabsContent value="overview" className={pane}>
        {overview}
      </TabsContent>
      <TabsContent value="status" className={pane}>
        <Gate contact={contact} what="see its status">
          <StatusTab contact={contact} />
        </Gate>
      </TabsContent>
      <TabsContent value="neighbours" className={pane}>
        <Gate contact={contact} what="see which nodes it hears directly">
          <NeighboursTab contact={contact} />
        </Gate>
      </TabsContent>
      <TabsContent value="telemetry" className={pane}>
        {telemetry}
      </TabsContent>
      <TabsContent value="regions" className={pane}>
        <Gate contact={contact} admin what="manage its regions">
          <RegionsTab contact={contact} />
        </Gate>
      </TabsContent>
      <TabsContent value="console" className={cn(pane, 'flex flex-col')}>
        <Gate contact={contact} admin what="use its console">
          <ConsoleTab contact={contact} />
        </Gate>
      </TabsContent>
      <TabsContent value="access" className={pane}>
        <Gate contact={contact} admin what="see who has access">
          <AclTab contact={contact} />
        </Gate>
      </TabsContent>
    </Tabs>
  )
}

/** Shows a management tab once you're logged in (as admin, for `admin`), and a login form until then. */
function Gate({ contact, admin = false, what, children }: { contact: Contact; admin?: boolean; what: string; children: ReactNode }) {
  const login = useMesh((s) => s.logins[toHex(contact.publicKey)])
  const online = useMesh((s) => s.status === 'connected')
  if (!online) return <p className="text-sm text-muted-foreground">Connect a radio to manage this node.</p>
  if (!login) {
    return (
      <section className="max-w-sm space-y-3">
        <p className="text-sm">Log in{admin ? ' with the admin password' : ''} to {what}.</p>
        <LoginForm
          contact={contact}
          hint={contact.type === AdvType.Room ? 'Room password. Leave blank for guest access.' : 'Admin or guest password set on the node.'}
        />
      </section>
    )
  }
  if (admin && !login.isAdmin) {
    return (
      <section className="max-w-sm space-y-3">
        <p className="text-sm">
          You're logged in as {roleName(login).toLowerCase()}. Log in with the admin password to {what}.
        </p>
        <Button size="sm" variant="outline" onClick={() => void logoutFrom(contact)}>
          Log out
        </Button>
      </section>
    )
  }
  return <>{children}</>
}

function useRemote<T>(fn: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = async () => {
    setBusy(true)
    setError(null)
    try {
      setData(await fn())
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return { data, busy, error, load }
}

function LoadBar({ busy, error, onLoad, label }: { busy: boolean; error: string | null; onLoad: () => void; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="outline" onClick={onLoad} disabled={busy}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        {label}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  )
}

function StatusTab({ contact }: { contact: Contact }) {
  const { data, busy, error, load } = useRemote<RepeaterStatus>(() => requireClient().getStatus(contact.publicKey))
  useEffect(() => void load(), [])
  const rows: Array<[string, string]> = data
    ? [
        ['Battery', `${(data.battMilliVolts / 1000).toFixed(2)} V (${batteryPercent(data.battMilliVolts)}%)`],
        ['Uptime', formatDuration(data.upTimeSecs)],
        ['Noise floor', `${data.noiseFloor} dBm`],
        ['Last RSSI / SNR', `${data.lastRssi} dBm / ${data.lastSnr.toFixed(1)} dB`],
        ['Airtime TX / RX', `${formatDuration(data.airTimeSecs)} / ${data.rxAirTimeSecs !== undefined ? formatDuration(data.rxAirTimeSecs) : '–'}`],
        ['Packets RX / TX', `${data.packetsRecv} / ${data.packetsSent}`],
        ['Flood RX / TX', `${data.recvFlood} / ${data.sentFlood}`],
        ['Direct RX / TX', `${data.recvDirect} / ${data.sentDirect}`],
        ['Duplicates flood / direct', `${data.floodDups} / ${data.directDups}`],
        ['TX queue', String(data.txQueueLen)],
        ['Receive errors', data.recvErrors !== undefined ? String(data.recvErrors) : '–'],
        ['Error events', String(data.errEvents)],
      ]
    : []
  return (
    <div className="space-y-3">
      <LoadBar busy={busy} error={error} onLoad={() => void load()} label="Refresh status" />
      {data && (
        // Down the columns, so related pairs (RX / TX, flood / direct) stay together as the page gets wider.
        <dl className="gap-x-12 text-sm md:columns-2 xl:columns-3">
          {rows.map(([k, v]) => (
            <div key={k} className="flex break-inside-avoid items-baseline justify-between gap-4 border-b py-1.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-mono text-xs">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

function NeighboursTab({ contact }: { contact: Contact }) {
  const contacts = useMesh((s) => s.contacts)
  const { data, busy, error, load } = useRemote<{ total: number; neighbours: Neighbour[] }>(() =>
    requireClient().getNeighbours(contact.publicKey, { count: 30, orderBy: 2 }),
  )
  const notes = useNotes((s) => s.notes)
  const nameFor = (prefix: Uint8Array) => {
    const c = Object.values(contacts).find((x) => bytesEqual(x.publicKey, prefix, prefix.length))
    return c && contactName(c, notes)
  }
  return (
    <div className="space-y-3">
      <LoadBar busy={busy} error={error} onLoad={() => void load()} label={data ? 'Refresh' : 'Load neighbours'} />
      {data && (
        <>
          <p className="text-xs text-muted-foreground">
            {data.total} heard directly, strongest first. Needs repeater firmware 1.9 or newer.
          </p>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-1.5 text-left font-medium">Node</th>
                <th className="py-1.5 text-left font-medium">Key prefix</th>
                <th className="py-1.5 text-right font-medium">Last heard</th>
                <th className="py-1.5 pl-3 text-right font-medium">SNR</th>
              </tr>
            </thead>
            <tbody>
              {data.neighbours.map((n) => (
                <tr key={toHex(n.pubKeyPrefix)} className="border-b last:border-b-0">
                  <td className="py-1.5">{nameFor(n.pubKeyPrefix) ?? <span className="text-muted-foreground">Unknown</span>}</td>
                  <td className="py-1.5 font-mono text-xs text-muted-foreground">{toHex(n.pubKeyPrefix)}</td>
                  <td className="py-1.5 text-right text-xs text-muted-foreground">{relativeTime(Date.now() - n.heardSecondsAgo * 1000)}</td>
                  <td className="py-1.5 pl-3 text-right font-mono text-xs">{n.snr.toFixed(1)} dB</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}

function AclTab({ contact }: { contact: Contact }) {
  const contacts = useMesh((s) => s.contacts)
  const notes = useNotes((s) => s.notes)
  const nameOf = (prefix: Uint8Array) => {
    const c = Object.values(contacts).find((x) => bytesEqual(x.publicKey, prefix, 6))
    return c && contactName(c, notes)
  }
  const { data, busy, error, load } = useRemote(() => requireClient().getAccessList(contact.publicKey))
  const roles = ['Guest', 'Read only', 'Read/write', 'Admin']
  return (
    <div className="space-y-3">
      <LoadBar busy={busy} error={error} onLoad={() => void load()} label={data ? 'Refresh' : 'Load access list'} />
      {data && (
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-1.5 text-left font-medium">Node</th>
              <th className="py-1.5 text-left font-medium">Key prefix</th>
              <th className="py-1.5 text-right font-medium">Role</th>
            </tr>
          </thead>
          <tbody>
            {data.map((e) => (
              <tr key={toHex(e.pubKeyPrefix)} className="border-b last:border-b-0">
                <td className="py-1.5">{nameOf(e.pubKeyPrefix) ?? <span className="text-muted-foreground">Unknown</span>}</td>
                <td className="py-1.5 font-mono text-xs text-muted-foreground">{toHex(e.pubKeyPrefix)}</td>
                <td className="py-1.5 text-right text-muted-foreground">{roles[e.permissions & 3]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-muted-foreground">
        Change access with console commands, e.g. <span className="font-mono">setperm &lt;pubkey&gt; 3</span>.
      </p>
    </div>
  )
}

const QUICK = ['ver', 'clock', 'get radio', 'get name', 'neighbors', 'advert']

/** The node's command line, filling the tab: the log grows, the command box stays at the bottom. */
function ConsoleTab({ contact }: { contact: Contact }) {
  const deviceKey = useMesh((s) => s.deviceKey)!
  const convKey = cliConv(toHex(contact.publicKey))
  const [cmd, setCmd] = useState('')
  const history = useRef<string[]>([])
  const histIdx = useRef(-1)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const lines =
    useLiveQuery(
      () =>
        db.messages
          .where('[deviceKey+convKey+receivedAt]')
          .between([deviceKey, convKey, Dexie.minKey], [deviceKey, convKey, Dexie.maxKey])
          .reverse()
          .limit(200)
          .toArray()
          .then((r) => r.reverse()),
      [deviceKey, convKey],
    ) ?? []

  // Ready to type. Not on a phone, where focusing would open the keyboard before you've asked for it.
  useEffect(() => {
    if (matchMedia('(min-width: 768px)').matches) input.current?.focus({ preventScroll: true })
  }, [])

  // Scroll the log itself, not the page around it.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [lines.length])

  async function run(c: string) {
    const t = c.trim()
    if (!t) return
    history.current = [t, ...history.current.filter((h) => h !== t)].slice(0, 50)
    histIdx.current = -1
    setCmd('')
    try {
      await sendMessage(convKey, t)
    } catch (e) {
      toast.error('Command not sent', { description: errorText(e) })
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div ref={log} className="min-h-56 flex-1 overflow-y-auto rounded-md border bg-muted p-3 font-mono text-xs">
        {lines.length === 0 && <p className="text-muted-foreground">Replies from the node appear here. Try "ver".</p>}
        {lines.map((l) => (
          <div key={l.id} className="break-words whitespace-pre-wrap">
            {l.direction === 'out' ? <span className="text-primary">&gt; {l.text}</span> : <span>{l.text}</span>}
          </div>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void run(cmd)
        }}
      >
        <Input
          ref={input}
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const n = history.current.length
              if (!n) return
              histIdx.current = Math.max(-1, Math.min(n - 1, histIdx.current + (e.key === 'ArrowUp' ? 1 : -1)))
              setCmd(histIdx.current === -1 ? '' : history.current[histIdx.current])
            }
          }}
          placeholder="Command"
          aria-label="Command"
          className="h-8 font-mono text-xs"
        />
        <Button type="submit" size="icon" className="size-8" aria-label="Run">
          <SendHorizontal className="size-4" />
        </Button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <Button key={q} size="sm" variant="outline" className="h-6 px-2 font-mono text-[11px]" onClick={() => void run(q)}>
            {q}
          </Button>
        ))}
      </div>
    </div>
  )
}
