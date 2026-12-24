import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ChevronLeft, ChevronUp, Globe, MessagesSquare, Pencil, Plus, RotateCw, Settings } from 'lucide-react'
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
import type { StoredMessage } from '@/lib/db'
import { relativeTime } from '@/lib/format'
import { toHex } from '@/lib/meshcore/bytes'
import { OUT_PATH_UNKNOWN } from '@/lib/meshcore/constants'
import { hopLabel } from '@/lib/meshcore/path'
import type { Contact } from '@/lib/meshcore/types'
import { errorText, sendMessage } from '@/lib/session'
import { cn } from '@/lib/utils'
import {
  collectPages,
  collectRequests,
  deleteRequest,
  FORUM_PATH,
  forumPlace,
  forumPrevious,
  forumOpening,
  forumStarter,
  forumTitle,
  forumTopicInfo,
  latestPostTime,
  linkTarget,
  pageRequest,
  parsePostReply,
} from '@/lib/webpage'
import { ForumComposer } from './ForumComposer'
import { PageDocument } from './PageDocument'
import { useMesh } from '@/store/mesh'
import { LoginForm } from '../remote/LoginForm'
import { PageEditor } from './PageEditor'
import { RoomSettings } from './RoomSettings'
import { currentTrail, goBack, typedPath, visit } from '@/lib/pageTrail'
import { isUnread, markSeen, useForumSeen } from '@/store/forumSeen'
import { keepTrail, usePageTrails } from '@/store/pageTrails'
import { useRoomFeatures } from '@/store/roomFeatures'

/** How long a request or a half-loaded page waits before the view says nothing more is coming. */
const NO_ANSWER_MS = 20_000


interface Props {
  convKey: string
  contact: Contact
  /** The room's recent messages; the page chunks and requests among them are what this view shows. */
  messages: StoredMessage[]
  /** Connected, logged in and not blocked: links and reload send a request. */
  canSend: boolean
  /** Logged in as the room's admin: the page can be edited. */
  isAdmin: boolean
  /** Offline mode: not logged in, so it shows the pages saved here and asks the room for nothing. */
  offline?: boolean
}

/**
 * A room's web page, where its chat would be: the latest answer for the page being viewed, rendered as it arrives,
 * with an address bar to go back and to load the page again. Each link to another page sends a `GET /path` request.
 */
