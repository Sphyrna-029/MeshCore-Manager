import { toast } from 'sonner'
import { toHex } from '@/lib/meshcore/bytes'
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

/** Adds a node the radio heard advertising but didn't store, with the route and location it was heard with. */
export async function addHeardContact(key: string) {
  const d = useMesh.getState().discovered[key]
  if (!d) throw new Error('That node is no longer in the heard list.')
  await requireClient().addOrUpdateContact(d.contact)
  const { [key]: _gone, ...rest } = useMesh.getState().discovered
  useMesh.getState().set({ discovered: rest })
  await refreshContacts()
  return d.contact
}

/**
 * Import a signed advert, as "Copy signed advert" exports it. The radio treats an imported advert like one it heard, so
 * with auto-add off it would only list the node as discovered. Storing the contact first makes the import update it
 * instead; its advert time is left at 0 so the radio doesn't take the import for a replay.
 */
export async function importAdvert(a: { bytes: Uint8Array; publicKey: Uint8Array; name: string; type: number; lat?: number; lon?: number }) {
  const client = requireClient()
  await client.addOrUpdateContact({
    publicKey: a.publicKey,
    type: a.type,
    flags: 0,
    outPathLen: 0xff,
    outPath: new Uint8Array(64),
    name: a.name,
    lastAdvert: 0,
    lat: a.lat ?? 0,
    lon: a.lon ?? 0,
    lastMod: 0,
  })
  await client.importContact(a.bytes)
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
    const key = toHex(parsed.publicKey)
    // Adding it again would forget the route the radio has learned, so a contact you already have just opens.
    if (useMesh.getState().contacts[key]) toast(`${parsed.name} is already in your contacts`)
    else {
      await addContactFromLink(parsed.name, parsed.publicKey, parsed.type)
      toast.success(`Added ${parsed.name}`)
    }
    useUi.getState().openConversation(contactConv(key))
  }
}
