import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Pause, Play, Trash2, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AdvType, PayloadTypeName, RouteTypeName, StatsType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import { parsePathString, pathHashSize, splitPath } from '@/lib/meshcore/path'
import { buildTraceRoute } from '@/lib/trace'
import { decodeLpp, type LppValue } from '@/lib/meshcore/lpp'
import type { CoreStats, PacketStats, RadioStats, TraceResult } from '@/lib/meshcore/types'
import { errorText, requireClient } from '@/lib/session'
import { formatClock, formatDuration } from '@/lib/format'
import { useMesh, type RxLogItem } from '@/store/mesh'
import { useSettings } from '@/store/settings'
import { displayName, useNotes } from '@/store/notes'
import { useClashes } from '@/store/clashes'
import { otherNames } from '@/lib/prefixes'
import { cn } from '@/lib/utils'
import { NoiseChart } from './NoiseChart'
import { TraceTable, LppTable } from '../contacts/ContactDetail'

export function ToolsView() {
  const online = useMesh((s) => s.status === 'connected')
  const fw = useMesh((s) => s.deviceInfo?.firmwareVer ?? 0)
  if (!useMesh.getState().deviceKey && !online) return <EmptyState title="No radio connected">Connect a radio to use the tools.</EmptyState>
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Tools" subtitle="Diagnostics for your radio and the mesh around it" />
      <Tabs defaultValue="rxlog" className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList className="overflow-x-auto px-4 pt-3 pointer-coarse:[scrollbar-width:none] md:px-6 [&>*]:shrink-0 [&>*]:whitespace-nowrap">
            <TabsTrigger value="rxlog">RX log</TabsTrigger>
            <TabsTrigger value="trace">Trace path</TabsTrigger>
            <TabsTrigger value="noise">Noise floor</TabsTrigger>
            <TabsTrigger value="stats">Statistics</TabsTrigger>
          {fw >= 14 && <TabsTrigger value="cli">Radio console</TabsTrigger>}
        </TabsList>
        <TabsContent value="rxlog" className="min-h-0 flex-1">
          <RxLog />
        </TabsContent>
        <TabsContent value="trace" className="overflow-y-auto p-4 md:p-6">
          <TraceTool />
        </TabsContent>
        <TabsContent value="noise" className="overflow-y-auto p-4 md:p-6">
          <NoiseTool />
        </TabsContent>
        <TabsContent value="stats" className="overflow-y-auto p-4 md:p-6">
          <StatsTool />
        </TabsContent>
        {fw >= 14 && (
          <TabsContent value="cli" className="overflow-y-auto p-4 md:p-6">
            <CompanionCli />
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}

// ---------------------------------------------------------------------------

function RxLog() {
  const log = useMesh((s) => s.rxLog)
  const use24h = useSettings((s) => s.use24h)
  const [paused, setPaused] = useState<RxLogItem[] | null>(null)
  const [type, setType] = useState('all')
  const [selected, setSelected] = useState<RxLogItem | null>(null)
  const items = paused ?? log
  const shown = useMemo(
    () => items.filter((i) => type === 'all' || String(i.packet?.payloadType) === type).slice(-500).reverse(),
    [items, type],
  )

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 md:px-6">
          <Select value={type} onValueChange={setType}>
            <SelectTrigger size="sm" className="w-40 sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All packet types</SelectItem>
              {Object.entries(PayloadTypeName).map(([k, v]) => (
                <SelectItem key={k} value={k}>
                  {v}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={() => setPaused(paused ? null : [...log])}>
            {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
            {paused ? 'Resume' : 'Pause'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => useMesh.getState().set({ rxLog: [] })}>
            <Trash2 className="size-4" /> Clear
          </Button>
          <span className="w-full text-xs text-muted-foreground sm:ml-auto sm:w-auto">{log.length} packets heard this session</span>
        </div>
        <div className="flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">Every packet your radio hears shows up here.</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-background text-muted-foreground">
                <tr className="border-b">
                  {/* w-px: each column takes only what it needs, so Details gets the rest. */}
                  <th className="w-px py-2 pl-4 text-left font-medium md:pl-6">Time</th>
                  <th className="w-px px-3 py-2 text-left font-medium">Route</th>
                  <th className="w-px px-3 py-2 text-left font-medium">Type</th>
                  <th className="w-px px-3 py-2 text-right font-medium">Hops</th>
                  <th className="w-px px-3 py-2 text-right font-medium">SNR</th>
                  {/* A phone keeps the first five columns; the rest are in the packet view. */}
                  <th className="hidden w-px px-3 py-2 text-right font-medium md:table-cell">RSSI</th>
                  <th className="hidden w-px px-3 py-2 text-right font-medium md:table-cell">Bytes</th>
                  <th className="hidden py-2 pr-6 pl-3 text-left font-medium md:table-cell">Details</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {shown.map((i) => (
                  <tr
                    key={i.id}
                    onClick={() => setSelected(i)}
                    className={cn('cursor-pointer border-b hover:bg-accent/60', selected?.id === i.id && 'bg-accent')}
                  >
                    <td className="py-1.5 pl-4 whitespace-nowrap md:pl-6">{formatClock(i.at, use24h)}</td>
                    <td className="px-3">{i.packet ? RouteTypeName[i.packet.routeType] : '?'}</td>
                    <td className="px-3 whitespace-nowrap">{i.packet ? (PayloadTypeName[i.packet.payloadType] ?? i.packet.payloadType) : 'undecodable'}</td>
                    <td className="px-3 text-right">{i.packet?.hops.length ?? ''}</td>
                    <td className="px-3 pr-4 text-right md:pr-3">{i.snr.toFixed(1)}</td>
                    <td className="hidden px-3 text-right md:table-cell">{i.rssi}</td>
                    <td className="hidden px-3 text-right md:table-cell">{i.raw.length}</td>
                    <td className="hidden max-w-0 truncate py-1.5 pr-6 pl-3 font-sans md:table-cell">{detail(i)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {selected && (
        // On a phone the packet covers the log until closed.
        <aside className="fixed inset-0 z-40 space-y-3 overflow-y-auto bg-background p-4 pt-[max(1rem,env(safe-area-inset-top))] text-sm md:static md:z-auto md:w-[340px] md:shrink-0 md:border-l md:pt-4">
          <div className="flex items-center justify-between">
            <h3 className="font-medium">Packet</h3>
            <Button size="icon" variant="ghost" className="size-7" onClick={() => setSelected(null)} aria-label="Close">
              <X className="size-4" />
            </Button>
          </div>
          {selected.packet && (
            <dl className="grid grid-cols-[90px_1fr] gap-y-1.5 text-xs">
              <dt className="text-muted-foreground">Route</dt>
              <dd>{RouteTypeName[selected.packet.routeType]}</dd>
              <dt className="text-muted-foreground">Payload</dt>
              <dd>
                {PayloadTypeName[selected.packet.payloadType]} v{selected.packet.payloadVersion + 1}
              </dd>
              <dt className="text-muted-foreground">Path</dt>
              <dd className="font-mono break-all">
                {selected.packet.hops.length ? selected.packet.hops.map(toHex).join(' → ') : 'none'} ({pathHashSize(selected.packet.pathLen)}-byte hashes)
              </dd>
              {selected.packet.transportCodes && (
                <>
                  <dt className="text-muted-foreground">Transport</dt>
                  <dd className="font-mono">{selected.packet.transportCodes.map((c) => c.toString(16).padStart(4, '0')).join(' ')}</dd>
                </>
              )}
              {selected.packet.advert && (
                <>
                  <dt className="text-muted-foreground">Advert</dt>
                  <dd>
                    {selected.packet.advert.name ?? '(no name)'}, {['?', 'companion', 'repeater', 'room', 'sensor'][selected.packet.advert.type] ?? '?'}
                    {selected.packet.advert.lat !== undefined && (
                      <span className="block">
                        {selected.packet.advert.lat.toFixed(4)}, {selected.packet.advert.lon!.toFixed(4)}
                      </span>
                    )}
                  </dd>
                </>
              )}
              {selected.note && (
                <>
                  <dt className="text-muted-foreground">Decrypted</dt>
                  <dd className="break-words">{selected.note}</dd>
                </>
              )}
            </dl>
          )}
          <div>
            <Label className="text-xs text-muted-foreground">Raw bytes</Label>
            <pre className="mt-1 rounded-md border bg-muted p-2 font-mono text-[11px] break-all whitespace-pre-wrap">
              {toHex(selected.raw).replace(/(..)/g, '$1 ').trim()}
            </pre>
          </div>
        </aside>
      )}
    </div>
  )
}

function detail(i: RxLogItem): string {
  if (i.note) return i.note
  const p = i.packet
  if (!p) return ''
  if (p.advert) return `${p.advert.name ?? '?'} (${toHex(p.advert.publicKey).slice(0, 8)})`
  if (p.channelHash !== undefined) return `channel ${p.channelHash.toString(16).padStart(2, '0')} (not one of yours)`
  if (p.destHash !== undefined) return `${p.srcHash!.toString(16).padStart(2, '0')} → ${p.destHash.toString(16).padStart(2, '0')}`
  return ''
}

// ---------------------------------------------------------------------------

function TraceTool() {
  const contacts = useMesh((s) => s.contacts)
  const online = useMesh((s) => s.status === 'connected')
  const hashMode = useMesh((s) => s.deviceInfo?.pathHashMode ?? 0)
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TraceResult | null>(null)
  const notes = useNotes((s) => s.notes)
  const clashes = useClashes()
  const repeaters = Object.entries(contacts)
    .filter(([, c]) => c.type === AdvType.Repeater)
    .map(([key, c]) => ({ key, c, name: displayName(key, c.name, notes) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const size = hashMode + 1

  async function run() {
    setBusy(true)
    setResult(null)
    try {
      const parsed = parsePathString(path)
      const route = buildTraceRoute(splitPath(parsed.pathLen, parsed.path))
      setResult(await requireClient().tracePath(route.path, route.hashSize))
    } catch (e) {
      toast.error('Trace failed', { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Sends a trace packet through the repeaters you list, in order, recording the SNR each one heard. The last hop must be in
        range of your radio so the result comes back. To test a repeater and return, list it twice around the far end, e.g.{' '}
        <span className="font-mono">a1,b2,a1</span>.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="trace-path">Route</Label>
        <div className="flex gap-2">
          <Input id="trace-path" value={path} onChange={(e) => setPath(e.target.value)} placeholder="a1,b2,a1" className="font-mono" />
          <Button onClick={() => void run()} disabled={!online || busy || !path.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Trace
          </Button>
        </div>
      </div>
      {repeaters.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Add a repeater from your contacts:</p>
          <div className="flex flex-wrap gap-1.5">
            {repeaters.map(({ key, c, name }) => {
              const h = toHex(c.publicKey.slice(0, size))
              const clash = clashes.byKey.get(key)
              return (
                <Button
                  key={key}
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  title={
                    clash
                      ? `Shares ${h} with ${otherNames(clash, key, (n) => displayName(n.key, n.name, notes))}, so the trace can't say which one answered`
                      : undefined
                  }
                  onClick={() => setPath((p) => (p.trim() ? `${p.trim()},${h}` : h))}
                >
                  {clash && <TriangleAlert className="size-3 text-warning" aria-label="Prefix shared with another repeater" />}
                  {name} <span className="font-mono text-muted-foreground">{h}</span>
                </Button>
              )
            })}
          </div>
        </div>
      )}
      {result && <TraceTable trace={result} />}
    </div>
  )
}

// ---------------------------------------------------------------------------

function NoiseTool() {
  const noise = useMesh((s) => s.noise)
  const online = useMesh((s) => s.status === 'connected')
  const use24h = useSettings((s) => s.use24h)
  const [running, setRunning] = useState(true)
  const failing = useRef(false)

  useEffect(() => {
    if (!online || !running) return
    const tick = async () => {
      try {
        const r = await requireClient().getStats<RadioStats>(StatsType.Radio)
        failing.current = false
        const prev = useMesh.getState().noise
        const next = [...prev, { at: Date.now(), noiseFloor: r.noiseFloor, rssi: r.lastRssi, snr: r.lastSnr }]
        useMesh.getState().set({ noise: next.slice(-300) })
      } catch (e) {
        if (!failing.current) toast.error('Radio stats unavailable', { description: `${errorText(e)}. Needs companion firmware v8+.` })
        failing.current = true
      }
    }
    void tick()
    const t = setInterval(() => void tick(), 2000)
    return () => clearInterval(t)
  }, [online, running])

  const vals = noise.map((n) => n.noiseFloor)
  const stats = vals.length
    ? { now: vals[vals.length - 1], min: Math.min(...vals), max: Math.max(...vals), avg: vals.reduce((a, b) => a + b, 0) / vals.length }
    : null

  return (
    <div className="max-w-3xl space-y-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">Noise floor (dBm), sampled every 2 s</h3>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => setRunning(!running)}>
          {running ? <Pause className="size-4" /> : <Play className="size-4" />}
          {running ? 'Pause' : 'Resume'}
        </Button>
        <Button size="sm" variant="outline" onClick={() => useMesh.getState().set({ noise: [] })}>
          Clear
        </Button>
      </div>
      <NoiseChart samples={noise} use24h={use24h} />
      {stats && (
        <table className="text-sm">
          <tbody>
            {(
              [
                ['Current', stats.now],
                ['Lowest', stats.min],
                ['Highest', stats.max],
                ['Average', stats.avg],
              ] as const
            ).map(([k, v]) => (
              <tr key={k}>
                <td className="pr-6 text-muted-foreground">{k}</td>
                <td className="text-right font-mono">{v.toFixed(k === 'Average' ? 1 : 0)} dBm</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-muted-foreground">
        Lower is quieter. A floor well above about −110 dBm at typical LoRa settings points to local interference.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------

function StatsTool() {
  const online = useMesh((s) => s.status === 'connected')
  const [data, setData] = useState<{ core?: CoreStats; radio?: RadioStats; packets?: PacketStats; telemetry?: LppValue[] } | null>(null)
  const [busy, setBusy] = useState(false)

  async function load() {
    setBusy(true)
    try {
      const c = requireClient()
      const core = await c.getStats<CoreStats>(StatsType.Core).catch(() => undefined)
      const radio = await c.getStats<RadioStats>(StatsType.Radio).catch(() => undefined)
      const packets = await c.getStats<PacketStats>(StatsType.Packets).catch(() => undefined)
      const telemetry = await c
        .getSelfTelemetry()
        .then(decodeLpp)
        .catch(() => undefined)
      setData({ core, radio, packets, telemetry })
      if (!core && !radio && !packets) toast.error('This firmware does not report statistics (needs v8+)')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (online) void load()
  }, [online])

  const rows: Array<[string, Array<[string, string]>]> = data
    ? [
        [
          'Device',
          data.core
            ? [
                ['Uptime', formatDuration(data.core.uptimeSecs)],
                ['Battery', `${(data.core.battMilliVolts / 1000).toFixed(2)} V`],
                ['Outbound queue', String(data.core.queueLen)],
                ['Error flags', `0x${data.core.errFlags.toString(16)}`],
              ]
            : [],
        ],
        [
          'Radio',
          data.radio
            ? [
                ['Noise floor', `${data.radio.noiseFloor} dBm`],
                ['Last RSSI / SNR', `${data.radio.lastRssi} dBm / ${data.radio.lastSnr.toFixed(1)} dB`],
                ['Airtime TX', formatDuration(data.radio.txAirSecs)],
                ['Airtime RX', formatDuration(data.radio.rxAirSecs)],
              ]
            : [],
        ],
        [
          'Packets',
          data.packets
            ? [
                ['Received / sent', `${data.packets.recv} / ${data.packets.sent}`],
                ['Flood RX / TX', `${data.packets.recvFlood} / ${data.packets.sentFlood}`],
                ['Direct RX / TX', `${data.packets.recvDirect} / ${data.packets.sentDirect}`],
                ['Receive errors', String(data.packets.recvErrors)],
              ]
            : [],
        ],
      ]
    : []

  return (
    <div className="max-w-2xl space-y-5">
      <Button size="sm" variant="outline" onClick={() => void load()} disabled={!online || busy}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        Refresh
      </Button>
      {rows.map(
        ([title, r]) =>
          r.length > 0 && (
            <section key={title} className="space-y-1.5">
              <h3 className="text-sm font-medium">{title}</h3>
              <table className="w-full text-sm">
                <tbody>
                  {r.map(([k, v]) => (
                    <tr key={k} className="border-b last:border-b-0">
                      <td className="py-1.5 text-muted-foreground">{k}</td>
                      <td className="py-1.5 text-right font-mono text-xs">{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ),
      )}
      {data?.telemetry && data.telemetry.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-sm font-medium">Sensors on this radio</h3>
          <LppTable values={data.telemetry} />
        </section>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function CompanionCli() {
  const [cmd, setCmd] = useState('')
  const [lines, setLines] = useState<Array<{ dir: 'in' | 'out'; text: string }>>([])
  const [busy, setBusy] = useState(false)
  async function run() {
    const t = cmd.trim()
    if (!t) return
    setCmd('')
    setLines((l) => [...l, { dir: 'out', text: t }])
    setBusy(true)
    try {
      const reply = await requireClient().runCliCommand(t)
      setLines((l) => [...l, { dir: 'in', text: reply || '(no output)' }])
    } catch (e) {
      setLines((l) => [...l, { dir: 'in', text: `error: ${errorText(e)}` }])
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="max-w-2xl space-y-3">
      <p className="text-sm text-muted-foreground">Runs CLI commands on the connected radio itself (companion firmware v1.14+).</p>
      <div className="h-72 overflow-y-auto rounded-md border bg-muted p-2 font-mono text-xs">
        {lines.map((l, i) => (
          <div key={i} className={cn('whitespace-pre-wrap', l.dir === 'out' && 'text-primary')}>
            {l.dir === 'out' ? `> ${l.text}` : l.text}
          </div>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <Input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="e.g. get radio" className="font-mono text-xs" />
        <Button type="submit" disabled={busy}>
          Run
        </Button>
      </form>
    </div>
  )
}