export function PageView({ convKey, contact, messages, canSend, isAdmin, offline = false }: Props) {
  const [editing, setEditing] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [newTopic, setNewTopic] = useState(false)
  const login = useMesh((s) => s.logins[toHex(contact.publicKey)])
  /** The time of the forum post the admin asked to delete. */
  const [deleting, setDeleting] = useState<number | null>(null)
  const pages = useMemo(() => collectPages(messages), [messages])
  const requests = useMemo(() => collectRequests(messages), [messages])
  // Where this room's page view has been. Kept outside the view, so switching to the chat or another conversation keeps
  // it; rebuilt from the requests sent, after a restart.
  const kept = usePageTrails((s) => s.rooms[convKey])
  const fallback = pages.at(-1)?.path ?? '/'
  const trail = useMemo(() => currentTrail(kept, requests, fallback), [kept, requests, fallback])
  const path = trail.current
  useEffect(() => keepTrail(convKey, trail), [convKey, trail])
  useEffect(() => {
    usePageTrails.setState({ showing: convKey })
    return () => usePageTrails.setState((s) => (s.showing === convKey ? { showing: null } : {}))
  }, [convKey])

  /** Paths with a whole copy here: the pages offline mode can show. */
  const saved = useMemo(() => new Set(pages.filter((p) => p.complete).map((p) => p.path)), [pages])
  const page = (offline && pages.findLast((p) => p.path === path && p.complete)) || pages.findLast((p) => p.path === path)
  const request = offline ? undefined : requests.findLast((r) => r.path === path)
  /** Asked for again since the room last answered (with the page, or that it's unchanged). */
  const waiting = !!request && (!page || request.at > Math.max(page.firstAt, page.checkedAt ?? 0))
  /** Only asked whether the page we show has changed: it stays as it is while the room checks. Otherwise the old
   * answer is shown faded until the new one comes. */
  const checking = waiting && !!request.tag && request.tag === page?.tag
  const loading = waiting || (!!page && !page.complete)
  const now = useTicker(loading)

  /** Asks the room for a page. With a whole copy here, only if it changed, unless `fresh`. */
  async function ask(p: string, fresh = false) {
    if (!canSend || offline) return
    const latest = pages.findLast((x) => x.path === p)
    try {
      await sendMessage(convKey, pageRequest(p, fresh ? undefined : latest?.tag))
    } catch (e) {
      toast.error('Could not ask for the page', { description: errorText(e) })
    }
  }
  /** Goes to a page and asks the room for it, or whether the copy here changed. */
  function go(p: string) {
    keepTrail(convKey, visit(trail, p, Date.now()))
    void ask(p)
  }
  /** In the room's forum: a page of its topics, or of a topic. */
  const place = forumPlace(path)
  // What the room's admin turned off. Others then get the forum in place of the pages; an admin still sees both.
  const features = useRoomFeatures((s) => s.rooms[toHex(contact.publicKey)])
  const pagesOff = !!features && !features.pages
  const forumOff = !!features && !features.forum
  const onlyForum = pagesOff && !forumOff && !isAdmin && !place
  useEffect(() => {
    if (onlyForum) keepTrail(convKey, visit(trail, '/b', Date.now()))
  }, [onlyForum, convKey, trail])
  /** Why this login can't post to the forum, if it can't. */
  const postWhy = !canSend
    ? 'Connect and log in to post'
    : forumOff && !isAdmin
      ? 'The forum is off'
      : !isAdmin && ((login?.aclPermissions ?? 0) & 3) < 2
        ? 'Log in with the room password to post'
        : undefined
  const adminOnly = isAdmin && (place ? forumOff : pagesOff) ? (place ? 'The forum is off: only admins see it.' : 'Pages are off: only admins see them.') : null
  const previous = place && forumPrevious(place)
  /** A deletion on its way: what was sent, when, and from which page. */
  const [unposting, setUnposting] = useState<{ request: string; at: number; path: string; postsHere: number } | null>(null)
  async function deletePost(time: number) {
    if (place?.kind !== 'topic') return
    const request = deleteRequest(place.id, time)
    const postsHere = page?.source.split('\n').filter((l) => l.startsWith('@')).length ?? 0
    setUnposting({ request, at: Date.now(), path, postsHere })
    try {
      await sendMessage(convKey, request)
    } catch (e) {
      setUnposting(null)
      toast.error('Could not delete the post', { description: errorText(e) })
    }
  }
  // The room's answer to a deletion, or its radio not confirming the message.
  useEffect(() => {
    if (!unposting) return
    const answer = messages.findLast((m) => m.direction === 'in' && m.receivedAt >= unposting.at && parsePostReply(m.text)?.kind !== 'posted' && parsePostReply(m.text))
    const reply = answer && parsePostReply(answer.text)
    if (reply?.kind === 'deleted') {
      setUnposting(null)
      if (reply.path === FORUM_PATH) {
        toast.success('Topic deleted')
        go(FORUM_PATH)
      } else {
        toast.success('Post deleted')
        // The last post on a later page: that page is gone now, so show the one before.
        const before = forumPlace(unposting.path)
        const previousPage = before && forumPrevious(before)
        if (unposting.postsHere <= 1 && previousPage) go(previousPage.path)
        else void ask(unposting.path)
      }
      return
    }
    if (reply?.kind === 'refused') {
      setUnposting(null)
      toast.error("The room didn't delete the post", { description: reply.why.charAt(0).toUpperCase() + reply.why.slice(1) })
      return
    }
    const sent = messages.findLast((m) => m.direction === 'out' && m.text === unposting.request && m.receivedAt >= unposting.at)
    if (sent?.status === 'failed') {
      setUnposting(null)
      toast.error('The room did not confirm the deletion', { description: 'It may be out of range. Try again in a while.' })
    }
  }, [messages, unposting]) // eslint-disable-line react-hooks/exhaustive-deps -- go and ask change every render
  useEffect(() => {
    if (!unposting) return
    const t = setTimeout(() => {
      setUnposting(null)
      toast.error('No answer from the room', { description: 'The post may still be deleted: load the page again to see.' })
    }, NO_ANSWER_MS)
    return () => clearTimeout(t)
  }, [unposting])

  // Unread topics: the latest post seen in each topic, kept here. A topic's page marks its posts seen once it is whole.
  const seen = useForumSeen((s) => s.rooms[convKey])
  const shownSource = page?.complete ? page.source : null
  const topicId = place?.kind === 'topic' ? place.id : null
  useEffect(() => {
    if (topicId !== null && shownSource) markSeen(convKey, topicId, latestPostTime(shownSource))
  }, [convKey, topicId, shownSource])
  /** A page of a topic with its posts, rather than the room saying the page is gone. */
  const thread = place?.kind === 'topic' && !!page && /^@[0-9a-f]{8} [0-9a-f]{8}/m.test(page.source)
  /** The forum's header: a topic's title (the room sends it only on the first page), what is known of it, and the page. */
  const forumHeader = useMemo(() => {
    if (!place || !page) return null
    if (place.kind === 'topics') {
      const listed = [...page.source.matchAll(/^#\d+ (\d+) [0-9a-f]{8} /gm)]
      const posts = listed.reduce((n, m) => n + Number(m[1]), 0)
      const about = listed.length
        ? [`${listed.length} ${listed.length === 1 ? 'topic' : 'topics'}`, `${posts} ${posts === 1 ? 'post' : 'posts'}`, place.page > 1 ? `page ${place.page}` : null]
        : [place.page > 1 ? `Page ${place.page}` : null]
      const text = about.filter(Boolean).join(' · ')
      return { title: 'Forum', about: text ? text.charAt(0).toUpperCase() + text.slice(1) : null }
    }
    if (!thread) return null
    const info = forumTopicInfo(pages, place.id)
    const postsHere = page.source.split('\n').filter((l) => l.startsWith('@')).length
    // The latest post in any page of this topic saved here.
    const seenLatest = Math.max(
      0,
      ...pages.filter((p) => p.path === `${FORUM_PATH}/${place.id}` || p.path.startsWith(`${FORUM_PATH}/${place.id}/`)).map((p) => latestPostTime(p.source)),
    )
    // A first page with no more after it has every post, unless it's an older copy (a later page has newer posts).
    // Otherwise the topic list says how many, if it was saved after the latest post here: an older one counts too few.
    const whole =
      place.page === 1 && page.complete && !page.source.includes(`=> ${FORUM_PATH}/${place.id}/2`) && latestPostTime(page.source) >= seenLatest
    const posts = whole ? postsHere : info && info.time >= seenLatest ? info.posts : null
    const latest = Math.max(info?.time ?? 0, seenLatest)
    const about = [
      posts ? `${posts} ${posts === 1 ? 'post' : 'posts'}` : null,
      latest ? `latest ${relativeTime(latest * 1000)}` : null,
      place.page > 1 ? `page ${place.page}` : null,
    ].filter(Boolean)
    const text = about.join(' · ')
    return { title: forumTitle(pages, place.id) ?? `Topic ${place.id}`, about: text ? text.charAt(0).toUpperCase() + text.slice(1) : null }
  }, [place?.kind, place?.page, topicId, page, pages, thread, now]) // eslint-disable-line react-hooks/exhaustive-deps -- place is made anew each render
  function back() {
    keepTrail(convKey, goBack(trail, Date.now())) // shown from what arrived before; reload asks again
  }
  function follow(href: string) {
    const target = linkTarget(href)
    if (target?.kind === 'page') go(target.path)
    else if (target?.kind === 'web') window.meshcore.app.openExternal(target.url)
  }

  const quiet = (since: number) => now - since > NO_ANSWER_MS
  const notHeard =
    contact.outPathLen === OUT_PATH_UNKNOWN
      ? 'and the route to this one is not known'
      : contact.outPathLen === 0
        ? 'so it may be busy or out of range'
        : `and this one is ${hopLabel(contact.outPathLen).toLowerCase()} away`
  let status: string
  if (waiting && request) {
    const unanswered = `Rooms send pages only to radios that hear them directly, ${notHeard}.`
    if (request.status === 'failed') status = 'The room did not confirm the request.'
    else if (checking) status = quiet(request.at) ? `The room didn't answer, so this is the copy from ${relativeTime(page!.lastAt)}. ${unanswered}` : 'Checking for changes…'
    else if (request.status === 'delivered') status = quiet(request.at) ? `No page came back. ${unanswered}` : 'Request delivered. Waiting for the page…'
    else status = 'Asking the room…'
  } else if (page && !page.complete) {
    status = offline ? `Only ${page.received} of ${page.total} chunks of this page were saved.` : quiet(page.lastAt) ? `Only ${page.received} of ${page.total} chunks arrived. Load the page again to retry.` : `Receiving chunk ${page.received + 1} of ${page.total}…`
  } else if (page) {
    const checked = page.checkedAt && page.checkedAt > page.lastAt ? ` · unchanged, checked ${relativeTime(page.checkedAt)}` : ''
    const size = `${page.total} ${page.total === 1 ? 'chunk' : 'chunks'} · ${page.bytes} bytes`
    status = offline ? `Saved copy · ${size} · loaded ${relativeTime(page.lastAt)}${checked}` : `${size} · ${relativeTime(page.lastAt)}${checked}`
  } else status = offline ? 'Not saved here' : 'Not loaded yet'
  const progress = waiting ? (request?.status === 'delivered' ? 8 : 3) : page ? (page.received / page.total) * 100 : 0

  if (editing) {
    return (
      <PageEditor
        keyHex={toHex(contact.publicKey)}
        initialPath={path}
        sourceFor={(p) => pages.findLast((x) => x.path === p && x.complete)?.source}
        onClose={(p) => {
          setEditing(false)
          // The page the editor ended on, as last received; reload asks the room again.
          if (p !== path) keepTrail(convKey, visit(trail, p, Date.now()))
        }}
        onPublished={(p) => {
          setEditing(false)
          go(p)
        }}
      />
    )
  }
  if (settingsOpen && isAdmin) return <RoomSettings contact={contact} onClose={() => setSettingsOpen(false)} />
  const edit = isAdmin && (
    <>
      <Button size="sm" variant="ghost" className="h-8 gap-1.5" disabled={!canSend} title="Edit this room's pages" onClick={() => setEditing(true)}>
        <Pencil className="size-3.5" /> Edit
      </Button>
      <Button size="icon" variant="ghost" className="size-8" disabled={!canSend} aria-label="Room settings" title="Features, passwords, users and page size" onClick={() => setSettingsOpen(true)}>
        <Settings className="size-4" />
      </Button>
    </>
  )

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Back"
          title={trail.back.length ? `Back to ${trail.back.at(-1)}` : undefined}
          disabled={!trail.back.length}
          onClick={back}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <AddressBar path={path} onGo={go} />
        <Button size="icon" variant="ghost" className="size-8" aria-label="Load again" title="Load the whole page again" disabled={!canSend} onClick={() => void ask(path, true)}>
          <RotateCw className={cn('size-4', loading && 'animate-spin [animation-duration:2s]')} />
        </Button>
        {edit}
      </div>
      <div className="h-0.5 shrink-0 bg-muted" aria-hidden>
        <div className="h-full bg-primary transition-[width] duration-500" style={{ width: `${loading || page ? progress : 0}%` }} />
      </div>
      <p className="shrink-0 border-b px-4 py-1 text-xs text-muted-foreground" role="status">
        {status}
      </p>
      {adminOnly && <p className="shrink-0 border-b bg-muted px-4 py-1 text-xs text-muted-foreground">{adminOnly} Turn it on in the room's settings.</p>}

      {page ? (
        <PageDocument
          source={page.source}
          follow={follow}
          canSend={canSend}
          saved={offline ? (p) => saved.has(p) : undefined}
          faded={waiting && !checking}
          onDeletePost={canSend && !offline && place?.kind === 'topic' && !unposting ? setDeleting : undefined}
          deleteAny={isAdmin}
          unread={place?.kind === 'topics' ? (topic, last) => isUnread(seen, topic, last) : undefined}
          forum={place?.kind === 'topics' || thread ? place : null}
          complete={page.complete}
          starter={place?.kind === 'topic' ? forumStarter(pages, place.id) : null}
          opening={place?.kind === 'topics' ? (id) => forumOpening(pages, id) : undefined}
          before={
            place && (place.kind === 'topic' || previous || forumHeader) ? (
              <div className="mb-4">
                <div className="flex items-center gap-4 text-sm empty:hidden">
                  {place.kind === 'topic' && (
                    <ForumNavButton onClick={() => go(FORUM_PATH)} disabled={offline ? !saved.has(FORUM_PATH) : !canSend}>
                      <ArrowLeft className="size-4" aria-hidden /> Forum
                    </ForumNavButton>
                  )}
                  {previous && (
                    <ForumNavButton onClick={() => go(previous.path)} disabled={offline ? !saved.has(previous.path) : !canSend}>
                      <ChevronUp className="size-4" aria-hidden /> {previous.label}
                    </ForumNavButton>
                  )}
                </div>
                {forumHeader && (
                  <div className={cn('flex items-start gap-4', place.kind === 'topic' || previous ? 'mt-3' : 'mt-1')}>
                    <div className="min-w-0 flex-1">
                      <h1 className="text-2xl font-semibold tracking-tight">{forumHeader.title}</h1>
                      {forumHeader.about && <p className="mt-1 text-sm text-muted-foreground">{forumHeader.about}</p>}
                    </div>
                    {place.kind === 'topics' && !offline && (
                      <Button className="shrink-0 gap-1.5" disabled={!!postWhy} title={postWhy} onClick={() => setNewTopic(true)}>
                        <Plus className="size-4" /> New topic
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : undefined
          }
        >
          {place?.kind === 'topics' && page.complete && !/^#\d+ /m.test(page.source) && (
            <div className="mt-2 rounded-xl border border-dashed px-6 py-12 text-center">
              <MessagesSquare className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden />
              <p className="font-medium">No topics yet</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                Ask a question, plan a meetup or share news. Everyone who can read the forum can reply.
              </p>
              {!offline && (
                <Button className="mt-4 gap-1.5" disabled={!!postWhy} title={postWhy} onClick={() => setNewTopic(true)}>
                  <Plus className="size-4" /> Start the first topic
                </Button>
              )}
            </div>
          )}
          {/* A guest asked for what the room keeps for members: the password, right here. */}
          {page.complete && page.total === 1 && login && !login.isAdmin && !((login.aclPermissions ?? 0) & 3) && /^# Members only$/m.test(page.source) && (
            <div className="mt-6 rounded-lg border bg-background p-4 text-foreground">
              <LoginForm contact={contact} compact placeholder="Room password" onLoggedIn={() => void ask(path, true)} />
            </div>
          )}
          {!page.complete &&
            page.bodies.map((b, i) =>
              b === undefined ? (
                <div key={`missing${i}`} className="my-3 rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
                  Chunk {i + 1} of {page.total} {quiet(page.lastAt) ? 'did not arrive' : 'on its way'}
                  <div className="mt-2 h-2 w-3/4 rounded bg-muted" />
                  <div className="mt-1.5 h-2 w-1/2 rounded bg-muted" />
                </div>
              ) : null,
            )}
        </PageDocument>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-sm px-6 py-16 text-center">
            <Globe className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">
              {offline
                ? `${path} isn't saved here`
                : waiting
                  ? request && quiet(request.at)
                    ? 'No page came back'
                    : 'Loading the page…'
                  : pages.length
                    ? `${path} isn't loaded yet`
                    : 'No page from this room yet'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {offline ? (
                "You haven't loaded this page before. Log in to ask the room for it."
              ) : (
                <>
                  Rooms running the web pages firmware answer <span className="font-mono">GET /</span> with a short page,
                  sent only to radios that hear them directly.
                </>
              )}
            </p>
            {!waiting && !offline && (
              <Button className="mt-4" disabled={!canSend} onClick={() => go(path)}>
                Load {path}
              </Button>
            )}
            {isAdmin && (
              <p className="mt-6 text-sm text-muted-foreground">
                You're this room's admin, so you can also{' '}
                <button type="button" className="text-primary underline underline-offset-2 disabled:opacity-60" disabled={!canSend} onClick={() => setEditing(true)}>
                  edit its pages
                </button>{' '}
                from anywhere on the mesh.
              </p>
            )}
          </div>
        </div>
      )}
      {place && !offline && (place.kind === 'topics' || thread) && (
        <ForumComposer
          convKey={convKey}
          place={place}
          canSend={canSend && !postWhy}
          why={postWhy}
          messages={messages}
          onPosted={go}
          newTopicOpen={newTopic}
          onNewTopicOpenChange={setNewTopic}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this post?</AlertDialogTitle>
            <AlertDialogDescription>
              The room removes it from the forum for everyone. Deleting a topic's first post deletes the whole topic.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => deleting !== null && void deletePost(deleting)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** A link the app adds to the room's forum pages, which leave them out to save bytes. */
function ForumNavButton({ onClick, disabled, children }: { onClick: () => void; disabled: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-1 text-primary hover:underline disabled:pointer-events-none disabled:opacity-60"
    >
      {children}
    </button>
  )
}

/** The page's path, which you can type over to go to another page of the room, as in a browser. */
function AddressBar({ path, onGo }: { path: string; onGo: (path: string) => void }) {
  /** What's being typed, or null when not editing. */
  const [draft, setDraft] = useState<string | null>(null)
  /** Clicking in selects the whole path, as a browser does; the click's mouseup would undo that. */
  const selecting = useRef(false)
  return (
    <form
      className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-muted px-3 transition-shadow duration-150 focus-within:ring-2 focus-within:ring-ring"
      onSubmit={(e) => {
        e.preventDefault()
        const p = typedPath(draft ?? path)
        if (!p) {
          toast.error('Not a page address', { description: 'A page is / and up to 23 more characters, with no spaces, like /art.' })
          return
        }
        ;(document.activeElement as HTMLElement | null)?.blur()
        onGo(p)
      }}
    >
      <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <input
        aria-label="Page address"
        title="Type a page of this room, like /art, and press Enter"
        value={draft ?? path}
        onFocus={(e) => {
          setDraft(path)
          e.currentTarget.select()
          selecting.current = true
        }}
        onMouseUp={(e) => {
          if (selecting.current) e.preventDefault()
          selecting.current = false
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
        className="h-full min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
      />
    </form>
  )
}

/** The time now, refreshed every second while `on`. */
function useTicker(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}
