import { createElement, useMemo, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'
import { cn } from '@/lib/utils'
import { linkTarget, pageTheme, parsePage, type PageNode, type PageTag, type PageTheme } from '@/lib/webpage'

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

/** A page's text, rendered in its own theme: what the page view shows, and the page editor's preview. */
export function PageDocument({
  source,
  follow,
  canSend,
  saved,
  faded,
  children,
}: {
  source: string
  follow: (href: string) => void
  canSend: boolean
  /** Offline: only links to pages saved here can be followed. */
  saved?: (path: string) => boolean
  faded?: boolean
  children?: ReactNode
}) {
  const tree = useMemo(() => parsePage(source), [source])
  const theme = useMemo(() => pageTheme(source), [source])
  return (
    <div className={cn('min-h-0 flex-1 overflow-y-auto', theme?.colors && 'bg-background text-foreground')} style={themeVars(theme)}>
      <article className={cn('mx-auto max-w-2xl px-5 py-5 text-[15px] break-words transition-opacity', theme?.font && FONT[theme.font], theme?.colors && ACCENTED, faded && 'opacity-50')}>
        {render(tree, { follow, canSend, saved, top: true })}
        {children}
      </article>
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
  saved?: (path: string) => boolean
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
  const disabled = isPage && !(ctx.saved ? ctx.saved(target.path) : ctx.canSend)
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
      title={disabled ? (ctx.saved ? 'Not saved here. Log in to load it.' : 'Connect and log in to load pages') : where}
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
