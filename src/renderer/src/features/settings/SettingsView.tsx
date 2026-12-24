import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Copy, Eye, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/PageHeader'
import { QrCode } from '@/components/QrCode'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmojiInput } from '@/components/EmojiField'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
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
import { APP_NAME, AdvertLocPolicy, AutoAdd, TelemMode } from '@/lib/meshcore/constants'
import { fromHex, toHex } from '@/lib/meshcore/bytes'
import { regionScopeKey } from '@/lib/meshcore/crypto'
import type { FloodScope, FreqRange } from '@/lib/meshcore/types'
import { errorText, refreshBattery, refreshSelf, requireClient } from '@/lib/session'
import { contactUri } from '@/lib/uri'
import { batteryPercent, formatCoord } from '@/lib/format'
import { BANDWIDTHS, loadPresets, type RadioPreset } from '@/lib/presets'
import { useMesh } from '@/store/mesh'
import { useUi } from '@/store/ui'
import { useSettings, type GifProvider, type MediaPreview, type Theme } from '@/store/settings'
import { cn } from '@/lib/utils'
import { installApp, useInstall } from '@/lib/pwa'
import { clashCounts } from '@/store/clashes'

type Tab = 'device' | 'radio' | 'contacts' | 'advanced' | 'app'
const TABS: Array<{ id: Tab; label: string; needsRadio: boolean }> = [
  { id: 'device', label: 'Device', needsRadio: true },
  { id: 'radio', label: 'Radio', needsRadio: true },
  { id: 'contacts', label: 'Contacts & privacy', needsRadio: true },
  { id: 'advanced', label: 'Advanced', needsRadio: true },
  { id: 'app', label: 'App', needsRadio: false },
]

