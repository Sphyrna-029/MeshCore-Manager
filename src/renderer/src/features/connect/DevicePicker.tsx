import { useEffect, useState } from 'react'
import { Bluetooth, Loader2, Usb } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Payload {
  kind: 'serial' | 'ble'
  devices: Array<{ id: string; name: string; detail?: string }>
}

/** Answers Chromium's Web Serial / Web Bluetooth chooser requests forwarded by the main process. */
export function DevicePicker() {
  const [payload, setPayload] = useState<Payload | null>(null)

  useEffect(() => {
    const api = window.meshcore?.picker
    if (!api) return
    const a = api.onOpen((p) => setPayload(p))
    const b = api.onUpdate((p) => setPayload((cur) => (cur && cur.kind === p.kind ? p : cur)))
    return () => {
      a()
      b()
    }
  }, [])

  const choose = (id: string) => {
    window.meshcore.picker.choose(id)
    setPayload(null)
  }

  const Icon = payload?.kind === 'ble' ? Bluetooth : Usb
  return (
    <Dialog open={!!payload} onOpenChange={(o) => !o && choose('')}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{payload?.kind === 'ble' ? 'Choose a Bluetooth radio' : 'Choose a serial port'}</DialogTitle>
          <DialogDescription>
            {payload?.kind === 'ble'
              ? 'Scanning for MeshCore radios nearby. Make sure Bluetooth is on and the radio is not connected to a phone.'
              : 'Pick the port your radio is attached to.'}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-72 overflow-y-auto rounded-md border">
          {payload?.devices.length ? (
            payload.devices.map((d) => (
              <button
                key={d.id}
                onClick={() => choose(d.id)}
                className="flex w-full items-center gap-3 border-b px-3 py-2.5 text-left last:border-b-0 hover:bg-accent"
              >
                <Icon className="size-4 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{d.name}</p>
                  {d.detail && <p className="truncate font-mono text-xs text-muted-foreground">{d.detail}</p>}
                </div>
              </button>
            ))
          ) : (
            <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {payload?.kind === 'ble' ? 'Searching…' : 'No ports found. Plug the radio in.'}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => choose('')}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface PairingRequest {
  reqId: string
  kind: 'confirm' | 'confirmPin' | 'providePin'
  pin?: string
}

export function PairingDialog() {
  const [req, setReq] = useState<PairingRequest | null>(null)
  const [pin, setPin] = useState('')

  useEffect(() => window.meshcore?.pairing.onRequest((r) => {
    setPin('')
    setReq(r)
  }), [])

  const reply = (confirmed: boolean) => {
    if (!req) return
    window.meshcore.pairing.reply(req.reqId, req.kind === 'providePin' ? { confirmed, pin } : { confirmed })
    setReq(null)
  }

  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && reply(false)}>
      <DialogContent className="sm:max-w-sm">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            reply(true)
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>Pair with radio</DialogTitle>
            <DialogDescription>
              {req?.kind === 'providePin'
                ? "Enter the PIN shown on the radio's screen. Radios without a screen use 123456 unless you changed it."
                : req?.kind === 'confirmPin'
                  ? `Confirm the radio shows ${req.pin}.`
                  : 'Allow pairing with this radio?'}
            </DialogDescription>
          </DialogHeader>
          {req?.kind === 'providePin' && (
            <div className="space-y-1.5">
              <Label htmlFor="pair-pin">PIN</Label>
              <Input
                id="pair-pin"
                autoFocus
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                className="font-mono tracking-widest"
              />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => reply(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={req?.kind === 'providePin' && pin.length !== 6}>
              Pair
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
