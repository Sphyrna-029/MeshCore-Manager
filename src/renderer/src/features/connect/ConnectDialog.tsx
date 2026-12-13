import { useEffect, useState, type ReactNode } from 'react'
import { Bluetooth, Loader2, Usb, Wifi } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { tcpBridgeAvailable } from '@/lib/browserShim'
import { connect, errorText, type ConnectRequest } from '@/lib/session'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'

export function ConnectDialog() {
  const open = useUi((s) => s.connectOpen)
  const set = useUi((s) => s.set)
  const settings = useSettings()
  const [busy, setBusy] = useState<string | null>(null)
  const [host, setHost] = useState(settings.tcpHost)
  const [port, setPort] = useState(String(settings.tcpPort))
  const defaultTab = settings.lastConnection?.kind ?? 'serial'
  const [tcpOk, setTcpOk] = useState(true)
  useEffect(() => {
    if (open) void tcpBridgeAvailable().then(setTcpOk)
  }, [open])
  const serialOk = 'serial' in navigator
  const bleOk = !!navigator.bluetooth

  async function run(name: string, req: ConnectRequest) {
    setBusy(name)
    try {
      await connect(req)
      set({ connectOpen: false })
    } catch (e) {
      toast.error('Could not connect', { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => set({ connectOpen: o })}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect a radio</DialogTitle>
          <DialogDescription>Your device needs MeshCore companion firmware for the link you choose.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue={defaultTab}>
          <TabsList>
            <TabsTrigger value="serial">
              <Usb className="size-4" /> USB
            </TabsTrigger>
            <TabsTrigger value="ble">
              <Bluetooth className="size-4" /> Bluetooth
            </TabsTrigger>
            <TabsTrigger value="tcp">
              <Wifi className="size-4" /> Wi‑Fi
            </TabsTrigger>
          </TabsList>
          <TabsContent value="serial" className="space-y-3 pt-3">
            <p className="text-sm text-muted-foreground">
              Plug the radio in with a data cable. Needs the <span className="font-mono text-xs">companion_radio_usb</span>{' '}
              firmware. On Linux your user must be in the <span className="font-mono text-xs">uucp</span> or{' '}
              <span className="font-mono text-xs">dialout</span> group.
            </p>
            {serialOk ? (
              <Button className="w-full" disabled={!!busy} onClick={() => void run('serial', { kind: 'serial' })}>
                {busy === 'serial' && <Loader2 className="size-4 animate-spin" />}
                Choose serial port…
              </Button>
            ) : (
              <Unavailable>
                {window.isSecureContext
                  ? "This browser can't open USB serial ports. Use Chrome or Edge on a computer, or connect over Bluetooth."
                  : 'USB needs the app opened over HTTPS.'}
              </Unavailable>
            )}
          </TabsContent>
          <TabsContent value="ble" className="space-y-3 pt-3">
            <p className="text-sm text-muted-foreground">
              Needs the <span className="font-mono text-xs">companion_radio_ble</span> firmware. When asked to pair, enter the
              PIN shown on the radio's screen, or <span className="font-mono text-xs">123456</span> if it has no screen.
            </p>
            {bleOk ? (
              <Button className="w-full" disabled={!!busy} onClick={() => void run('ble', { kind: 'ble' })}>
                {busy === 'ble' && <Loader2 className="size-4 animate-spin" />}
                Scan for radios…
              </Button>
            ) : (
              <Unavailable>
                {window.isSecureContext
                  ? "This browser can't use Bluetooth. Use Chrome or Edge, or Chrome on Android."
                  : 'Bluetooth needs the app opened over HTTPS.'}
              </Unavailable>
            )}
          </TabsContent>
          <TabsContent value="tcp" className="pt-3">
            {!tcpOk ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Needs the <span className="font-mono text-xs">companion_radio_wifi</span> firmware on the same network.
                </p>
                <Unavailable>
                  A web page can't open a direct connection to a Wi‑Fi radio. Use USB or Bluetooth here, or the desktop app for
                  Wi‑Fi.
                </Unavailable>
              </div>
            ) : (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  const p = Number(port)
                  settings.set({ tcpHost: host.trim(), tcpPort: p })
                  void run('tcp', { kind: 'tcp', host: host.trim(), port: p })
                }}
              >
                <p className="text-sm text-muted-foreground">
                  Needs the <span className="font-mono text-xs">companion_radio_wifi</span> firmware on the same network.
                </p>
                <div className="grid grid-cols-[1fr_96px] gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="tcp-host">Host</Label>
                    <Input id="tcp-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.50" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="tcp-port">Port</Label>
                    <Input id="tcp-port" value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" required />
                  </div>
                </div>
                <Button type="submit" className="w-full" disabled={!!busy || !host.trim()}>
                  {busy === 'tcp' && <Loader2 className="size-4 animate-spin" />}
                  Connect
                </Button>
              </form>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

function Unavailable({ children }: { children: ReactNode }) {
  return <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{children}</p>
}
