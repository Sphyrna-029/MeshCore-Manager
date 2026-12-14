import { useMemo, useState } from 'react'
import { Ban, Eraser, MapPin, NotebookPen, Plus, RefreshCw, Search, Star, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { NodeIcon } from '@/components/NodeIcon'
import { PageHeader } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AdvType, AdvTypeName, ContactFlag } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import { hopLabel, pathHashCount } from '@/lib/meshcore/path'
import { errorText, refreshContacts, requireClient } from '@/lib/session'
import type { Contact } from '@/lib/meshcore/types'
import { hasLocation, relativeTime } from '@/lib/format'
import { useMesh } from '@/store/mesh'
import { useUi } from '@/store/ui'
import { displayName, useNotes } from '@/store/notes'
import { useClashes } from '@/store/clashes'
import { otherNames } from '@/lib/prefixes'
import { cn } from '@/lib/utils'
import { ContactDetail } from './ContactDetail'
import { AddContactDialog } from './AddContactDialog'
import { CleanupDialog } from './CleanupDialog'
import { BlockedList } from './BlockedList'
import { findBlockedKey } from '@/lib/blocks'
import { useBlocks } from '@/store/blocks'

type Tab = 'all' | 'fav' | 'discovered' | 'clashes' | 'blocked'
/** Node type to list, as an AdvType number, or every type. */
type TypeFilter = 'any' | `${number}`
type Sort = 'heard' | 'fav' | 'name' | 'hops'

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'fav', label: 'Favorites' },
  { id: 'discovered', label: 'Discovered' },
  { id: 'clashes', label: 'Prefix clashes' },
  { id: 'blocked', label: 'Blocked' },
]

const TYPES: Array<{ value: TypeFilter; label: string }> = [
  { value: 'any', label: 'All types' },
  { value: `${AdvType.Chat}`, label: 'Companions' },
  { value: `${AdvType.Repeater}`, label: 'Repeaters' },
  { value: `${AdvType.Room}`, label: 'Rooms' },
  { value: `${AdvType.Sensor}`, label: 'Sensors' },
]

