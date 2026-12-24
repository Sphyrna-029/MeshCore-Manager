import { useEffect, useState } from 'react'
import { Copy, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { EmojiInput } from '@/components/EmojiField'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { QrCode } from '@/components/QrCode'
import { hashtagChannelSecret, PUBLIC_SECRET, randomBytes } from '@/lib/meshcore/crypto'
import { bytesEqual, toHex, utf8 } from '@/lib/meshcore/bytes'
import type { ChannelInfo } from '@/lib/meshcore/types'
import { channelConv, errorText, isEmptyChannel, refreshChannels, requireClient } from '@/lib/session'
import { channelUri, parseMeshUri } from '@/lib/uri'
import { useMesh } from '@/store/mesh'
import { useUi } from '@/store/ui'

export async function addChannel(name: string, secret: Uint8Array): Promise<string> {
  const client = requireClient()
  const channels = useMesh.getState().channels
  const existing = channels.find((c) => !isEmptyChannel(c) && bytesEqual(c.secret, secret))
  if (existing) return channelConv(existing.secret)
  const max = useMesh.getState().deviceInfo?.maxChannels ?? channels.length
  let idx = channels.findIndex(isEmptyChannel)
  if (idx === -1) idx = channels.length < max ? channels.length : -1
  if (idx === -1) throw new Error(`All ${max} channel slots on this radio are in use. Remove one first.`)
  await client.setChannel(idx, name, secret)
  await refreshChannels()
  return channelConv(secret)
}

export function ChannelDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [tab, setTab] = useState('hashtag')
  const [tag, setTag] = useState('')
  const [privName, setPrivName] = useState('')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setTag('')
      setPrivName('')
      setLink('')
    }
  }, [open])

  async function submit() {
    setBusy(true)
    try {
      let name: string
      let secret: Uint8Array
      if (tab === 'hashtag') {
        name = tag.startsWith('#') ? tag : `#${tag}`
        secret = hashtagChannelSecret(name)
      } else if (tab === 'private') {
        name = privName.trim()
        secret = randomBytes(16)
      } else if (tab === 'link') {
        const parsed = parseMeshUri(link)
        if (!parsed || parsed.kind !== 'channel') throw new Error('That is not a meshcore://channel link')
        name = parsed.name
        secret = parsed.secret
      } else {
        name = 'Public'
        secret = PUBLIC_SECRET
      }
      if (utf8(name).length > 31) throw new Error('Channel names are limited to 31 bytes')
      const conv = await addChannel(name, secret)
      useUi.getState().openConversation(conv)
      onOpenChange(false)
      toast.success(`Joined ${name}`)
    } catch (e) {
      toast.error('Could not add channel', { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  const valid =
    tab === 'hashtag' ? tag.replace(/^#/, '').trim().length > 0 : tab === 'private' ? privName.trim().length > 0 : tab === 'link' ? link.trim().length > 0 : true

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add channel</DialogTitle>
            <DialogDescription>Channels are group chats. Everyone with the key can read them.</DialogDescription>
          </DialogHeader>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="hashtag">Hashtag</TabsTrigger>
              <TabsTrigger value="private">Private</TabsTrigger>
              <TabsTrigger value="link">From link</TabsTrigger>
              <TabsTrigger value="public">Public</TabsTrigger>
            </TabsList>
            <TabsContent value="hashtag" className="space-y-1.5 pt-3">
              <Label htmlFor="ch-tag">Channel name</Label>
              <Input id="ch-tag" autoFocus value={tag} onChange={(e) => setTag(e.target.value.replace(/\s/g, ''))} placeholder="#hiking" />
              <p className="text-xs text-muted-foreground">
                The key comes from the name, so anyone who types the same name joins. Names are case-sensitive. Not private.
              </p>
            </TabsContent>
            <TabsContent value="private" className="space-y-1.5 pt-3">
              <Label htmlFor="ch-name">Channel name</Label>
              <EmojiInput id="ch-name" value={privName} onChange={(e) => setPrivName(e.target.value)} placeholder="Family" />
              <p className="text-xs text-muted-foreground">A random key is generated. Share it with a QR code or link afterwards.</p>
            </TabsContent>
            <TabsContent value="link" className="space-y-1.5 pt-3">
              <Label htmlFor="ch-link">Channel link</Label>
              <Input id="ch-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="meshcore://channel/add?name=…&secret=…" />
            </TabsContent>
            <TabsContent value="public" className="pt-3">
              <p className="text-sm text-muted-foreground">Re-add the built-in Public channel that every MeshCore radio shares.</p>
            </TabsContent>
          </Tabs>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Add channel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ShareChannelDialog({ channel, onOpenChange }: { channel: ChannelInfo | null; onOpenChange: (o: boolean) => void }) {
  const uri = channel ? channelUri(channel.name, channel.secret) : ''
  return (
    <Dialog open={!!channel} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Share {channel?.name}</DialogTitle>
          <DialogDescription>Scan with the MeshCore app, or send the link. Anyone with it can read this channel.</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center">
          <QrCode value={uri} />
        </div>
        <div className="space-y-1.5">
          <Label>Secret key</Label>
          <div className="flex gap-2">
            <Input readOnly value={channel ? toHex(channel.secret) : ''} className="font-mono text-xs" />
            <Button
              size="icon"
              variant="outline"
              aria-label="Copy link"
              onClick={() => {
                void navigator.clipboard.writeText(uri)
                toast.success('Channel link copied')
              }}
            >
              <Copy className="size-4" />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function RenameChannelDialog({ channel, onOpenChange }: { channel: ChannelInfo | null; onOpenChange: (o: boolean) => void }) {
  const [name, setName] = useState('')
  useEffect(() => setName(channel?.name ?? ''), [channel])
  return (
    <Dialog open={!!channel} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!channel) return
            try {
              await requireClient().setChannel(channel.index, name.trim(), channel.secret)
              await refreshChannels()
              onOpenChange(false)
            } catch (err) {
              toast.error('Rename failed', { description: errorText(err) })
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename channel</DialogTitle>
            <DialogDescription>Only changes the name on this radio. The key stays the same.</DialogDescription>
          </DialogHeader>
          <EmojiInput autoFocus aria-label="Channel name" value={name} onChange={(e) => setName(e.target.value)} />
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || utf8(name.trim()).length > 31}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
