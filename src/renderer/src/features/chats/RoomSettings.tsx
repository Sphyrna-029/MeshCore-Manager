import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, Loader2, Plus, RotateCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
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
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { toHex } from '@/lib/meshcore/bytes'
import { AdvType } from '@/lib/meshcore/constants'
import type { Contact } from '@/lib/meshcore/types'
import { askRoomFeatures, savedPassword, updateSavedPassword } from '@/lib/remote'
import { listRoomUsers, readRoomPassword, readRoomSettings, removeRoomUser, saveRoomSettings, setAdminPassword, setRoomPassword, setRoomUser } from '@/lib/roomPage'
import {
  changedSettings,
  GAP_MAX,
  notePageLimits,
  PACKET_SIZE_MAX,
  PACKET_SIZE_MIN,
  RATE_MAX,
  ROLE_HINT,
  ROLE_LABEL,
  settingProblem,
  TRIES_MAX,
  type ListedRole,
  type RoomSettings as Settings,
  type RoomSettingValues,
  type RoomUser,
  type RoomUserList,
  type Who,
} from '@/lib/roomSettings'
import { errorText } from '@/lib/session'
import { cn } from '@/lib/utils'
import { chunkBodyMax } from '@/lib/webpage'
import { useMesh } from '@/store/mesh'
import { contactName, useNotes } from '@/store/notes'

type Load<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed'; error: string }

const LISTED_ROLES: ListedRole[] = ['admin', 'member', 'read', 'blocked']
/** Who comes first in the list: those on it by role, then those logged in with the password, then guests. */
const ORDER = (u: RoomUser) => (u.listed ? LISTED_ROLES.indexOf(u.role as ListedRole) : u.role === 'guest' ? 5 : 4)

const values = (s: Settings): RoomSettingValues => ({
  pages: s.pages,
  forum: s.forum,
  chat: s.chat,
  chunks: s.chunks,
  size: s.size,
  tries: s.tries,
  gap: s.gap,
  rate: s.rate,
  ...(s.mailbox && { mailbox: s.mailbox }),
})

interface Confirm {
  title: string
  body: ReactNode
  action: string
  run: () => Promise<void>
}

/**
 * A web room's settings, for its admin: who may read without the password, the room and admin passwords, the room's
 * list of users, and how big pages are and how they are sent. Everything goes over console commands, one at a time,
 * so it works from anywhere on the mesh.
 */