export function SettingsView() {
  const online = useMesh((s) => s.status === 'connected')
  const [tab, setTab] = useState<Tab>(() => {
    const requested = useUi.getState().settingsTab
    if (requested) useUi.getState().set({ settingsTab: null })
    return requested ?? (online ? 'device' : 'app')
  })
  const current = !online && TABS.find((t) => t.id === tab)?.needsRadio ? 'app' : tab
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Settings" subtitle={online ? 'Radio settings are saved on the device' : 'Connect a radio to change its settings'} />
      <div className="tab-rule flex gap-5 overflow-x-auto px-4 pt-3 text-sm pointer-coarse:[scrollbar-width:none] md:px-6" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={current === t.id}
            disabled={t.needsRadio && !online}
            onClick={() => setTab(t.id)}
            className={cn(
              'shrink-0 border-b-2 pb-2 whitespace-nowrap transition-colors duration-150 disabled:opacity-40',
              current === t.id ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-2xl space-y-8 p-4 md:p-6">
          {current === 'device' && <DeviceTab />}
          {current === 'radio' && <RadioTab />}
          {current === 'contacts' && <ContactsTab />}
          {current === 'advanced' && <AdvancedTab />}
          {current === 'app' && <AppTab />}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Layout helpers

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

/** A label with its controls. On a phone the controls go under the label, except for a switch (`inline`). */
function Row({ label, hint, htmlFor, inline = false, children }: { label: string; hint?: ReactNode; htmlFor?: string; inline?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex items-start justify-between', inline ? 'gap-4 sm:gap-6' : 'flex-col gap-2 sm:flex-row sm:gap-6')}>
      <div className="min-w-0 sm:pt-1.5">
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className={cn('flex items-center gap-2', inline ? 'shrink-0 pt-1' : 'max-w-full flex-wrap sm:shrink-0 sm:flex-nowrap')}>{children}</div>
    </div>
  )
}

function ToggleRow({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <Row label={label} hint={hint} inline>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} />
    </Row>
  )
}

/** Runs a radio write with a toast on failure and a busy flag for the button. */
function useSave() {
  const [busy, setBusy] = useState<string | null>(null)
  const save = async (name: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(name)
    try {
      await fn()
      if (success) toast.success(success)
      return true
    } catch (e) {
      toast.error(`Could not save ${name}`, { description: errorText(e) })
      return false
    } finally {
      setBusy(null)
    }
  }
  return { busy, save }
}

function Spinner({ on }: { on: boolean }) {
  return on ? <Loader2 className="size-4 animate-spin" /> : null
}

// ---------------------------------------------------------------------------
// Device

function DeviceTab() {
  const self = useMesh((s) => s.selfInfo)!
  const info = useMesh((s) => s.deviceInfo)
  const battery = useMesh((s) => s.battery)
  const { busy, save } = useSave()
  const [name, setName] = useState(self.name)
  const [lat, setLat] = useState(self.lat ? String(self.lat) : '')
  const [lon, setLon] = useState(self.lon ? String(self.lon) : '')
  const [pin, setPin] = useState(info?.blePin ? String(info.blePin).padStart(6, '0') : '')
  const [confirm, setConfirm] = useState<'reboot' | 'reset' | 'import' | null>(null)
  const [resetText, setResetText] = useState('')
  const [privKey, setPrivKey] = useState<string | null>(null)
  const [importKey, setImportKey] = useState('')
  const keyHex = toHex(self.publicKey)
  const nameBytes = new TextEncoder().encode(name).length

  return (
    <>
      <Section title="Identity">
        <Row label="Name" hint={`Shown to others in adverts and channel messages. ${nameBytes}/31 bytes.`} htmlFor="name">
          <EmojiInput id="name" value={name} onChange={(e) => setName(e.target.value)} wrapperClassName="w-56" maxLength={31} />
          <Button
            variant="outline"
            disabled={!name.trim() || name === self.name || nameBytes > 31 || !!busy}
            onClick={() => void save('name', async () => { await requireClient().setAdvertName(name.trim()); await refreshSelf() }, 'Name saved')}
          >
            <Spinner on={busy === 'name'} /> Save
          </Button>
        </Row>
        <div className="flex gap-5">
          <QrCode value={contactUri(self.name, self.publicKey, self.advType)} size={132} />
          <div className="min-w-0 space-y-2 text-sm">
            <p className="text-muted-foreground">Others can scan this to add you as a contact.</p>
            <button
              className="flex items-start gap-1.5 text-left font-mono text-xs break-all hover:underline"
              onClick={() => {
                void navigator.clipboard.writeText(keyHex)
                toast.success('Public key copied')
              }}
            >
              {keyHex}
              <Copy className="mt-0.5 size-3 shrink-0" />
            </button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(contactUri(self.name, self.publicKey, self.advType))
                toast.success('Contact link copied')
              }}
            >
              Copy contact link
            </Button>
          </div>
        </div>
      </Section>

      <Section title="Location" description="Stored on the radio and included in adverts when location sharing is on (Contacts & privacy).">
        <Row label="Latitude, longitude" hint={self.lat || self.lon ? `Current: ${formatCoord(self.lat, self.lon)}` : 'Not set'}>
          <Input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="-36.8485" className="w-28 font-mono" aria-label="Latitude" />
          <Input value={lon} onChange={(e) => setLon(e.target.value)} placeholder="174.7633" className="w-28 font-mono" aria-label="Longitude" />
          <Button
            variant="outline"
            disabled={!!busy}
            onClick={() => {
              const la = lat.trim() === '' ? 0 : Number(lat)
              const lo = lon.trim() === '' ? 0 : Number(lon)
              if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
                toast.error('Enter latitude −90…90 and longitude −180…180')
                return
              }
              void save('location', async () => { await requireClient().setAdvertLatLon(la, lo); await refreshSelf() }, 'Location saved')
            }}
          >
            <Spinner on={busy === 'location'} /> Save
          </Button>
        </Row>
      </Section>

      <Section title="Device">
        <dl className="grid grid-cols-[160px_1fr] gap-y-2 text-sm">
          <dt className="text-muted-foreground">Model</dt>
          <dd>{info?.model ?? 'Unknown'}</dd>
          <dt className="text-muted-foreground">Firmware</dt>
          <dd>
            {info?.version ?? '?'} {info?.firmwareBuild && <span className="text-muted-foreground">({info.firmwareBuild})</span>}{' '}
            <span className="text-muted-foreground">protocol v{info?.firmwareVer}</span>
          </dd>
          <dt className="text-muted-foreground">Battery</dt>
          <dd>{battery ? `${(battery.milliVolts / 1000).toFixed(2)} V · about ${batteryPercent(battery.milliVolts)}%` : '–'}</dd>
          {battery?.totalKb ? (
            <>
              <dt className="text-muted-foreground">Storage</dt>
              <dd>
                {battery.usedKb} of {battery.totalKb} KB used
              </dd>
            </>
          ) : null}
        </dl>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => void save('clock', async () => { await requireClient().syncDeviceTime(); await refreshBattery() }, 'Clock synced to this computer')}>
            Sync clock
          </Button>
        </div>
        {info?.blePin !== undefined && (
          <Row label="Bluetooth PIN" hint="6 digits. 0 restores the default: a random PIN on the device screen if it has one, otherwise 123456. Applies after a reboot.">
            <Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} className="w-28 font-mono" inputMode="numeric" aria-label="Bluetooth PIN" />
            <Button
              variant="outline"
              disabled={!!busy || !(pin === '0' || pin.length === 6)}
              onClick={() => void save('PIN', () => requireClient().setDevicePin(Number(pin)), 'PIN saved. Reboot the radio to apply it.')}
            >
              Save
            </Button>
          </Row>
        )}
      </Section>

      <Section title="Private key" description="The private key is your identity on the mesh. Anyone with it can read your messages and impersonate you.">
        <div className="space-y-2">
          {privKey ? (
            <div className="space-y-2">
              <pre className="rounded-md border bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">{privKey}</pre>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(privKey); toast.success('Private key copied') }}>
                  <Copy className="size-4" /> Copy
                </Button>
                <Button size="sm" variant="outline" onClick={() => setPrivKey(null)}>
                  Hide
                </Button>
              </div>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void save('export', async () => setPrivKey(toHex(await requireClient().exportPrivateKey())))
              }
            >
              <Eye className="size-4" /> Reveal private key
            </Button>
          )}
          <div className="flex gap-2 pt-2">
            <Input value={importKey} onChange={(e) => setImportKey(e.target.value.trim())} placeholder="Paste a 64-byte private key (128 hex characters) to import" className="font-mono text-xs" />
            <Button size="sm" variant="outline" disabled={!/^[0-9a-f]{128}$/i.test(importKey)} onClick={() => setConfirm('import')}>
              Import
            </Button>
          </div>
        </div>
      </Section>

      <Section title="Danger zone">
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setConfirm('reboot')}>
            Reboot radio
          </Button>
          <Button variant="outline" className="text-destructive" onClick={() => setConfirm('reset')}>
            Factory reset…
          </Button>
        </div>
      </Section>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && (setConfirm(null), setResetText(''))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === 'reboot' ? 'Reboot the radio?' : confirm === 'import' ? 'Replace this radio’s identity?' : 'Factory reset the radio?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'reboot' && 'The connection drops and reconnects once the radio is back up.'}
              {confirm === 'import' &&
                'The radio takes on the identity of the imported key. Contacts will see you as that node. The current key is lost unless you have exported it.'}
              {confirm === 'reset' &&
                'Erases contacts, channels, the identity key and all settings on the radio. Message history on this computer is kept. Type "reset" to confirm.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirm === 'reset' && <Input value={resetText} onChange={(e) => setResetText(e.target.value)} placeholder="reset" autoFocus />}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirm === 'reset' && resetText !== 'reset'}
              variant={confirm !== 'reboot' ? 'destructive' : 'default'}
              onClick={() => {
                const c = requireClient()
                if (confirm === 'reboot') void save('reboot', () => c.reboot(), 'Rebooting…')
                if (confirm === 'reset') void save('reset', () => c.factoryReset(), 'Radio reset')
                if (confirm === 'import')
                  void save('key', async () => {
                    await c.importPrivateKey(fromHex(importKey))
                    setImportKey('')
                  }, 'Key imported. Reboot the radio to finish.')
              }}
            >
              {confirm === 'reboot' ? 'Reboot' : confirm === 'import' ? 'Import key' : 'Erase everything'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

// ---------------------------------------------------------------------------
// Radio

function RadioTab() {
  const self = useMesh((s) => s.selfInfo)!
  const info = useMesh((s) => s.deviceInfo)
  const contacts = useMesh((s) => s.contacts)
  const discovered = useMesh((s) => s.discovered)
  const clashCount = useMemo(() => clashCounts(contacts, discovered), [contacts, discovered])
  const { busy, save } = useSave()
  const [presets, setPresets] = useState<{ list: RadioPreset[]; source: string } | null>(null)
  const [freq, setFreq] = useState(String(self.radioFreq))
  const [bw, setBw] = useState(String(self.radioBw))
  const [sf, setSf] = useState(String(self.radioSf))
  const [cr, setCr] = useState(String(self.radioCr))
  const [tx, setTx] = useState(self.txPower)
  const [repeat, setRepeat] = useState(!!info?.clientRepeat)
  const [ranges, setRanges] = useState<FreqRange[] | null>(null)
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    void loadPresets().then((r) => setPresets({ list: r.presets, source: r.source }))
    if ((info?.firmwareVer ?? 0) >= 9) void requireClient().getAllowedRepeatFreq().then(setRanges).catch(() => {})
  }, [])

  const f = Number(freq)
  const changed =
    f !== self.radioFreq || Number(bw) !== self.radioBw || Number(sf) !== self.radioSf || Number(cr) !== self.radioCr || repeat !== !!info?.clientRepeat
  const valid = f >= 150 && f <= 2500 && Number(sf) >= 5 && Number(sf) <= 12 && Number(cr) >= 5 && Number(cr) <= 8
  const repeatAllowed = !ranges || ranges.some((r) => f * 1000 >= r.lowerKhz && f * 1000 <= r.upperKhz)
  const matching = presets?.list.find(
    (p) => Math.abs(p.frequency - f) < 0.001 && p.bandwidth === Number(bw) && p.spreadingFactor === Number(sf) && p.codingRate === Number(cr),
  )

  return (
    <>
      <Section
        title="LoRa parameters"
        description="Every radio you want to talk to must use the same frequency, bandwidth, spreading factor and coding rate. Use your region's community preset unless you know otherwise."
      >
        <Row label="Preset" hint={presets?.source === 'builtin' ? 'Offline: showing built-in presets' : presets?.source === 'cached' ? 'Offline: using the last downloaded list' : undefined}>
          <Select
            value={matching?.title ?? 'custom'}
            onValueChange={(t) => {
              const p = presets?.list.find((x) => x.title === t)
              if (!p) return
              setFreq(String(p.frequency))
              setBw(String(p.bandwidth))
              setSf(String(p.spreadingFactor))
              setCr(String(p.codingRate))
            }}
          >
            <SelectTrigger className="w-72">
              <SelectValue placeholder="Loading…" />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              <SelectItem value="custom" disabled>
                Custom
              </SelectItem>
              {presets?.list.map((p) => (
                <SelectItem key={p.title} value={p.title}>
                  {p.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row label="Frequency" hint="MHz">
          <Input value={freq} onChange={(e) => setFreq(e.target.value)} className="w-32 font-mono" inputMode="decimal" aria-label="Frequency in MHz" />
        </Row>
        <Row label="Bandwidth" hint="kHz">
          <Select value={bw} onValueChange={setBw}>
            <SelectTrigger className="w-32 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BANDWIDTHS.map((b) => (
                <SelectItem key={b} value={String(b)}>
                  {b}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row label="Spreading factor" hint="Higher reaches further but is slower">
          <Select value={sf} onValueChange={setSf}>
            <SelectTrigger className="w-32 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[5, 6, 7, 8, 9, 10, 11, 12].map((v) => (
                <SelectItem key={v} value={String(v)}>
                  SF{v}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row label="Coding rate">
          <Select value={cr} onValueChange={setCr}>
            <SelectTrigger className="w-32 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[5, 6, 7, 8].map((v) => (
                <SelectItem key={v} value={String(v)}>
                  4/{v}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        {(info?.firmwareVer ?? 0) >= 9 && (
          <ToggleRow
            label="Repeat packets"
            hint={repeatAllowed ? 'Lets this companion act as a repeater. Only allowed on some frequencies.' : 'Not allowed on this frequency.'}
            checked={repeat && repeatAllowed}
            disabled={!repeatAllowed}
            onChange={setRepeat}
          />
        )}
        <div className="flex justify-end">
          <Button disabled={!changed || !valid || !!busy} onClick={() => setConfirm(true)}>
            <Spinner on={busy === 'radio'} /> Apply radio settings
          </Button>
        </div>
      </Section>

      <Section title="Transmit power">
        <Row label={`${tx} dBm`} hint={`Maximum for this hardware: ${self.maxTxPower} dBm. Keep within your region's legal limit.`}>
          <Slider className="w-56" min={1} max={Math.max(1, self.maxTxPower)} step={1} value={[tx]} onValueChange={([v]) => setTx(v)} aria-label="Transmit power" />
          <Button
            variant="outline"
            disabled={tx === self.txPower || !!busy}
            onClick={() => void save('power', async () => { await requireClient().setTxPower(tx); await refreshSelf() }, 'Transmit power saved')}
          >
            Save
          </Button>
        </Row>
      </Section>

      {(info?.firmwareVer ?? 0) >= 10 && (
        <Section title="Path hash size" description="Bytes used per repeater in message paths. Larger hashes avoid collisions in big meshes but shorten the maximum path. Match your local mesh.">
          <Row label="Hash size">
            <Select
              value={String(info?.pathHashMode ?? 0)}
              onValueChange={(v) =>
                void save('hash size', async () => {
                  await requireClient().setPathHashMode(Number(v))
                  useMesh.getState().set({ deviceInfo: { ...useMesh.getState().deviceInfo!, pathHashMode: Number(v) } })
                }, 'Path hash size saved')
              }
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">1 byte (64 hops)</SelectItem>
                <SelectItem value="1">2 bytes (32 hops)</SelectItem>
                <SelectItem value="2">3 bytes (21 hops)</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <p className="text-xs text-muted-foreground">
            {clashCount[0] === 0
              ? 'None of the repeaters you know share a 1-byte prefix.'
              : `Prefixes shared by repeaters you know: ${clashCount
                  .map((n: number, i: number) => `${n || 'none'} at ${i + 1} ${i ? 'bytes' : 'byte'}`)
                  .join(', ')}. Contacts lists them under Prefix clashes.`}
          </p>
        </Section>
      )}

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Change radio settings?</AlertDialogTitle>
            <AlertDialogDescription>
              {f} MHz · {bw} kHz · SF{sf} · CR 4/{cr}. If these don't match your mesh, you will stop hearing other nodes until you change them back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                void save('radio', async () => {
                  const c = requireClient()
                  await c.setRadioParams(f, Number(bw), Number(sf), Number(cr), (info?.firmwareVer ?? 0) >= 9 ? repeat && repeatAllowed : undefined)
                  await refreshSelf()
                  if ((info?.firmwareVer ?? 0) >= 9) useMesh.getState().set({ deviceInfo: await c.deviceQuery() })
                }, 'Radio settings applied')
              }
            >
              Apply
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

// ---------------------------------------------------------------------------
// Contacts & privacy

const TELEM_OPTIONS = [
  { value: TelemMode.Deny, label: 'Nobody' },
  { value: TelemMode.AllowFlags, label: 'Chosen contacts' },
  { value: TelemMode.AllowAll, label: 'Everyone' },
]

const TYPE_BITS = AutoAdd.Chat | AutoAdd.Repeater | AutoAdd.Room | AutoAdd.Sensor

function ContactsTab() {
  const self = useMesh((s) => s.selfInfo)!
  const fw = useMesh((s) => s.deviceInfo?.firmwareVer ?? 0)
  const { save } = useSave()
  const [autoAdd, setAutoAdd] = useState<{ config: number; maxHops: number } | null>(null)

  useEffect(() => {
    if (fw >= 12) void requireClient().getAutoAddConfig().then(setAutoAdd).catch(() => {})
  }, [fw])

  const other = (patch: Partial<typeof self>) => {
    const next = { ...self, ...patch }
    return save('setting', async () => {
      await requireClient().setOtherParams({
        manualAddContacts: next.manualAddContacts,
        telemetryModeBase: next.telemetryModeBase,
        telemetryModeLoc: next.telemetryModeLoc,
        telemetryModeEnv: next.telemetryModeEnv,
        advertLocPolicy: next.advertLocPolicy,
        multiAcks: next.multiAcks,
      })
      await refreshSelf()
    })
  }

  const setAuto = (config: number, maxHops: number) =>
    save('auto-add', async () => {
      await requireClient().setAutoAddConfig(config, maxHops)
      setAutoAdd({ config, maxHops })
    })

  // The firmware's two settings combine: with manual mode off it stores every new node, whatever the type ticks say; with
  // manual mode on it still stores the types ticked in the auto-add config (firmware 1.12+). So "off" must clear the ticks.
  const manual = (self.manualAddContacts & 1) !== 0
  const addedTypes = !manual ? TYPE_BITS : (autoAdd?.config ?? 0) & TYPE_BITS
  const autoOn = addedTypes !== 0

  /** Stores new nodes of these types (bits of AutoAdd) automatically; 0 for none. */
  const setAdding = (types: number) =>
    save('auto-add', async () => {
      const c = requireClient()
      // Ticks first: while manual mode is off they are ignored, so no advert heard in between is stored by mistake.
      if (autoAdd) {
        const config = (autoAdd.config & ~TYPE_BITS) | types
        await c.setAutoAddConfig(config, autoAdd.maxHops)
        setAutoAdd({ config, maxHops: autoAdd.maxHops })
      }
      const manualAddContacts = (self.manualAddContacts & ~1) | (types === TYPE_BITS || (!autoAdd && types) ? 0 : 1)
      if (manualAddContacts !== self.manualAddContacts) {
        await c.setOtherParams({
          manualAddContacts,
          telemetryModeBase: self.telemetryModeBase,
          telemetryModeLoc: self.telemetryModeLoc,
          telemetryModeEnv: self.telemetryModeEnv,
          advertLocPolicy: self.advertLocPolicy,
          multiAcks: self.multiAcks,
        })
        await refreshSelf()
      }
    })

  return (
    <>
      <Section title="Adding contacts" description="When a new node's advert is heard.">
        <ToggleRow
          label="Add new nodes automatically"
          hint={
            !autoOn
              ? 'Off: new nodes go to Contacts → Discovered and you choose which to add.'
              : addedTypes === TYPE_BITS
                ? 'New nodes are stored on the radio as soon as their advert is heard.'
                : 'New nodes of the types ticked below are stored on the radio. Others go to Contacts → Discovered.'
          }
          checked={autoOn}
          onChange={(v) => void setAdding(v ? TYPE_BITS : 0)}
        />
        {autoAdd && autoOn && (
          <>
            <Row label="Types to add">
              <div className="flex flex-wrap gap-3">
                {(
                  [
                    [AutoAdd.Chat, 'Companions'],
                    [AutoAdd.Repeater, 'Repeaters'],
                    [AutoAdd.Room, 'Rooms'],
                    [AutoAdd.Sensor, 'Sensors'],
                  ] as const
                ).map(([bit, label]) => (
                  <label key={bit} className="flex items-center gap-1.5 text-sm">
                    <Checkbox checked={(addedTypes & bit) !== 0} onCheckedChange={() => void setAdding(addedTypes ^ bit)} />
                    {label}
                  </label>
                ))}
              </div>
            </Row>
            <Row label="Only within" hint="Ignore adverts that travelled further than this.">
              <Select value={String(autoAdd.maxHops)} onValueChange={(v) => void setAuto(autoAdd.config, Number(v))}>
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Any distance</SelectItem>
                  {[1, 2, 3, 4, 5, 6, 8, 10, 16].map((h) => (
                    <SelectItem key={h} value={String(h)}>
                      {h - 1 === 0 ? 'Direct only' : `${h - 1} hop${h - 1 > 1 ? 's' : ''}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
            <ToggleRow
              label="Replace oldest when full"
              hint="When contact storage is full, drop the least recently heard non-favorite contact."
              checked={(autoAdd.config & AutoAdd.OverwriteOldest) !== 0}
              onChange={() => void setAuto(autoAdd.config ^ AutoAdd.OverwriteOldest, autoAdd.maxHops)}
            />
          </>
        )}
      </Section>

      <Section title="Location sharing">
        <ToggleRow
          label="Include my location in adverts"
          hint="Others can then see you on their map."
          checked={self.advertLocPolicy === AdvertLocPolicy.Share}
          onChange={(v) => void other({ advertLocPolicy: v ? AdvertLocPolicy.Share : AdvertLocPolicy.None })}
        />
      </Section>

      <Section title="Telemetry requests" description='Who may request data from this radio. "Chosen contacts" uses the checkboxes in each contact&apos;s details.'>
        {(
          [
            ['telemetryModeBase', 'Battery and basics'],
            ['telemetryModeLoc', 'Location'],
            ['telemetryModeEnv', 'Environment sensors'],
          ] as const
        ).map(([key, label]) => (
          <Row key={key} label={label}>
            <Select value={String(self[key])} onValueChange={(v) => void other({ [key]: Number(v) })}>
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TELEM_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={String(o.value)}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        ))}
      </Section>
    </>
  )
}

// ---------------------------------------------------------------------------
// Advanced

function AdvancedTab() {
  const self = useMesh((s) => s.selfInfo)!
  const fw = useMesh((s) => s.deviceInfo?.firmwareVer ?? 0)
  const settings = useSettings()
  const { busy, save } = useSave()
  const [tuning, setTuning] = useState<{ rxDelayBase: string; airtimeFactor: string } | null>(null)
  const [vars, setVars] = useState<Record<string, string> | null>(null)
  const [scope, setScope] = useState<FloodScope | null | undefined>(undefined)
  const [region, setRegion] = useState('')

  useEffect(() => {
    const c = requireClient()
    void c.getTuningParams().then((t) => setTuning({ rxDelayBase: String(t.rxDelayBase), airtimeFactor: String(t.airtimeFactor) })).catch(() => {})
    void c.getCustomVars().then(setVars).catch(() => {})
    if (fw >= 13) void c.getDefaultFloodScope().then((s) => { setScope(s); setRegion(s?.name.replace(/^#/, '') ?? '') }).catch(() => {})
  }, [fw])

  return (
    <>
      <Section title="Message delivery">
        <Row label="Send attempts" hint="How many times a direct message is sent before it is marked failed.">
          <Select value={String(settings.maxAttempts)} onValueChange={(v) => settings.set({ maxAttempts: Number(v) })}>
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[1, 2, 3, 4, 5].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {String(n)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <ToggleRow
          label="Flood on the last attempt"
          hint="Clear the stored path and flood the final retry, in case the route has changed."
          checked={settings.floodOnLastAttempt}
          onChange={(v) => settings.set({ floodOnLastAttempt: v })}
        />
        <Row label="Extra ACKs" hint="Send duplicate delivery receipts to improve the chance one gets through.">
          <Select
            value={String(self.multiAcks)}
            onValueChange={(v) =>
              void save('extra ACKs', async () => {
                await requireClient().setOtherParams({ ...self, multiAcks: Number(v) })
                await refreshSelf()
              })
            }
          >
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[0, 1, 2].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n === 0 ? 'None' : String(n)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      </Section>

      {fw >= 13 && scope !== undefined && (
        <Section
          title="Flood scope"
          description="Limits how far your flood messages travel to repeaters configured for a region. Leave empty to flood everywhere."
        >
          <Row label="Default region" hint={scope ? `Current: ${scope.name}` : 'Current: unscoped'}>
            <div className="flex items-center">
              <span className="pr-1 text-muted-foreground">#</span>
              <Input value={region} onChange={(e) => setRegion(e.target.value.replace(/\s/g, ''))} placeholder="region" className="w-40" />
            </div>
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() =>
                void save('flood scope', async () => {
                  const next = region ? { name: `#${region}`, key: regionScopeKey(region) } : null
                  await requireClient().setDefaultFloodScope(next)
                  setScope(next)
                }, 'Flood scope saved')
              }
            >
              Save
            </Button>
          </Row>
        </Section>
      )}

      {tuning && (
        <Section title="Timing" description="Advanced radio timing. The defaults suit most meshes.">
          <Row label="RX delay base" hint="Random delay before retransmitting, scaled by signal quality.">
            <Input value={tuning.rxDelayBase} onChange={(e) => setTuning({ ...tuning, rxDelayBase: e.target.value })} className="w-24 font-mono" aria-label="RX delay base" />
          </Row>
          <Row label="Airtime factor" hint="Pause after transmitting, as a multiple of the packet's airtime.">
            <Input value={tuning.airtimeFactor} onChange={(e) => setTuning({ ...tuning, airtimeFactor: e.target.value })} className="w-24 font-mono" aria-label="Airtime factor" />
          </Row>
          <div className="flex justify-end">
            <Button
              variant="outline"
              disabled={!!busy || !Number.isFinite(Number(tuning.rxDelayBase)) || !Number.isFinite(Number(tuning.airtimeFactor))}
              onClick={() => void save('timing', () => requireClient().setTuningParams(Number(tuning.rxDelayBase), Number(tuning.airtimeFactor)), 'Timing saved')}
            >
              Save timing
            </Button>
          </div>
        </Section>
      )}

      {vars && Object.keys(vars).length > 0 && (
        <Section title="Hardware options" description="Board-specific settings reported by the firmware (GPS, sensors and so on).">
          {Object.entries(vars).map(([k, v]) => (
            <CustomVarRow key={k} name={k} value={v} onSaved={(nv) => setVars({ ...vars, [k]: nv })} />
          ))}
        </Section>
      )}
    </>
  )
}

function CustomVarRow({ name, value, onSaved }: { name: string; value: string; onSaved: (v: string) => void }) {
  const [v, setV] = useState(value)
  const { busy, save } = useSave()
  const isBool = value === '0' || value === '1'
  if (isBool)
    return (
      <ToggleRow
        label={name}
        checked={value === '1'}
        disabled={!!busy}
        onChange={(on) => void save(name, async () => { await requireClient().setCustomVar(name, on ? '1' : '0'); onSaved(on ? '1' : '0') })}
      />
    )
  return (
    <Row label={name}>
      <Input value={v} onChange={(e) => setV(e.target.value)} className="w-40 font-mono" aria-label={name} />
      <Button variant="outline" disabled={v === value || !!busy} onClick={() => void save(name, async () => { await requireClient().setCustomVar(name, v); onSaved(v) })}>
        Save
      </Button>
    </Row>
  )
}

// ---------------------------------------------------------------------------
// App

function AppTab() {
  const s = useSettings()
  const [info, setInfo] = useState<{ version: string; electron: string } | null>(null)
  useEffect(() => void window.meshcore.app.info().then(setInfo), [])
  const keyField = s.gifProvider === 'giphy' ? 'giphyKey' : 'tenorKey'
  const canInstall = useInstall((st) => !!st.prompt)

  return (
    <>
      {canInstall && (
        <Section title="Install">
          <Row label="Install as an app" hint="Opens in its own window and starts without a connection to the internet.">
            <Button variant="outline" onClick={() => void installApp()}>
              Install
            </Button>
          </Row>
        </Section>
      )}

      <Section title="Appearance">
        <Row label="Theme">
          <Select value={s.theme} onValueChange={(v) => s.set({ theme: v as Theme })}>
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">System</SelectItem>
              <SelectItem value="light">Light</SelectItem>
              <SelectItem value="dark">Dark</SelectItem>
            </SelectContent>
          </Select>
        </Row>
        <ToggleRow label="24-hour clock" checked={s.use24h} onChange={(v) => s.set({ use24h: v })} />
        <ToggleRow label="Show hops and signal on messages" checked={s.showSignal} onChange={(v) => s.set({ showSignal: v })} />
      </Section>

      <Section title="Messages">
        <ToggleRow label="Enter sends" hint="Off: Enter adds a new line and Ctrl+Enter sends." checked={s.sendOnEnter} onChange={(v) => s.set({ sendOnEnter: v })} />
        <Row label="Show images and GIFs" hint="Loading a link contacts the site that hosts it.">
          <Select value={s.mediaPreview} onValueChange={(v) => s.set({ mediaPreview: v as MediaPreview })}>
            <SelectTrigger className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="always">Always</SelectItem>
              <SelectItem value="private">In direct messages only</SelectItem>
              <SelectItem value="click">When I click</SelectItem>
              <SelectItem value="never">Never (links only)</SelectItem>
            </SelectContent>
          </Select>
        </Row>
      </Section>

      <Section title="GIF search" description="Search needs a free API key from the provider. Pasting a GIF link works without one.">
        <Row label="Provider">
          <Select value={s.gifProvider} onValueChange={(v) => s.set({ gifProvider: v as GifProvider })}>
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="giphy">GIPHY</SelectItem>
              <SelectItem value="tenor">Tenor</SelectItem>
              <SelectItem value="none">Off</SelectItem>
            </SelectContent>
          </Select>
        </Row>
        {s.gifProvider !== 'none' && (
          <>
            <Row
              label="API key"
              hint={
                <button
                  className="text-primary hover:underline"
                  onClick={() =>
                    window.meshcore.app.openExternal(
                      s.gifProvider === 'giphy' ? 'https://developers.giphy.com/dashboard/' : 'https://developers.google.com/tenor/guides/quickstart',
                    )
                  }
                >
                  Get a key
                </button>
              }
            >
              <Input type="password" value={s[keyField]} onChange={(e) => s.set({ [keyField]: e.target.value.trim() })} className="w-72 font-mono text-xs" aria-label="API key" />
            </Row>
            <Row label="Content rating">
              <Select value={s.gifRating} onValueChange={(v) => s.set({ gifRating: v as typeof s.gifRating })}>
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="g">G</SelectItem>
                  <SelectItem value="pg">PG</SelectItem>
                  <SelectItem value="pg-13">PG-13</SelectItem>
                  <SelectItem value="r">R</SelectItem>
                </SelectContent>
              </Select>
            </Row>
          </>
        )}
      </Section>

      <Section title="Notifications" description="Emergency channels alert you whatever these say. Mark one from its chat menu.">
        <ToggleRow label="Direct messages" checked={s.notifyDirect} onChange={(v) => s.set({ notifyDirect: v })} />
        <ToggleRow label="Mentions in channels" checked={s.notifyMentions} onChange={(v) => s.set({ notifyMentions: v })} />
        <ToggleRow label="All channel messages" checked={s.notifyChannels} onChange={(v) => s.set({ notifyChannels: v })} />
        <ToggleRow label="Sound" checked={s.notifySound} onChange={(v) => s.set({ notifySound: v })} />
      </Section>

      <Section title="Connection">
        <ToggleRow label="Reconnect automatically" hint="Retry when the radio drops off, and connect to the last radio at launch." checked={s.autoReconnect} onChange={(v) => s.set({ autoReconnect: v })} />
      </Section>

      <p className="text-xs text-muted-foreground">
        {APP_NAME} {info?.version}
        {info && (info.electron === 'none' ? ', web app' : `, Electron ${info.electron}`)}
      </p>
    </>
  )
}
