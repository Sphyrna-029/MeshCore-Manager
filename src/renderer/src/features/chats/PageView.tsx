import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Globe, Pencil, RotateCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { StoredMessage } from '@/lib/db'
import { relativeTime } from '@/lib/format'
import { toHex } from '@/lib/meshcore/bytes'
import { OUT_PATH_UNKNOWN } from '@/lib/meshcore/constants'
import { hopLabel } from '@/lib/meshcore/path'
import type { Contact } from '@/lib/meshcore/types'
import { errorText, sendMessage } from '@/lib/session'
import { cn } from '@/lib/utils'
import { collectPages, collectRequests, linkTarget, pageRequest } from '@/lib/webpage'
import { PageDocument } from './PageDocument'
import { PageEditor } from './PageEditor'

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
}

/**
 * A room's web page, where its chat would be: the latest answer for the page being viewed, rendered as it arrives,
 * with an address bar to go back and to load the page again. Each link to another page sends a `GET /path` request.
 */
export function PageView({ convKey, contact, messages, canSend, isAdmin }: Props) {
  const [editing, setEditing] = useState(false)
  const pages = useMemo(() => collectPages(messages), [messages])
  const requests = useMemo(() => collectRequests(messages), [messages])
  const [chosen, setChosen] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  const path = chosen ?? requests.at(-1)?.path ?? pages.at(-1)?.path ?? '/'

  const page = pages.findLast((p) => p.path === path)
  const request = requests.findLast((r) => r.path === path)
  /** Asked for again since the latest answer began: that answer is shown faded until the new one comes. */
  const waiting = !!request && (!page || request.at > page.firstAt)
  const loading = waiting || (!!page && !page.complete)
  const now = useTicker(loading)

  async function ask(p: string) {
    if (!canSend) return
    try {
      await sendMessage(convKey, pageRequest(p))
    } catch (e) {
      toast.error('Could not ask for the page', { description: errorText(e) })
    }
  }
  function go(p: string) {
    if (p !== path) setHistory((h) => [...h, path])
    setChosen(p)
    void ask(p)
  }
  function back() {
    const prev = history.at(-1)
    if (prev === undefined) return
    setHistory((h) => h.slice(0, -1))
    setChosen(prev) // shown from what arrived before; reload asks again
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
    if (request.status === 'failed') status = 'The room did not confirm the request.'
    else if (request.status === 'delivered') status = quiet(request.at) ? `No page came back. Rooms send pages only to radios that hear them directly, ${notHeard}.` : 'Request delivered. Waiting for the page…'
    else status = 'Asking the room…'
  } else if (page && !page.complete) {
    status = quiet(page.lastAt) ? `Only ${page.received} of ${page.total} chunks arrived. Load the page again to retry.` : `Receiving chunk ${page.received + 1} of ${page.total}…`
  } else if (page) {
    status = `${page.total} ${page.total === 1 ? 'chunk' : 'chunks'} · ${page.bytes} bytes · ${relativeTime(page.lastAt)}`
  } else status = 'Not loaded yet'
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
          if (p !== path) {
            setHistory((h) => [...h, path])
            setChosen(p)
          }
        }}
        onPublished={(p) => {
          setEditing(false)
          go(p)
        }}
      />
    )
  }
  const edit = isAdmin && (
    <Button size="sm" variant="ghost" className="h-8 gap-1.5" disabled={!canSend} title="Edit this room's pages" onClick={() => setEditing(true)}>
      <Pencil className="size-3.5" /> Edit
    </Button>
  )

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
        <Button size="icon" variant="ghost" className="size-8" aria-label="Back" disabled={!history.length} onClick={back}>
          <ChevronLeft className="size-4" />
        </Button>
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-muted px-3">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-mono text-sm">{path}</span>
        </div>
        <Button size="icon" variant="ghost" className="size-8" aria-label="Load again" title="Load again" disabled={!canSend} onClick={() => void ask(path)}>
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

      {page ? (
        <PageDocument source={page.source} follow={follow} canSend={canSend} faded={waiting}>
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
            <p className="font-medium">{!waiting ? 'No page from this room yet' : request && quiet(request.at) ? 'No page came back' : 'Loading the page…'}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Rooms running the web pages firmware answer <span className="font-mono">GET /</span> with a short page, sent
              only to radios that hear them directly.
            </p>
            {!waiting && (
              <Button className="mt-4" disabled={!canSend} onClick={() => go('/')}>
                Load /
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
    </div>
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