export function RoomSettings({ contact, onClose }: { contact: Contact; onClose: () => void }) {
  const keyHex = toHex(contact.publicKey)
  const [settings, setSettings] = useState<Load<Settings | null>>({ state: 'loading' })
  const [draft, setDraft] = useState<RoomSettingValues | null>(null)
  const [users, setUsers] = useState<Load<RoomUserList>>({ state: 'loading' })
  const [roomPw, setRoomPw] = useState<Load<string>>({ state: 'loading' })
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)

  // In turn: the room answers one console command at a time.
  useEffect(() => {
    let live = true
    setSettings({ state: 'loading' })
    setUsers({ state: 'loading' })
    setRoomPw({ state: 'loading' })
    void (async () => {
      let modern = true
      try {
        const s = await readRoomSettings(keyHex)
        if (!live) return
        modern = !!s
        setSettings({ state: 'ready', value: s })
        setDraft(s && values(s))
      } catch (e) {
        if (live) setSettings({ state: 'failed', error: errorText(e) })
      }
      if (modern) await loadUsers(() => live)
      else if (live) setUsers({ state: 'failed', error: "This room's firmware has no list of users." })
      try {
        const pw = await readRoomPassword(keyHex)
        if (live) setRoomPw({ state: 'ready', value: pw })
      } catch (e) {
        if (live) setRoomPw({ state: 'failed', error: errorText(e) })
      }
    })()
    return () => {
      live = false
    }
    // loadUsers only reads keyHex.
  }, [keyHex, reload])

  async function loadUsers(live: () => boolean = () => true) {
    try {
      const list = await listRoomUsers(keyHex)
      if (live()) setUsers({ state: 'ready', value: list })
    } catch (e) {
      if (live()) setUsers({ state: 'failed', error: errorText(e) })
    }
  }

  const saved = settings.state === 'ready' && settings.value ? settings.value : null
  const change = saved && draft ? changedSettings(values(saved), draft) : {}
  const changes = Object.keys(change).length
  const problem = draft && saved ? (['chunks', 'size', 'tries', 'gap', 'rate'] as const).find((k) => settingProblem(k, draft[k], saved.maxChunks)) : undefined

  async function save() {
    if (!saved || !draft || !changes) return
    setSaving(true)
    try {
      await saveRoomSettings(keyHex, change)
      setSettings({ state: 'ready', value: { ...saved, ...draft } })
      notePageLimits(keyHex, draft)
      toast.success('Settings saved')
      void askRoomFeatures(contact)  // so the tabs here follow what was turned on or off
    } catch (e) {
      toast.error("The room didn't take the settings", { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  const set = <K extends keyof RoomSettingValues>(k: K, v: RoomSettingValues[K]) => setDraft((d) => d && { ...d, [k]: v })

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
        <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={onClose}>
          <ArrowLeft className="size-4" /> Pages
        </Button>
        <h1 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold">Room settings</h1>
        <Button size="icon" variant="ghost" className="size-8" aria-label="Load again" title="Load the settings again" onClick={() => setReload((n) => n + 1)}>
          <RotateCw className={cn('size-4', (settings.state === 'loading' || users.state === 'loading') && 'animate-spin [animation-duration:2s]')} />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-10 px-4 py-6 md:px-6">
          {settings.state === 'loading' && <Waiting>Asking the room for its settings…</Waiting>}
          {settings.state === 'failed' && <Failed error={settings.error} onRetry={() => setReload((n) => n + 1)} />}
          {settings.state === 'ready' && !settings.value && (
            <p className="text-sm text-muted-foreground">
              This room's firmware has no settings: it lets guests read when <span className="font-mono">allow.read.only</span> is on, and keeps 3 full packets a
              page. Update its firmware to manage it from here.
            </p>
          )}

          {saved && draft && (
            <>
              <Section
                title="Features"
                description="Turn each part of the room off, or choose who can read it. Members know the room password or are on the list of users. Anyone else in range can log in as a guest and read what's open to anyone, but can't post."
              >
                <Row label="Pages" hint="The home page, the wiki and the rest. Off, only admins see them.">
                  <WhoToggle label="Pages" value={draft.pages} onChange={(v) => set('pages', v)} />
                </Row>
                <Row label="Forum" hint="Posting always takes the password. Off, only admins see it.">
                  <WhoToggle label="Forum" value={draft.forum} onChange={(v) => set('forum', v)} />
                </Row>
                <Row label="Chat" hint="Sent to everyone logged in as it comes. Off, the room takes none and sends none.">
                  <WhoToggle label="Chat" value={draft.chat} onChange={(v) => set('chat', v)} />
                </Row>
                {draft.mailbox && (
                  <Row label="Mail" hint="Members leave messages for people who aren't around. Off, the room takes no new mail but still gives out what it has.">
                    <OnOffToggle label="Mail" value={draft.mailbox} onChange={(v) => set('mailbox', v)} />
                  </Row>
                )}
                {draft.pages !== 'anyone' && draft.forum !== 'anyone' && draft.chat !== 'anyone' && (
                  <p className="text-xs text-muted-foreground">With nothing open to anyone, guests can't log in at all.</p>
                )}
              </Section>

              <Section title="Pages" description="How big a page can be, and how the room sends it. Pages already on the room keep their size until you edit them.">
                <Row label="Packets per page" hint={`A page holds up to ${draft.chunks * chunkBodyMax('/', draft.size)} bytes. More packets take longer to load.`}>
                  <Select value={String(draft.chunks)} onValueChange={(v) => set('chunks', Number(v))}>
                    <SelectTrigger className="w-24" aria-label="Packets per page">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: saved.maxChunks }, (_, i) => (
                        <SelectItem key={i} value={String(i + 1)}>
                          {i + 1}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>
                <Row label="Packet size" hint="Smaller packets get through noise more easily, but a page needs more of them.">
                  <Slider
                    className="w-40"
                    aria-label="Packet size"
                    min={PACKET_SIZE_MIN}
                    max={PACKET_SIZE_MAX}
                    step={5}
                    value={[draft.size]}
                    onValueChange={([v]) => set('size', v)}
                  />
                  <span className="w-20 text-right text-sm tabular-nums">{draft.size} bytes</span>
                </Row>
                <Row label="Tries per packet" hint="Sends of each packet before the room gives up on a reader.">
                  <Select value={String(draft.tries)} onValueChange={(v) => set('tries', Number(v))}>
                    <SelectTrigger className="w-24" aria-label="Tries per packet">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: TRIES_MAX }, (_, i) => (
                        <SelectItem key={i} value={String(i + 1)}>
                          {i + 1}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>
                <Row label="Gap between packets" hint="A longer gap leaves more airtime for everyone else.">
                  <Slider className="w-40" aria-label="Gap between packets" min={0} max={GAP_MAX} step={100} value={[draft.gap]} onValueChange={([v]) => set('gap', v)} />
                  <span className="w-20 text-right text-sm tabular-nums">{(draft.gap / 1000).toFixed(1)} s</span>
                </Row>
                <p className="text-xs text-muted-foreground">
                  {saved.stored} of {saved.maxPages} pages stored
                  {saved.flash && ` · ${saved.flash.used} of ${saved.flash.total} KB of flash used`}. Forum pages are built by the room and always use 3 full
                  packets.
                </p>
              </Section>

              <Section title={saved.mail === undefined ? 'Forum' : 'Forum and mail'}>
                <Row
                  label={saved.mail === undefined ? 'Posts an hour' : 'Posts and mail an hour'}
                  htmlFor="room-rate"
                  hint={`For each member, up to ${RATE_MAX}. 0 for no limit. Admins have none.`}
                >
                  <Input
                    id="room-rate"
                    type="number"
                    min={0}
                    max={RATE_MAX}
                    className="w-24"
                    value={Number.isNaN(draft.rate) ? '' : draft.rate}
                    aria-invalid={!!settingProblem('rate', draft.rate, saved.maxChunks)}
                    onChange={(e) => set('rate', e.target.value === '' ? NaN : Number(e.target.value))}
                  />
                </Row>
                {saved.mail !== undefined && (
                  <p className="text-xs text-muted-foreground">
                    {saved.mail === 0 ? 'No mail' : saved.mail === 1 ? '1 message' : `${saved.mail} messages`} waiting in the mailbox. The room keeps
                    each until its person logs in, for 7 days at most. You can see how many, not what they say.
                  </p>
                )}
              </Section>
            </>
          )}

          <Passwords contact={contact} keyHex={keyHex} roomPw={roomPw} onRoomPw={(pw) => setRoomPw({ state: 'ready', value: pw })} onUsersChanged={() => void loadUsers()} setConfirm={setConfirm} />

          <Users
            keyHex={keyHex}
            users={users}
            onPatch={(f) => setUsers((u) => (u.state === 'ready' ? { state: 'ready', value: f(u.value) } : u))}
            onChanged={() => void loadUsers()}
            setConfirm={setConfirm}
          />
        </div>
      </div>

      {changes > 0 && (
        <div className="flex shrink-0 items-center gap-2 border-t bg-background px-4 py-2.5">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {problem ? <span className="text-destructive">Posts an hour is 0 to {RATE_MAX}.</span> : `${changes} ${changes === 1 ? 'change' : 'changes'} not saved`}
          </p>
          <Button variant="outline" disabled={saving} onClick={() => saved && setDraft(values(saved))}>
            Discard
          </Button>
          <Button disabled={saving || !!problem} onClick={() => void save()}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Save
          </Button>
        </div>
      )}

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>{confirm?.body}</div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const c = confirm
                setConfirm(null)
                void c?.run()
              }}
            >
              {confirm?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function Passwords({
  contact,
  keyHex,
  roomPw,
  onRoomPw,
  onUsersChanged,
  setConfirm,
}: {
  contact: Contact
  keyHex: string
  roomPw: Load<string>
  onRoomPw: (pw: string) => void
  onUsersChanged: () => void
  setConfirm: (c: Confirm) => void
}) {
  const [room, setRoom] = useState('')
  const [admin, setAdmin] = useState('')
  const [busy, setBusy] = useState<'room' | 'admin' | null>(null)
  const current = roomPw.state === 'ready' ? roomPw.value : null
  useEffect(() => {
    if (current !== null) setRoom(current)
  }, [current])

  async function saveRoom() {
    setBusy('room')
    try {
      await setRoomPassword(keyHex, room)
      onRoomPw(room)
      onUsersChanged()
      toast.success('Room password changed', { description: 'Everyone who logged in with the old one is logged out.' })
    } catch (e) {
      toast.error("The room didn't change its password", { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  async function saveAdmin() {
    setBusy('admin')
    try {
      const before = await savedPassword(contact)
      await setAdminPassword(keyHex, admin)
      // The password remembered here was the admin one if it isn't the room password.
      if (before !== undefined && before !== current) await updateSavedPassword(contact, admin)
      setAdmin('')
      toast.success('Admin password changed')
    } catch (e) {
      toast.error("The room didn't change its password", { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Section title="Passwords">
      <Row
        label="Room password"
        htmlFor="room-pw"
        hint="Members log in with it. Changing it logs out everyone who used the old one; people on the list of users stay."
      >
        {roomPw.state === 'loading' ? (
          <Waiting>Asking…</Waiting>
        ) : roomPw.state === 'failed' ? (
          <span className="text-sm text-destructive">{roomPw.error}</span>
        ) : (
          <>
            <Input id="room-pw" className="w-40 font-mono" maxLength={15} value={room} onChange={(e) => setRoom(e.target.value.replace(/\s/g, ''))} placeholder="None" />
            <Button
              variant="outline"
              disabled={busy !== null || room === current}
              onClick={() =>
                room
                  ? void saveRoom()
                  : setConfirm({
                      title: 'Take the room password away?',
                      body: 'With no password, anyone in range logs in as a member and can post.',
                      action: 'Take it away',
                      run: saveRoom,
                    })
              }
            >
              {busy === 'room' && <Loader2 className="size-4 animate-spin" />}
              Save
            </Button>
          </>
        )}
      </Row>
      <Row label="Admin password" htmlFor="admin-pw" hint="Admins on the list of users stay admins, whatever the password.">
        <Input id="admin-pw" type="password" className="w-40" maxLength={15} value={admin} onChange={(e) => setAdmin(e.target.value.replace(/\s/g, ''))} placeholder="New password" />
        <Button
          variant="outline"
          disabled={busy !== null || !admin || admin === current}
          title={admin && admin === current ? 'It has to differ from the room password' : undefined}
          onClick={() =>
            setConfirm({
              title: 'Change the admin password?',
              body: "Anyone who logs in with the old one won't be an admin any more, unless they're on the list of users as one.",
              action: 'Change it',
              run: saveAdmin,
            })
          }
        >
          {busy === 'admin' && <Loader2 className="size-4 animate-spin" />}
          Change
        </Button>
      </Row>
    </Section>
  )
}

function Users({
  keyHex,
  users,
  onPatch,
  onChanged,
  setConfirm,
}: {
  keyHex: string
  users: Load<RoomUserList>
  /** Shows what the room just did, before the list comes again. */
  onPatch: (f: (list: RoomUserList) => RoomUserList) => void
  onChanged: () => void
  setConfirm: (c: Confirm) => void
}) {
  const contacts = useMesh((s) => s.contacts)
  const self = useMesh((s) => s.selfInfo?.publicKey)
  const notes = useNotes((s) => s.notes)
  const [busy, setBusy] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const me = self ? toHex(self).slice(0, 8) : ''

  /** Contacts by the first 4 bytes of their key, for names. */
  const byPrefix = useMemo(() => {
    const m = new Map<string, Contact>()
    for (const [hex, c] of Object.entries(contacts)) m.set(hex.slice(0, 8), c)
    return m
  }, [contacts])
  const nameOf = (key: string) => (key === me ? 'You' : byPrefix.get(key) ? contactName(byPrefix.get(key)!, notes) : null)

  async function act(key: string, what: () => Promise<void>, done: string, patch: (list: RoomUserList) => RoomUserList) {
    setBusy(key)
    try {
      await what()
      toast.success(done)
      onPatch(patch)
      onChanged()
    } catch (e) {
      toast.error("The room didn't do that", { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  const list = users.state === 'ready' ? [...users.value.users].sort((a, b) => ORDER(a) - ORDER(b)) : []
  const listed = new Set(list.filter((u) => u.listed).map((u) => u.key))

  return (
    <Section
      title="Users"
      description="People on the list get in by their key, with or without the password. Others here logged in with the password or as guests: the room forgets them when it restarts."
      action={
        users.state === 'ready' && (
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setAdding(true)} disabled={users.value.count >= users.value.max && !list.some((u) => !u.listed)}>
            <Plus className="size-3.5" /> Add
          </Button>
        )
      }
    >
      {users.state === 'loading' && <Waiting>Asking the room who it knows…</Waiting>}
      {users.state === 'failed' && <p className="text-sm text-destructive">{users.error}</p>}
      {users.state === 'ready' && (
        <>
          <ul className="divide-y rounded-md border">
            {list.map((u) => {
              const name = nameOf(u.key)
              const mine = u.key === me
              return (
                <li key={u.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className={cn('truncate text-sm', !name && 'text-muted-foreground')}>{name ?? 'Not in your contacts'}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {u.key}
                      <span className="font-sans">
                        {' · '}
                        {u.seenMinutes === null ? 'not seen since the room started' : u.seenMinutes < 1 ? 'here now' : `seen ${ago(u.seenMinutes)}`}
                      </span>
                    </p>
                  </div>
                  {busy === u.key && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                  <Select
                    value={u.listed ? u.role : ''}
                    disabled={mine || busy !== null}
                    onValueChange={(role) =>
                      void act(u.key, () => setRoomUser(keyHex, role as ListedRole, u.key), `${name ?? u.key} is ${ROLE_LABEL[role as ListedRole].toLowerCase()}`, (l) =>
                        withUser(l, { ...u, role: role as ListedRole, listed: true, ...(role === 'blocked' && { seenMinutes: null }) }),
                      )
                    }
                  >
                    <SelectTrigger size="sm" className="w-44" aria-label={`Role of ${name ?? u.key}`} title={mine ? "You can't change your own role here" : undefined}>
                      <SelectValue placeholder={u.role === 'guest' ? 'Guest' : 'Password login'}>{u.listed ? ROLE_LABEL[u.role] : null}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {LISTED_ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          <span>{ROLE_LABEL[r]}</span>
                          <span className="ml-1 text-xs text-muted-foreground">{ROLE_HINT[r]}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="ghost"
                    className={cn('size-8', !u.listed && 'invisible')}
                    aria-label={`Take ${name ?? u.key} off the list`}
                    title={mine ? "You can't take yourself off the list here" : 'Take off the list'}
                    disabled={mine || busy !== null || !u.listed}
                    onClick={() =>
                      setConfirm({
                        title: `Take ${name ?? u.key} off the list?`,
                        body:
                          u.role === 'blocked'
                            ? "They're no longer blocked: they can log in with the password again."
                            : 'They are logged out, and need the room password to log in again.',
                        action: 'Take off',
                        run: () =>
                          act(u.key, () => removeRoomUser(keyHex, u.key), `${name ?? u.key} is off the list`, (l) => ({
                            ...l,
                            count: l.count - 1,
                            users: l.users.filter((x) => x.key !== u.key),
                          })),
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              )
            })}
            {!list.length && <li className="px-3 py-2.5 text-sm text-muted-foreground">No one yet.</li>}
          </ul>
          <p className="text-xs text-muted-foreground">
            The room has places for {users.value.max}, and {users.value.count} are taken. People logged in with the password give up their place when the room
            needs it; people on the list never do.
          </p>
          <AddUserDialog
            open={adding}
            onOpenChange={setAdding}
            listed={listed}
            me={me}
            onAdd={(role, key, label) =>
              act(key.slice(0, 8), () => setRoomUser(keyHex, role, key), `${label} is on the list as ${ROLE_LABEL[role].toLowerCase()}`, (l) =>
                withUser(l, { key: key.slice(0, 8), role, listed: true, seenMinutes: null }),
              )
            }
          />
        </>
      )}
    </Section>
  )
}

/** The list with this user in it as given: in their place, or added at the end. */
function withUser(list: RoomUserList, user: RoomUser): RoomUserList {
  const known = list.users.some((x) => x.key === user.key)
  return {
    ...list,
    count: known ? list.count : list.count + 1,
    users: known ? list.users.map((x) => (x.key === user.key ? user : x)) : [...list.users, user],
  }
}

function AddUserDialog({
  open,
  onOpenChange,
  listed,
  me,
  onAdd,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** Key prefixes already on the list. */
  listed: Set<string>
  me: string
  onAdd: (role: ListedRole, key: string, label: string) => Promise<void>
}) {
  const contacts = useMesh((s) => s.contacts)
  const notes = useNotes((s) => s.notes)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<{ key: string; label: string } | null>(null)
  const [role, setRole] = useState<ListedRole>('member')
  useEffect(() => {
    if (open) {
      setQuery('')
      setPicked(null)
      setRole('member')
    }
  }, [open])

  const typedKey = /^[0-9a-f]{64}$/i.test(query.trim()) ? query.trim().toLowerCase() : null
  const people = useMemo(() => {
    const q = query.trim().toLowerCase()
    return Object.entries(contacts)
      .filter(([hex, c]) => c.type === AdvType.Chat && !listed.has(hex.slice(0, 8)) && hex.slice(0, 8) !== me)
      .map(([hex, c]) => ({ key: hex, label: contactName(c, notes) }))
      .filter((p) => !q || p.label.toLowerCase().includes(q) || p.key.startsWith(q))
      .sort((a, b) => a.label.localeCompare(b.label))
      .slice(0, 50)
  }, [contacts, notes, listed, me, query])
  const target = picked ?? (typedKey ? { key: typedKey, label: typedKey.slice(0, 8) } : null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a user</DialogTitle>
          <DialogDescription>Pick someone from your contacts, or paste their public key. They get in by their key, without the password.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPicked(null)
            }}
            placeholder="Search contacts, or paste a key (64 hex digits)"
            aria-label="Search contacts or paste a key"
          />
          {!typedKey && (
            <ul className="max-h-56 overflow-y-auto rounded-md border" role="listbox" aria-label="Contacts">
              {people.map((p) => (
                <li key={p.key}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={picked?.key === p.key}
                    className={cn('flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted', picked?.key === p.key && 'bg-muted')}
                    onClick={() => setPicked(p)}
                  >
                    <span className="truncate">{p.label}</span>
                    <span className="font-mono text-xs text-muted-foreground">{p.key.slice(0, 8)}</span>
                  </button>
                </li>
              ))}
              {!people.length && <li className="px-3 py-2 text-sm text-muted-foreground">No contacts to add{query ? ' by that name' : ''}.</li>}
            </ul>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="add-user-role">Role</Label>
            <Select value={role} onValueChange={(v) => setRole(v as ListedRole)}>
              <SelectTrigger id="add-user-role" className="w-full">
                <SelectValue>{ROLE_LABEL[role]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {LISTED_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    <span>{ROLE_LABEL[r]}</span>
                    <span className="ml-1 text-xs text-muted-foreground">{ROLE_HINT[r]}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!target}
            onClick={() => {
              if (!target) return
              onOpenChange(false)
              void onAdd(role, target.key, target.label)
            }}
          >
            Add {target ? target.label : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function WhoToggle({ label, value, onChange }: { label: string; value: Who; onChange: (v: Who) => void }) {
  return (
    <Choice
      label={`${label}: on, and who can read`}
      value={value}
      onChange={onChange}
      options={[
        ['off', 'Off'],
        ['members', 'Members only'],
        ['anyone', 'Anyone'],
      ]}
    />
  )
}

function OnOffToggle({ label, value, onChange }: { label: string; value: 'on' | 'off'; onChange: (v: 'on' | 'off') => void }) {
  return (
    <Choice
      label={label}
      value={value}
      onChange={onChange}
      options={[
        ['off', 'Off'],
        ['on', 'On'],
      ]}
    />
  )
}

function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex shrink-0 rounded-md bg-muted p-0.5" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <Button
          key={v}
          size="sm"
          variant="ghost"
          aria-pressed={value === v}
          className={cn('h-7 px-2.5 text-xs', value === v && 'bg-background shadow-sm hover:bg-background')}
          onClick={() => onChange(v)}
        >
          {text}
        </Button>
      ))}
    </div>
  )
}

function Section({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** A label with its controls. On a phone the controls go under the label. */
function Row({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:gap-6">
      <div className="min-w-0 sm:pt-1.5">
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2 sm:shrink-0 sm:flex-nowrap">{children}</div>
    </div>
  )
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-3.5 animate-spin" /> {children}
    </p>
  )
}

function Failed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      {error}
      <Button size="sm" variant="outline" className="h-7" onClick={onRetry}>
        Try again
      </Button>
    </p>
  )
}

function ago(minutes: number): string {
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`
  return `${Math.round(minutes / 60 / 24)} d ago`
}
