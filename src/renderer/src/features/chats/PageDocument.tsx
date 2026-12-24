import { createElement, useMemo, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, ExternalLink, MessageSquare, MessagesSquare, Trash2 } from 'lucide-react'
import { Avatar } from '@/components/NodeIcon'
import { relativeTime } from '@/lib/format'
import { toHex } from '@/lib/meshcore/bytes'
import { AdvType } from '@/lib/meshcore/constants'
import { cn } from '@/lib/utils'
import {
  FORUM_PATH,
  forumPlace,
  linkTarget,
  pageTheme,
  parsePage,
  type ForumPlace,
  type PageElement,
  type PageNode,
  type PageTag,
  type PageTheme,
} from '@/lib/webpage'
import { useMesh } from '@/store/mesh'
import { displayName } from '@/store/notes'

const CLASSES: Partial<Record<PageTag, string>> = {
  h1: 'mt-1 mb-3 text-2xl font-semibold tracking-tight',
  h2: 'mt-6 mb-2 text-lg font-semibold',
  h3: 'mt-5 mb-1.5 font-semibold',
  h4: 'mt-4 mb-1 text-sm font-semibold',
  p: 'my-2 leading-relaxed',
  ul: 'my-2 list-disc space-y-0.5 pl-5',
  ol: 'my-2 list-decimal space-y-0.5 pl-7',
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
  onDeletePost,
  deleteAny,
  unread,
  forum,
  complete,
  starter,
  opening,
  before,
  children,
}: {
  source: string
  follow: (href: string) => void
  canSend: boolean
  /** Offline: only links to pages saved here can be followed. */
  saved?: (path: string) => boolean
  faded?: boolean
  /** A forum topic: posts can be deleted, by their time. Your own, or all of them with deleteAny (the room's admin). */
  onDeletePost?: (time: number) => void
  deleteAny?: boolean
  /** A forum's topics: whether a topic, last active at that time, has posts not seen here. */
  unread?: (topic: number, last: number) => boolean
  /** A page of the room's forum: a list of topics, or a topic's posts. The page view draws its header (a topic's title
   * too), and the page is laid out wider, as a list and a thread. */
  forum?: ForumPlace | null
  /** Every chunk has arrived: only then does a topic with no more posts say it has no replies. */
  complete?: boolean
  /** Who started the topic, when known: their replies are marked. */
  starter?: string | null
  /** A forum's topics: how each one starts, from its first page saved here, for the list. */
  opening?: (topic: number) => { key: string; text: string } | null
  /** Shown above the page. */
  before?: ReactNode
  children?: ReactNode
}) {
  const topic = forum?.kind === 'topic' ? forum : null
  const tree = useMemo(() => {
    const nodes = parsePage(source)
    // A topic's first page starts with its title, which the page view shows with the rest of the header.
    const first = nodes[0]
    if (topic && typeof first !== 'string' && first?.tag === 'h1') return nodes.slice(1)
    // An empty forum says so in a line, which the page view shows as more than that.
    if (forum?.kind === 'topics') return nodes.filter((n) => !(typeof n !== 'string' && n.tag === 'p' && n.children.join('') === 'No topics yet.'))
    return nodes
  }, [source, topic, forum?.kind])
  const theme = useMemo(() => pageTheme(source), [source])
  const more = tree.some((n) => typeof n !== 'string' && n.tag === 'a' && !!n.href && forumPlace(n.href)?.kind === 'topic')
  const ctx: Ctx = {
    follow,
    canSend,
    saved,
    onDeletePost,
    deleteAny,
    unread,
    forum: !!forum,
    opener: topic?.page === 1,
    noReplies: !!complete && !more,
    starter: starter ?? null,
    opening,
    top: true,
  }
  return (
    <div className={cn('min-h-0 flex-1 overflow-y-auto', theme?.colors && 'bg-background text-foreground')} style={themeVars(theme)}>
      <article
        className={cn(
          'mx-auto px-5 py-5 text-[15px] break-words transition-opacity',
          forum ? 'max-w-4xl' : 'max-w-2xl',
          theme?.font && FONT[theme.font],
          theme?.colors && ACCENTED,
          faded && 'opacity-50',
        )}
      >
        {before}
        {render(tree, ctx)}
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
  onDeletePost?: (time: number) => void
  deleteAny?: boolean
  unread?: (topic: number, last: number) => boolean
  /** A page of the room's forum. */
  forum: boolean
  /** A topic's first page: its first post is the one that started it. */
  opener: boolean
  /** The topic has no more pages, and the page is whole. */
  noReplies: boolean
  starter: string | null
  opening?: (topic: number) => { key: string; text: string } | null
  /** Children of the page itself: links there are shown as rows, like gemtext link lines. */
  top: boolean
}

const isForumNode = (n: PageNode | undefined, tag: 'post' | 'topic'): n is PageElement => typeof n !== 'string' && n?.tag === tag && !!n[tag]

function render(nodes: PageNode[], ctx: Ctx): ReactNode[] {
  const out: ReactNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    // A run of topics is one list, and a run of posts one thread.
    if (isForumNode(n, 'topic') || isForumNode(n, 'post')) {
      const tag = n.tag as 'post' | 'topic'
      let j = i
      while (isForumNode(nodes[j], tag)) j++
      const run = nodes.slice(i, j) as PageElement[]
      out.push(tag === 'topic' ? <ForumTopics key={i} topics={run} ctx={ctx} /> : <ForumThread key={i} posts={run} ctx={ctx} />)
      // Only the first post of a topic's first page started it.
      if (tag === 'post') ctx = { ...ctx, opener: false }
      i = j - 1
      continue
    }
    out.push(renderNode(n, i, ctx))
  }
  return out
}

