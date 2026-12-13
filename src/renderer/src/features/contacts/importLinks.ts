import { toast } from 'sonner'
import { fromHex } from '@/lib/meshcore/bytes'
import { refreshContacts, requireClient, contactConv } from '@/lib/session'
import { parseMeshUri } from '@/lib/uri'
import { addChannel } from '../channels/ChannelDialog'
import { useUi } from '@/store/ui'
import { useMesh } from '@/store/mesh'

/** Add a contact from a meshcore://contact link. The radio needs a path later; it learns one from the contact's adverts. */
export async function addContactFromLink(name: string, publicKey: Uint8Array, type: number) {
  const client = requireClient()
  await client.addOrUpdateContact({
    publicKey,
    type,
    flags: 0,
    outPathLen: 0xff,
    outPath: new Uint8Array(64),
    name,
    lastAdvert: 0,
    lat: 0,
    lon: 0,
    lastMod: 0,
  })
  await refreshContacts()
}

/** Import a contact from the hex advert produced by "Export contact". */
export async function importAdvertHex(hex: string) {
  const bytes = fromHex(hex.trim().replace(/^meshcore:\/\/?/, ''))
  await requireClient().importContact(bytes)
  await refreshContacts()
}

export async function handleDeepLink(url: string) {
  const parsed = parseMeshUri(url)
  if (!parsed) throw new Error('Unrecognised meshcore:// link')
  if (!useMesh.getState().client) {
    toast.info('Connect a radio, then open the link again')
    useUi.getState().set({ connectOpen: true })
    return
  }
  if (parsed.kind === 'channel') {
    const conv = await addChannel(parsed.name, parsed.secret)
    useUi.getState().openConversation(conv)
    toast.success(`Joined ${parsed.name}`)
  } else {
    await addContactFromLink(parsed.name, parsed.publicKey, parsed.type)
    toast.success(`Added ${parsed.name}`)
    useUi.getState().openConversation(contactConv(Array.from(parsed.publicKey, (b) => b.toString(16).padStart(2, '0')).join('')))
  }
}
