import { useEffect, useRef, useState } from 'react'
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
import type { LppValue } from '@/lib/meshcore/lpp'
import type { Contact, Neighbour, RepeaterStatus } from '@/lib/meshcore/types'
import { cliConv, errorText, requireClient, sendMessage } from '@/lib/session'
import { logoutFrom, roleName } from '@/lib/remote'
import { requestTelemetry } from '@/lib/telemetry'
import { batteryPercent, formatDuration, relativeTime } from '@/lib/format'
import { useMesh } from '@/store/mesh'
import { contactName, useNotes } from '@/store/notes'
import { cn } from '@/lib/utils'
import { LoginForm } from './LoginForm'
import { LppTable } from '../contacts/ContactDetail'

/** The tab last opened, so the next node opens on it too (on Console, say, when that's what you've been using). */
let lastTab = 'status'

/**
 * Remote management for repeaters, room servers and sensors (after login). With `fill` it takes the height of its
 * container beside the node's details (tablet width and up): the console grows to fit, and the other tabs scroll inside it.
 */
export function RemotePanel({ contact, fill = false }: { contact: Contact; fill?: boolean }) {
  const keyHex = toHex(contact.publicKey)
  const login = useMesh((s) => s.logins[keyHex])
  const online = useMesh((s) => s.status === 'connected')

  if (!online) return <p className="text-sm text-muted-foreground">Connect a radio to manage this node.</p>
  if (!login) {
    return (
      <section className={cn('space-y-2', fill && 'max-w-sm')}>
        <h3 className="text-sm font-medium">Remote management</h3>
        <LoginForm
          contact={contact}
          hint={contact.type === AdvType.Room ? 'Room password. Leave blank for guest access.' : 'Admin or guest password set on the node.'}
        />
      </section>
    )
  }

  const tab = !login.isAdmin && (lastTab === 'console' || lastTab === 'acl') ? 'status' : lastTab
  const pane = cn('pt-2', fill && 'md:min-h-0 md:overflow-y-auto')
  return (
    <section className={cn('space-y-3', fill && 'md:flex md:min-h-0 md:flex-1 md:flex-col')}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Remote management</h3>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {roleName(login)} · {relativeTime(login.at)}
          <Button size="sm" variant="ghost" className="h-7" onClick={() => void logoutFrom(contact)}>
            Log out
          </Button>
        </div>
      </div>
      <Tabs defaultValue={tab} onValueChange={(v) => (lastTab = v)} className={cn(fill && 'md:min-h-0 md:flex-1')}>
        <TabsList className="gap-4">
          <TabsTrigger value="status">Status</TabsTrigger>
          <TabsTrigger value="neighbours">Neighbours</TabsTrigger>
          <TabsTrigger value="telemetry">Telemetry</TabsTrigger>
          {login.isAdmin && <TabsTrigger value="console">Console</TabsTrigger>}
          {login.isAdmin && <TabsTrigger value="acl">Access</TabsTrigger>}
        </TabsList>
        <TabsContent value="status" className={pane}>
          <StatusTab contact={contact} />
        </TabsContent>
        <TabsContent value="neighbours" className={pane}>
          <NeighboursTab contact={contact} />
        </TabsContent>
        <TabsContent value="telemetry" className={pane}>
          <TelemetryTab contact={contact} />
        </TabsContent>
        {login.isAdmin && (
          <TabsContent value="console" className={cn('pt-2', fill && 'md:flex md:min-h-0 md:flex-col')}>
            <ConsoleTab contact={contact} fill={fill} />
          </TabsContent>
        )}
        {login.isAdmin && (
          <TabsContent value="acl" className={pane}>
            <AclTab contact={contact} />
          </TabsContent>
        )}
      </Tabs>
    </section>
  )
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
    <div className="space-y-2">
      <LoadBar busy={busy} error={error} onLoad={() => void load()} label="Refresh status" />
      {data && (
        <table className="w-full text-sm">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-b last:border-b-0">
                <td className="py-1.5 text-muted-foreground">{k}</td>
                <td className="py-1.5 text-right font-mono text-xs">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
    <div className="space-y-2">
      <LoadBar busy={busy} error={error} onLoad={() => void load()} label={data ? 'Refresh' : 'Load neighbours'} />
      {data && (
        <>
          <p className="text-xs text-muted-foreground">
            {data.total} heard directly, strongest first. Needs repeater firmware 1.9 or newer.
          </p>
          <table className="w-full text-sm">
            <tbody>
              {data.neighbours.map((n) => (
                <tr key={toHex(n.pubKeyPrefix)} className="border-b last:border-b-0">
                  <td className="py-1.5">
                    {nameFor(n.pubKeyPrefix) ?? <span className="font-mono text-xs">{toHex(n.pubKeyPrefix)}</span>}
                  </td>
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

function TelemetryTab({ contact }: { contact: Contact }) {
  const { data, busy, error, load } = useRemote<LppValue[]>(() => requestTelemetry(contact))
  return (
    <div className="space-y-2">
      <LoadBar busy={busy} error={error} onLoad={() => void load()} label={data ? 'Refresh' : 'Request telemetry'} />
      {data && <LppTable values={data} />}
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
    <div className="space-y-2">
      <LoadBar busy={busy} error={error} onLoad={() => void load()} label={data ? 'Refresh' : 'Load access list'} />
      {data && (
        <table className="w-full text-sm">
          <tbody>
            {data.map((e) => (
              <tr key={toHex(e.pubKeyPrefix)} className="border-b last:border-b-0">
                <td className="py-1.5">
                  {nameOf(e.pubKeyPrefix) ?? (
                    <span className="font-mono text-xs">{toHex(e.pubKeyPrefix)}</span>
                  )}
                </td>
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

function ConsoleTab({ contact, fill }: { contact: Contact; fill: boolean }) {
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

  // Ready to type when the console sits beside the details. Not when it's further down the page: focusing it would
  // scroll past them, and on a phone open the keyboard.
  useEffect(() => {
    if (fill && matchMedia('(min-width: 768px)').matches) input.current?.focus({ preventScroll: true })
  }, [fill])

  // Scroll the log itself, not the page around it, so new replies never pull the rest of the details out of view.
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
    <div className={cn('space-y-2', fill && 'md:flex md:min-h-0 md:flex-1 md:flex-col')}>
      <div ref={log} className={cn('h-56 overflow-y-auto rounded-md border bg-muted p-2 font-mono text-xs', fill && 'md:h-auto md:min-h-56 md:flex-1')}>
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
          ref={input}
          placeholder="Command"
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