function renderNode(n: PageNode, i: number, ctx: Ctx): ReactNode {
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
  if (ctx.forum && ctx.top && isPage && forumPlace(target.path)) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        title={disabled ? (ctx.saved ? 'Not saved here. Log in to load it.' : 'Connect and log in to load pages') : where}
        className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg border bg-background px-3 py-2 text-sm font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-60"
      >
        {render(label, { ...ctx, top: false })}
        <ChevronDown className="size-4" aria-hidden />
      </button>
    )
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

/** A run of a topic's posts: the one that started it, set apart, then the replies as one thread. */
function ForumThread({ posts, ctx }: { posts: PageElement[]; ctx: Ctx }) {
  const opener = ctx.opener ? posts[0] : null
  const replies = opener ? posts.slice(1) : posts
  const inner = { ...ctx, top: false }
  return (
    <>
      {opener && <ForumOpener node={opener} ctx={ctx}>{render(opener.children, inner)}</ForumOpener>}
      {opener && (
        <h2 className="mt-8 mb-3 flex items-center gap-3 text-sm font-medium text-muted-foreground">
          Replies
          <span className="h-px flex-1 bg-border" aria-hidden />
        </h2>
      )}
      {replies.length > 0 ? (
        <ol className="divide-y overflow-hidden rounded-xl border bg-background">
          {replies.map((p, i) => (
            <ForumReply key={i} node={p} ctx={ctx}>
              {render(p.children, inner)}
            </ForumReply>
          ))}
        </ol>
      ) : (
        opener &&
        ctx.noReplies && (
          <div className="rounded-xl border border-dashed px-4 py-8 text-center">
            <MessageSquare className="mx-auto mb-2 size-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">No replies yet</p>
            <p className="mt-0.5 text-sm text-muted-foreground">Be the first to answer, in the box below.</p>
          </div>
        )
      )}
    </>
  )
}

/** The post that started a topic: bigger, on its own card. */
function ForumOpener({ node, ctx, children }: { node: PageElement; ctx: Ctx; children: ReactNode[] }) {
  const { key, time } = node.post!
  const author = useAuthor(key)
  return (
    <div className="group rounded-xl border border-l-4 border-l-primary bg-background p-4 shadow-xs sm:p-5">
      <div className="flex items-center gap-3">
        <Avatar name={author.name} seed={author.seed} type={AdvType.Chat} size={40} />
        <div className="min-w-0 flex-1 leading-tight">
          <AuthorName author={author} className="font-semibold" />
          <div className="mt-0.5 text-xs text-muted-foreground">
            Started the topic · <PostTime time={time} />
          </div>
        </div>
        <DeletePost time={time} author={author} ctx={ctx} />
      </div>
      {children.length > 0 && <div className="mt-3 text-base leading-relaxed">{children}</div>}
    </div>
  )
}

/** A reply: who wrote it (from the contacts here, by the start of their key), when, and what. */
function ForumReply({ node, ctx, children }: { node: PageElement; ctx: Ctx; children: ReactNode[] }) {
  const { key, time } = node.post!
  const author = useAuthor(key)
  return (
    <li className="group flex gap-3 px-4 py-3">
      <Avatar name={author.name} seed={author.seed} type={AdvType.Chat} size={28} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 text-sm">
          <AuthorName author={author} className="font-semibold" />
          {ctx.starter === key && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[11px] font-medium text-muted-foreground" title="Started this topic">
              Topic starter
            </span>
          )}
          <span className="shrink-0 text-xs text-muted-foreground">
            <PostTime time={time} />
          </span>
          <DeletePost time={time} author={author} ctx={ctx} />
        </div>
        {children.length > 0 && <div className="mt-0.5 leading-relaxed">{children}</div>}
      </div>
    </li>
  )
}

type Author = { name: string; known: boolean; mine: boolean; seed: string }