export function ContactsView() {
  const contacts = useMesh((s) => s.contacts)
  const discovered = useMesh((s) => s.discovered)
  const lastHeard = useMesh((s) => s.lastHeard)
  const maxContacts = useMesh((s) => s.deviceInfo?.maxContacts)
  const online = useMesh((s) => s.status === 'connected')
  const deviceKey = useMesh((s) => s.deviceKey)
  const detailKey = useUi((s) => s.detailKey)
  const setUi = useUi((s) => s.set)
  const [tab, setTab] = useState<Tab>('all')
  const [type, setType] = useState<TypeFilter>('any')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('heard')
  const [addOpen, setAddOpen] = useState(false)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const notes = useNotes((s) => s.notes)
  const clashes = useClashes()
  const blocks = useBlocks((s) => s.list)
  const show = (tab === 'clashes' && clashes.list.length === 0) || (tab === 'blocked' && blocks.length === 0) ? 'all' : tab

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const matches = (c: Contact) => {
      if (!needle) return true
      const key = toHex(c.publicKey)
      const n = notes[key]
      return [c.name, n?.nickname, n?.note].some((t) => t?.toLowerCase().includes(needle)) || key.startsWith(needle)
    }
    if (show === 'clashes') {
      // Grouped by prefix; repeaters only heard advertising are listed too.
      const all = { ...Object.fromEntries(Object.entries(discovered).map(([k, d]) => [k, d.contact])), ...contacts }
      return clashes.list.flatMap((cl) => cl.nodes.map((n) => all[n.key]).filter((c): c is Contact => !!c && matches(c)))
    }
    if (show === 'blocked') return []
    const ofType = (c: Contact) => type === 'any' || c.type === Number(type)
    const src = (
      show === 'discovered'
        ? Object.values(discovered)
            .map((d) => d.contact)
            .filter((c) => !findBlockedKey(blocks, toHex(c.publicKey)))
        : Object.values(contacts).filter((c) => show === 'all' || (c.flags & ContactFlag.Favourite) !== 0)
    ).filter(ofType)
    const heard = (k: string, adv: number) => lastHeard[k] ?? adv * 1000
    const nameOf = (c: Contact) => displayName(toHex(c.publicKey), c.name, notes)
    return src
      .filter(matches)
      .sort((a, b) => {
        if (sort === 'fav') {
          const fa = (a.flags & ContactFlag.Favourite) !== 0
          const fb = (b.flags & ContactFlag.Favourite) !== 0
          if (fa !== fb) return fa ? -1 : 1
        }
        if (sort === 'name') return nameOf(a).localeCompare(nameOf(b))
        if (sort === 'hops') {
          const ha = a.outPathLen === 0xff ? 99 : pathHashCount(a.outPathLen)
          const hb = b.outPathLen === 0xff ? 99 : pathHashCount(b.outPathLen)
          return ha - hb || nameOf(a).localeCompare(nameOf(b))
        }
        return heard(toHex(b.publicKey), b.lastAdvert) - heard(toHex(a.publicKey), a.lastAdvert)
      })
  }, [contacts, discovered, lastHeard, show, type, q, sort, notes, clashes, blocks])

  async function refresh() {
    setRefreshing(true)
    try {
      await refreshContacts()
    } catch (e) {
      toast.error('Refresh failed', { description: errorText(e) })
    } finally {
      setRefreshing(false)
    }
  }

  async function addDiscovered(key: string) {
    const d = discovered[key]
    if (!d) return
    try {
      await requireClient().addOrUpdateContact(d.contact)
      const { [key]: _gone, ...rest } = useMesh.getState().discovered
      useMesh.getState().set({ discovered: rest })
      await refreshContacts()
      toast.success(`Added ${displayName(key, d.contact.name)}`)
    } catch (e) {
      toast.error('Could not add contact', { description: errorText(e) })
    }
  }

  if (!deviceKey) {
    return <EmptyState title="No radio connected">Contacts live on the radio. Connect one to see them.</EmptyState>
  }

  const count = Object.keys(contacts).length
  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title="Contacts"
          subtitle={`${count}${maxContacts ? ` of ${maxContacts}` : ''} stored on the radio${maxContacts && count / maxContacts >= 0.9 ? ', nearly full' : ''}`}
          actions={
            <>
              {/* Labels hide on a phone; the buttons keep their names for screen readers. */}
              <Button size="sm" variant="outline" onClick={() => setCleanupOpen(true)} disabled={count === 0} aria-label="Clean up contacts">
                <Eraser className="size-4" /> <span className="hidden sm:inline">Clean up…</span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={!online || refreshing} aria-label="Refresh contacts">
                <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} /> <span className="hidden sm:inline">Refresh</span>
              </Button>
              <Button size="sm" onClick={() => setAddOpen(true)} disabled={!online} aria-label="Add contact">
                <Plus className="size-4" /> <span className="hidden sm:inline">Add contact</span>
              </Button>
            </>
          }
        />
        <div className="tab-rule flex items-center gap-3 px-4 pt-3 md:px-6">
          <div className="flex min-w-0 flex-1 gap-5 overflow-x-auto text-sm pointer-coarse:[scrollbar-width:none]" role="tablist">
            {TABS.map((t) => {
              if (t.id === 'clashes' && clashes.list.length === 0) return null
              if (t.id === 'blocked' && blocks.length === 0) return null
              const n =
                t.id === 'discovered'
                  ? Object.keys(discovered).length
                  : t.id === 'clashes'
                    ? clashes.list.length
                    : t.id === 'blocked'
                      ? blocks.length
                      : 0
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={show === t.id}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'shrink-0 border-b-2 pb-2 whitespace-nowrap transition-colors duration-150',
                    show === t.id ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.label}
                  {n > 0 && <span className="ml-1.5 text-xs text-muted-foreground">{n}</span>}
                </button>
              )
            })}
          </div>
        </div>
        {/* A phone puts the search on its own row, with the two filters sharing the next. */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 md:px-6">
          <div className="relative w-full sm:w-auto sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, notes or key" className="h-8 pl-8" />
          </div>
          <Select value={type} onValueChange={(v) => setType(v as TypeFilter)} disabled={show === 'clashes' || show === 'blocked'}>
            <SelectTrigger size="sm" className="flex-1 sm:w-36 sm:flex-none" aria-label="Node type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => setSort(v as Sort)} disabled={show === 'clashes' || show === 'blocked'}>
            <SelectTrigger size="sm" className="flex-1 sm:w-40 sm:flex-none" aria-label="Sort by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="heard">Recently heard</SelectItem>
              <SelectItem value="fav">Favorites</SelectItem>
              <SelectItem value="name">Name</SelectItem>
              <SelectItem value="hops">Fewest hops</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex-1 overflow-y-auto">
          {show === 'discovered' && list.length > 0 && (
            <p className="px-4 pb-2 text-xs text-muted-foreground md:px-6">
              Nodes heard advertising that are not in your contacts (the radio is in manual-add mode).
            </p>
          )}
          {show === 'clashes' && (
            <p className="max-w-3xl px-4 pb-2 text-xs text-muted-foreground md:px-6">
              Paths name each repeater by the first {clashes.size === 1 ? 'byte of its key, so repeaters that share it' : `${clashes.size} bytes of its key, so repeaters that share them`}{' '}
              can't be told apart in routes and traces. The map shows the likeliest one. Repeaters heard advertising but not in
              your contacts are included.
            </p>
          )}
          {show === 'blocked' ? (
            <BlockedList q={q} />
          ) : list.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              {show === 'discovered' ? 'Nothing new heard yet.' : q ? 'No matches.' : 'No contacts here.'}
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pl-4 text-left font-medium md:pl-6">Name</th>
                  {show === 'clashes' && <th className="px-3 py-2 text-left font-medium">Prefix</th>}
                  <th className="hidden px-3 py-2 text-left font-medium md:table-cell">Type</th>
                  <th className="hidden px-3 py-2 text-left font-medium md:table-cell">Route</th>
                  {/* w-px: these columns take only the room they need, leaving the rest for names. */}
                  <th className="w-px px-3 py-2 text-left font-medium whitespace-nowrap md:w-auto">Last heard</th>
                  <th className="w-px py-2 pr-4 text-right font-medium md:w-auto md:pr-6" />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => {
                  const key = toHex(c.publicKey)
                  const heard = lastHeard[key] ?? (c.lastAdvert ? c.lastAdvert * 1000 : 0)
                  const known = !!contacts[key]
                  const note = notes[key]
                  const name = displayName(key, c.name, notes)
                  const clash = clashes.byKey.get(key)
                  const blocked = blocks.length > 0 && !!findBlockedKey(blocks, key)
                  return (
                    <tr
                      key={key}
                      onClick={() => known && setUi({ detailKey: key })}
                      className={cn(
                        'border-b transition-colors duration-150',
                        known && 'cursor-pointer hover:bg-accent/60',
                        detailKey === key && 'bg-accent',
                      )}
                    >
                      <td className="max-w-0 py-2 pl-4 md:max-w-none md:pl-6">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <NodeIcon type={c.type} className="shrink-0 text-muted-foreground" />
                          <span className="truncate font-medium">{name}</span>
                          {name !== c.name && c.name && <span className="truncate text-muted-foreground">{c.name}</span>}
                          {blocked && <Ban className="size-3.5 shrink-0 text-muted-foreground" role="img" aria-label="Blocked" />}
                          {(c.flags & ContactFlag.Favourite) !== 0 && <Star className="size-3.5 shrink-0 fill-warning text-warning" aria-label="Favorite" />}
                          {hasLocation(c.lat, c.lon) && <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has location" />}
                          {note?.note && (
                            <span title={note.note.length > 200 ? `${note.note.slice(0, 200)}…` : note.note} className="shrink-0">
                              <NotebookPen className="size-3.5 text-muted-foreground" aria-label="Has notes" />
                            </span>
                          )}
                          {clash && show !== 'clashes' && (
                            <span title={`Shares path prefix ${clash.prefix} with ${otherNames(clash, key, (n) => displayName(n.key, n.name, notes))}`} className="shrink-0">
                              <TriangleAlert className="size-3.5 text-warning" aria-label={`Shares path prefix ${clash.prefix}`} />
                            </span>
                          )}
                        </div>
                      </td>
                      {show === 'clashes' && (
                        <td className="px-3 py-2 font-mono text-xs">
                          {clash?.prefix}
                          {!known && <span className="ml-2 font-sans text-muted-foreground">not a contact</span>}
                        </td>
                      )}
                      <td className="hidden px-3 py-2 text-muted-foreground md:table-cell">{AdvTypeName[c.type]}</td>
                      <td className="hidden px-3 py-2 text-muted-foreground md:table-cell">{hopLabel(c.outPathLen)}</td>
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{relativeTime(heard)}</td>
                      <td className="py-2 pr-4 text-right md:pr-6">
                        {!known && (
                          <Button size="sm" variant="outline" className="h-7" disabled={!online} onClick={() => void addDiscovered(key)}>
                            Add
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {detailKey && contacts[detailKey] && <ContactDetail key={detailKey} keyHex={detailKey} onClose={() => setUi({ detailKey: null })} />}
      <AddContactDialog open={addOpen} onOpenChange={setAddOpen} />
      <CleanupDialog open={cleanupOpen} onOpenChange={setCleanupOpen} />
    </div>
  )
}
