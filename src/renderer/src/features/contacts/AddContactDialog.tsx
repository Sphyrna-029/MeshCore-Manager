import { useMemo, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { NodeIcon } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { readContactInput } from '@/lib/contactInput'
import { toHex } from '@/lib/meshcore/bytes'
import { AdvType, AdvTypeName } from '@/lib/meshcore/constants'
import { errorText, refreshContacts, requireClient } from '@/lib/session'
import { useMesh } from '@/store/mesh'
import { displayName } from '@/store/notes'
import { useUi } from '@/store/ui'
import { addChannel } from '../channels/ChannelDialog'
import { addContactFromLink, importAdvert } from './importLinks'

const TYPES = [AdvType.Chat, AdvType.Repeater, AdvType.Room, AdvType.Sensor]
/** Contact names are stored in 32 bytes on the radio, with a terminating zero. */
const NAME_MAX = 31

const shortKey = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-4)}`

export function AddContactDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [value, setValue] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState<number>(AdvType.Chat)
  const [busy, setBusy] = useState(false)
  const online = useMesh((s) => s.status === 'connected')
  const contacts = useMesh((s) => s.contacts)
  const discovered = useMesh((s) => s.discovered)
  const selfKey = useMesh((s) => (s.selfInfo ? toHex(s.selfInfo.publicKey) : ''))

  const input = useMemo(() => readContactInput(value), [value])
  const keyHex = 'publicKey' in input ? toHex(input.publicKey) : ''
  const existing = keyHex ? contacts[keyHex] : undefined
  const heard = keyHex ? discovered[keyHex]?.contact : undefined
  const isSelf = !!keyHex && keyHex === selfKey
  // What a bare key would be added as: what the node advertised if it has been heard, else what you enter.
  const keyName = (heard?.name ?? name.trim()) || keyHex.slice(0, 8)

  const problem =
    input.kind === 'invalid'
      ? input.reason
      : isSelf
        ? "That's this radio's own key."
        : existing
          ? `Already in your contacts as ${displayName(keyHex, existing.name)}.`
          : null
  const ready = input.kind !== 'empty' && !problem

  function close(next: boolean) {
    if (busy) return
    if (!next) {
      setValue('')
      setName('')
      setType(AdvType.Chat)
    }
    onOpenChange(next)
  }

  /** Close and show the new contact's details. */
  function done(key: string, label: string) {
    toast.success(`Added ${label}`)
    close(false)
    useUi.getState().set({ view: 'contacts', detailKey: key })
  }

  async function submit() {
    if (!ready) return
    setBusy(true)
    try {
      if (input.kind === 'channel') {
        const conv = await addChannel(input.name, input.secret)
        toast.success(`Joined ${input.name}`)
        close(false)
        useUi.getState().openConversation(conv)
        return
      }
      if (heard) {
        // Heard on the mesh: add it as heard, with its route and location.
        await requireClient().addOrUpdateContact(heard)
        const { [keyHex]: _gone, ...rest } = useMesh.getState().discovered
        useMesh.getState().set({ discovered: rest })
        await refreshContacts()
        done(keyHex, heard.name)
      } else if (input.kind === 'advert') {
        await importAdvert({ ...input, name: input.name || keyHex.slice(0, 8) })
        done(keyHex, input.name || keyHex.slice(0, 8))
      } else if (input.kind === 'link') {
        await addContactFromLink(input.name, input.publicKey, input.type)
        done(keyHex, input.name)
      } else if (input.kind === 'key') {
        await addContactFromLink(keyName, input.publicKey, type)
        done(keyHex, keyName)
      }
    } catch (e) {
      toast.error(input.kind === 'channel' ? 'Could not join channel' : 'Could not add contact', { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" onEscapeKeyDown={(e) => busy && e.preventDefault()}>
        <form
          className="min-w-0 space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add contact</DialogTitle>
            <DialogDescription>
              Most contacts are added automatically when their adverts are heard. To add one by hand, paste what you were
              given.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="add-contact">Contact link, public key or signed advert</Label>
            <Textarea
              id="add-contact"
              autoFocus
              rows={3}
              spellCheck={false}
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={!!problem || undefined}
              aria-describedby="add-contact-status"
              placeholder="meshcore://contact/add?…, a 64-character key, or a hex advert"
              className="max-h-32 resize-none font-mono text-xs break-all"
            />
            <div id="add-contact-status" aria-live="polite">
              {problem ? (
                <p className="text-xs text-destructive">{problem}</p>
              ) : input.kind === 'channel' ? (
                <Preview icon={<NodeIcon type="channel" />} title={input.name} detail="Channel link. You can join it here." />
              ) : heard ? (
                <Preview icon={<NodeIcon type={heard.type} />} title={heard.name} detail={`${AdvTypeName[heard.type] ?? 'Node'} heard on the mesh · ${shortKey(keyHex)}`} />
              ) : input.kind === 'link' || input.kind === 'advert' ? (
                <Preview
                  icon={<NodeIcon type={input.type} />}
                  title={input.name || keyHex.slice(0, 8)}
                  detail={`${AdvTypeName[input.type] ?? 'Node'} · ${input.kind === 'advert' ? 'signed advert' : 'contact link'} · ${shortKey(keyHex)}`}
                />
              ) : input.kind === 'key' ? (
                <p className="text-xs text-muted-foreground">Public key {shortKey(keyHex)}. Not heard on the mesh yet.</p>
              ) : null}
            </div>
          </div>

          {input.kind === 'key' && !heard && !problem && (
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <div className="space-y-1.5">
                <Label htmlFor="add-contact-name">Name</Label>
                <Input
                  id="add-contact-name"
                  value={name}
                  maxLength={NAME_MAX}
                  placeholder={keyHex.slice(0, 8)}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="add-contact-type">Type</Label>
                <Select value={String(type)} onValueChange={(v) => setType(Number(v))}>
                  <SelectTrigger id="add-contact-type" className="w-full sm:w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TYPES.map((t) => (
                      <SelectItem key={t} value={String(t)}>
                        {AdvTypeName[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                The radio replaces the name with the node's own when it hears its advert, and learns a route then too.
              </p>
            </div>
          )}

          <DialogFooter className="items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">{!online && 'Connect the radio to add contacts.'}</p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!ready || !online || busy}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                {input.kind === 'channel' ? 'Join channel' : 'Add contact'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Preview({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-md border bg-muted px-3 py-2">
      <span className="text-muted-foreground">{icon}</span>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  )
}