function AuthorName({ author, className }: { author: Author; className?: string }) {
  return (
    <span
      className={cn('block min-w-0 truncate', className, !author.known && 'font-mono font-normal text-muted-foreground')}
      title={author.known ? undefined : 'Not in your contacts: the start of their key'}
    >
      {author.name}
    </span>
  )
}

function PostTime({ time }: { time: number }) {
  const ms = time * 1000
  return <time dateTime={new Date(ms).toISOString()} title={new Date(ms).toLocaleString()}>{relativeTime(ms)}</time>
}

/** Deletes a post: your own, or any with deleteAny (the room's admin). */
function DeletePost({ time, author, ctx }: { time: number; author: Author; ctx: Ctx }) {
  if (!ctx.onDeletePost || !(ctx.deleteAny || author.mine)) return null
  return (
    <button
      type="button"
      className="ml-auto shrink-0 self-center rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
      aria-label="Delete this post"
      title="Delete this post"
      onClick={() => ctx.onDeletePost?.(time)}
    >
      <Trash2 className="size-3.5" />
    </button>
  )
}

/** A post's author: a contact's name, ours, or the start of their key. */
function useAuthor(prefix: string): Author {
  const self = useMesh((s) => s.selfInfo)
  const contacts = useMesh((s) => s.contacts)
  return useMemo(() => {
    if (self && toHex(self.publicKey).startsWith(prefix)) {
      return { name: self.name ? `${self.name} (you)` : 'You', known: true, mine: true, seed: toHex(self.publicKey) }
    }
    const key = Object.keys(contacts).find((k) => k.startsWith(prefix))
    return key ? { name: displayName(key, contacts[key].name), known: true, mine: false, seed: key } : { name: prefix, known: false, mine: false, seed: prefix }
  }, [self, contacts, prefix])
}

/** A forum's topics, as one list: who started each and how (when saved here), replies, and when the latest post came. */
function ForumTopics({ topics, ctx }: { topics: PageElement[]; ctx: Ctx }) {
  return (
    <ul className="@container my-2 divide-y overflow-hidden rounded-xl border bg-background shadow-xs">
      {topics.map((t, i) => (
        <ForumTopic key={i} node={t} ctx={ctx} />
      ))}
    </ul>
  )
}

function ForumTopic({ node, ctx }: { node: PageElement; ctx: Ctx }) {
  const { id, posts, time } = node.topic!
  const path = `${FORUM_PATH}/${id}`
  const disabled = !(ctx.saved ? ctx.saved(path) : ctx.canSend)
  const unread = ctx.unread?.(id, time) ?? false
  const replies = Math.max(0, posts - 1)
  const repliesText = replies === 0 ? 'No replies' : `${replies} ${replies === 1 ? 'reply' : 'replies'}`
  const opening = ctx.opening?.(id) ?? null
  return (
    <li>
      <button
        type="button"
        onClick={() => ctx.follow(path)}
        disabled={disabled}
        title={disabled ? (ctx.saved ? 'Not saved here. Log in to load it.' : 'Connect and log in to load pages') : undefined}
        className={cn('flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-accent disabled:opacity-60', unread && 'bg-primary/[0.04]')}
      >
        {opening ? (
          <StarterAvatar prefix={opening.key} />
        ) : (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden>
            <MessagesSquare className="size-4" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={cn('truncate', unread ? 'font-semibold' : 'font-medium')}>{render(node.children, { ...ctx, top: false })}</span>
            {unread && <span className="shrink-0 rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold text-primary-foreground uppercase">New</span>}
          </span>
          {opening?.text && <span className="mt-0.5 block truncate text-sm text-muted-foreground">{opening.text}</span>}
          <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {opening && <StarterName prefix={opening.key} />}
            {opening && <span aria-hidden>·</span>}
            <span className="@md:hidden">{repliesText}</span>
            <span className="@md:hidden" aria-hidden>
              ·
            </span>
            <span>
              Active <PostTime time={time} />
            </span>
          </span>
        </span>
        <span className="hidden shrink-0 flex-col items-end gap-0.5 pt-0.5 @md:flex" aria-label={repliesText}>
          <span className={cn('flex items-center gap-1.5 text-sm tabular-nums', replies ? 'text-foreground' : 'text-muted-foreground')}>
            <MessageSquare className="size-3.5 text-muted-foreground" aria-hidden />
            {replies}
          </span>
          <span className="text-[11px] text-muted-foreground">{replies === 1 ? 'reply' : 'replies'}</span>
        </span>
      </button>
    </li>
  )
}

function StarterAvatar({ prefix }: { prefix: string }) {
  const author = useAuthor(prefix)
  return <Avatar name={author.name} seed={author.seed} type={AdvType.Chat} size={36} />
}

function StarterName({ prefix }: { prefix: string }) {
  const author = useAuthor(prefix)
  return <span className={cn('truncate', !author.known && 'font-mono')}>{author.name}</span>
}
