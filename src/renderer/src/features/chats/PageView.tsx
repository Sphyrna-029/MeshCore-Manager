import { createElement, useEffect, useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, Globe, RotateCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { StoredMessage } from '@/lib/db'
import { relativeTime } from '@/lib/format'
import { OUT_PATH_UNKNOWN } from '@/lib/meshcore/constants'
import { hopLabel } from '@/lib/meshcore/path'
import type { Contact } from '@/lib/meshcore/types'
import { errorText, sendMessage } from '@/lib/session'
import { cn } from '@/lib/utils'
import { collectPages, collectRequests, linkTarget, pageRequest, pageTheme, parsePage, type PageNode, type PageTag, type PageTheme } from '@/lib/webpage'

/** How long a request or a half-loaded page waits before the view says nothing more is coming. */
const NO_ANSWER_MS = 20_000

const CLASSES: Partial<Record<PageTag, string>> = {
  h1: 'mt-1 mb-3 text-2xl font-semibold tracking-tight',
  h2: 'mt-6 mb-2 text-lg font-semibold',
  h3: 'mt-5 mb-1.5 font-semibold',
  h4: 'mt-4 mb-1 text-sm font-semibold',
  p: 'my-2 leading-relaxed',
  ul: 'my-2 list-disc space-y-0.5 pl-5',
  ol: 'my-2 list-decimal space-y-0.5 pl-5',
  pre: 'my-3 overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-sm leading-snug whitespace-pre',
  code: 'rounded bg-muted px-1 font-mono text-[0.9em]',
  blockquote: 'my-3 border-l-2 pl-3 text-muted-foreground',
  hr: 'my-5 border-border',
  b: 'font-semibold',
  strong: 'font-semibold',
  i: 'italic',
  em: 'italic',
  u: 'underline underline-offset-2',
  s: 'line-through',
  small: 'text-xs',
  table: 'w-full border-collapse text-sm',
  th: 'border px-2 py-1 text-left font-semibold',
  td: 'border px-2 py-1 align-top',
}

interface Props {
  convKey: string
  contact: Contact
  /** The room's recent messages; the page chunks and requests among them are what this view shows. */
  messages: StoredMessage[]
  /** Connected, logged in and not blocked: links and reload send a request. */
  canSend: boolean
}

/**
 * A room's web page, where its chat would be: the latest answer for the page being viewed, rendered as it arrives,
 * with an address bar to go back and to load the page again. Each link to another page sends a `GET /path` request.
 */
export function PageView({ convKey, contact, messages, canSend }: Props) {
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
  const tree = useMemo(() => (page ? parsePage(page.source) : []), [page?.source])
  const theme = useMemo(() => (page ? pageTheme(page.source) : null), [page?.source])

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
      </div>
      <div className="h-0.5 shrink-0 bg-muted" aria-hidden>
        <div className="h-full bg-primary transition-[width] duration-500" style={{ width: `${loading || page ? progress : 0}%` }} />
      </div>
      <p className="shrink-0 border-b px-4 py-1 text-xs text-muted-foreground" role="status">
        {status}
      </p>

      <div className={cn('min-h-0 flex-1 overflow-y-auto', theme?.colors && 'bg-background text-foreground')} style={themeVars(theme)}>
        {page ? (
          <article className={cn('mx-auto max-w-2xl px-5 py-5 text-[15px] break-words transition-opacity', theme?.font && FONT[theme.font], theme?.colors && ACCENTED, waiting && 'opacity-50')}>
            {render(tree, { follow, canSend, top: true })}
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
          </article>
        ) : (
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
          </div>
        )}
      </div>
    </div>
  )
}

const FONT = { sans: 'font-sans', serif: 'font-serif', mono: 'font-mono' } as const
/** On a page with its own colours, headings and bullets take its accent. */
const ACCENTED = '[&_h1]:text-primary [&_h2]:text-primary [&_h3]:text-primary [&_h4]:text-primary marker:text-primary'

/**
 * A page's own colours, as the app's colour variables for the page area only, so everything in it follows them: the
 * accent takes the place of the app's link colour, and the muted, border and hover colours are mixed from the page's.
 * The values are hex colours pageTheme has checked, nothing else.
 */
function themeVars(theme: PageTheme | null): CSSProperties | undefined {
  if (!theme?.colors) return undefined
  const { bg, fg, accent } = theme.colors
  const mix = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, ${bg})`
  return {
    '--background': bg,
    '--foreground': fg,
    '--primary': accent,
    '--primary-foreground': bg,
    '--muted': mix(fg, 9),
    '--muted-foreground': mix(fg, 70),
    '--border': mix(fg, 20),
    '--accent': mix(accent, 14),
    '--accent-foreground': fg,
  } as CSSProperties
}

interface Ctx {
  follow: (href: string) => void
  canSend: boolean
  /** Children of the page itself: links there are shown as rows, like gemtext link lines. */
  top: boolean
}

function render(nodes: PageNode[], ctx: Ctx): ReactNode[] {
  return nodes.map((n, i) => {
    if (typeof n === 'string') return n
    if (n.tag === 'a' && n.href) return <PageLink key={i} href={n.href} label={n.children} ctx={ctx} />
    const children = n.tag === 'br' || n.tag === 'hr' ? undefined : render(n.children, { ...ctx, top: ctx.top && n.tag === 'div' })
    const el = createElement(n.tag, { key: i, className: CLASSES[n.tag] }, children)
    return n.tag === 'table' ? (
      <div key={i} className="my-3 overflow-x-auto">
        {el}
      </div>
    ) : (
      el
    )
  })
}

function PageLink({ href, label, ctx }: { href: string; label: PageNode[]; ctx: Ctx }) {
  const target = linkTarget(href)!
  const isPage = target.kind === 'page'
  const disabled = isPage && !ctx.canSend
  const where = isPage ? target.path : target.url.replace(/^https?:\/\//, '')
  const onClick = (e: MouseEvent) => {
    e.preventDefault()
    if (!disabled) ctx.follow(href)
  }
  if (!ctx.top) {
    return (
      <a href={isPage ? '#' : target.url} onClick={onClick} title={where} className={cn('text-primary underline underline-offset-2', disabled && 'pointer-events-none opacity-60')}>
        {render(label, { ...ctx, top: false })}
      </a>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? 'Connect and log in to load pages' : where}
      className="my-1.5 flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-accent disabled:opacity-60"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{render(label, { ...ctx, top: false })}</span>
        <span className="block truncate text-xs text-muted-foreground">{where}</span>
      </span>
      {isPage ? <ChevronRight className="size-4 shrink-0 text-muted-foreground" /> : <ExternalLink className="size-4 shrink-0 text-muted-foreground" />}
    </button>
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
