import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Bold, BookOpen, Check, ChevronDown, CircleHelp, Code, Eye, FileText, Heading1, Heading2, Italic, LayoutTemplate, Link2, List, ListOrdered, Loader2, PencilLine, Plus, TextQuote, Trash2 } from 'lucide-react'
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
import { EmojiButton } from '@/components/EmojiField'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { PAGE_TEMPLATES, type PageTemplate } from '@/lib/pageTemplates'
import { listRoomPages, NoPageError, publishRoomPage, readRoomPage, removeRoomPage, roomPageLimits } from '@/lib/roomPage'
import { DEFAULT_PAGE_LIMITS, knownPageLimits, type PageLimits } from '@/lib/roomSettings'
import { SITE_TEMPLATES, type SiteTemplate } from '@/lib/siteTemplates'
import { errorText } from '@/lib/session'
import { cn } from '@/lib/utils'
import {
  chunkBodyMax,
  contrast,
  linkTarget,
  pageTheme,
  splitPage,
  splitTheme,
  textBytes,
  themeLine,
  validPagePath,
  type PageFont,
  type PageSplit,
  type RoomPages,
} from '@/lib/webpage'
import { PageDocument } from './PageDocument'
import { SiteInstallDialog } from './SiteInstallDialog'
import { DeletePagesDialog } from './DeletePagesDialog'

interface Colors {
  bg: string
  fg: string
  accent: string
}

const PRESETS: Array<{ name: string; colors: Colors; font?: PageFont }> = [
  { name: 'Terminal', colors: { bg: '#0f1f17', fg: '#e6efe4', accent: '#7ee2a8' }, font: 'mono' },
  { name: 'Paper', colors: { bg: '#f6f1e7', fg: '#2b2620', accent: '#b4532a' }, font: 'serif' },
  { name: 'Night', colors: { bg: '#111827', fg: '#e5e7eb', accent: '#60a5fa' }, font: 'sans' },
]

/** Prefixes that make a line a heading, list item or quote: a line has one at most. */
const LINE_KIND = /^(#{1,4}\s+|[*-]\s+|\d{1,3}[.)]\s+|>\s?)/

interface Props {
  keyHex: string
  /** The page to edit first. */
  initialPath: string
  /** A page as this app last received it, to start from when the room can't be read. */
  sourceFor: (path: string) => string | undefined
  /** Closed without publishing, on the page at `path`. */
  onClose: (path: string) => void
  /** The room took a new page at `path`, or went back to its built-in home page. */
  onPublished: (path: string) => void
}

/** Which page the editor has open, and whether to read it from the room (not for a page being added). */
interface Target {
  path: string
  fetch: boolean
  n: number
}
type Confirm = 'discard' | 'remove' | PageTemplate | { open: Target }

/**
 * The room admin's page editor: a page's text and theme, a live preview, and how many bytes and packets the page takes
 * as it is now, with a picker for the room's other pages, and buttons to add and delete pages. Everything goes over
 * console commands, so it works from anywhere on the mesh, not only next to the room.
 */
export function PageEditor({ keyHex, initialPath, sourceFor, onClose, onPublished }: Props) {
  const [target, setTarget] = useState<Target>({ path: initialPath, fetch: true, n: 0 })
  const path = target.path
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [loadError, setLoadError] = useState('')
  /** The room has no page at this path yet: publishing adds it. */
  const [isNew, setIsNew] = useState(false)
  const [list, setList] = useState<RoomPages | null>(null)
  const [listState, setListState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [newOpen, setNewOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [site, setSite] = useState<SiteTemplate | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const [colorsOn, setColorsOn] = useState(false)
  const [colors, setColors] = useState<Colors>(PRESETS[0].colors)
  const [font, setFont] = useState<PageFont | undefined>()
  const [text, setText] = useState('')
  const [baseline, setBaseline] = useState('')
  const [busy, setBusy] = useState<'publish' | 'remove' | null>(null)
  const [pane, setPane] = useState<'write' | 'preview'>('write')
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  /** How big a page the room takes (its page settings): 3 full packets until it says. */
  const [limits, setLimits] = useState<PageLimits>(() => knownPageLimits(keyHex) ?? DEFAULT_PAGE_LIMITS)
  const chunkMax = chunkBodyMax(path, limits.size)
  const source = compose(colorsOn, colors, font, text)
  const split = useMemo(() => splitPage(source, chunkMax), [source, chunkMax])
  const dirty = phase === 'ready' && source !== baseline
  const themeBytes = textBytes(themeLine({ ...(colorsOn ? colors : {}), font }))
  const tooLong = split.chunks.length > limits.chunks
  const empty = !text.trim()
  const isHtml = text.trimStart().startsWith('<')
  /** Lines of the text box (the theme line aside) that will be broken in two. */
  const longLines = isHtml ? [] : split.longLines.map((n) => n - (source === text.trimEnd() ? 0 : 1)).filter((n) => n > 0)

  /** Puts a page in the editor. As the baseline, it counts as unchanged: what the room serves now. */
  function startFrom(src: string, asBaseline = true) {
    const { theme, body } = splitTheme(src)
    const checked = pageTheme(src)?.colors
    const next: Colors = theme.bg && checked ? { bg: theme.bg, fg: theme.fg ?? checked.fg, accent: theme.accent ?? checked.accent } : colors
    setColorsOn(!!theme.bg)
    setColors(next)
    setFont(theme.font)
    setText(body)
    if (asBaseline) setBaseline(compose(!!theme.bg, next, theme.font, body))
    setPhase('ready')
  }

  function applyTemplate(t: PageTemplate) {
    startFrom(t.source, false)
    toast.message(`${t.name} template`, { description: t.hint })
    requestAnimationFrame(() => area.current?.focus())
  }

  async function refreshList() {
    setListState('loading')
    try {
      setList(await listRoomPages(keyHex))
      setListState('idle')
    } catch {
      setListState('failed')
    }
    // Asked once a session: the room's page settings, if it has any.
    roomPageLimits(keyHex).then(setLimits, () => {})
  }

  // Read the page from the room; one it has no page for is a new one. The list of pages comes after the first page.
  const listed = useRef(false)
  useEffect(() => {
    let live = true
    setProgress(null)
    setIsNew(!target.fetch)
    if (!target.fetch) {
      startFrom('')
    } else {
      setPhase('loading')
      readRoomPage(keyHex, target.path, (done, total) => live && setProgress({ done, total }))
        .then((src) => live && startFrom(src))
        .catch((e) => {
          if (!live) return
          if (e instanceof NoPageError) {
            setIsNew(true)
            startFrom('')
          } else {
            setLoadError(errorText(e))
            setPhase('failed')
          }
        })
        .finally(() => {
          if (live && !listed.current) {
            listed.current = true
            void refreshList()
          }
        })
    }
    return () => {
      live = false
    }
    // startFrom only falls back on the colours as they are when the page arrives.
  }, [keyHex, target])

  /** Opens another page, or one to add, after asking about unpublished changes. */
  function openPage(p: string, fetch = true) {
    const next = { path: p, fetch, n: target.n + 1 }
    if (dirty) setConfirm({ open: next })
    else setTarget(next)
  }

  const storedHere = !!list?.pages.some((p) => p.path === path && !p.builtIn)
  const full = !!list && list.stored >= list.max
  /** A page the room would have to add, with no room left for it. */
  const noRoom = !!list && !storedHere && full
  const canRemove = list ? storedHere && list.max > 0 : path === '/' && !isNew
  const pages = useMemo(() => {
    const all = [...(list?.pages ?? [])]
    if (!all.some((p) => p.path === path)) all.push({ path, chunks: 0, bytes: 0, builtIn: false })
    return all.sort((a, b) => (a.path === '/' ? -1 : b.path === '/' ? 1 : a.path.localeCompare(b.path)))
  }, [list, path])

  async function publish() {
    setBusy('publish')
    setProgress({ done: 0, total: split.chunks.length })
    try {
      await publishRoomPage(keyHex, path, split.chunks, (done, total) => setProgress({ done, total }))
      toast.success(isNew ? `Added ${path}` : `Published ${path}`, { description: `${split.bytes} bytes in ${plural(split.chunks.length, 'packet')}.` })
      onPublished(path)
    } catch (e) {
      toast.error('Could not publish the page', { description: `${errorText(e)} Unless every chunk got there, the room still serves its old page.` })
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  async function remove() {
    setBusy('remove')
    try {
      await removeRoomPage(keyHex, path)
      if (path === '/') {
        toast.success('The room serves its built-in home page again')
        onPublished('/')
        return
      }
      toast.success(`Deleted ${path}`)
      setTarget({ path: '/', fetch: true, n: target.n + 1 })
      void refreshList()
    } catch (e) {
      toast.error(path === '/' ? 'Could not restore the built-in page' : `Could not delete ${path}`, { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  // --- Formatting: gemtext is line by line, so each button works on the lines the selection touches.

  function selectedLines() {
    const el = area.current!
    const v = el.value
    const start = v.lastIndexOf('\n', el.selectionStart - 1) + 1
    // A selection that ends just after a line break doesn't take in the next line.
    const to = el.selectionEnd > el.selectionStart && v[el.selectionEnd - 1] === '\n' ? el.selectionEnd - 1 : el.selectionEnd
    const nl = v.indexOf('\n', to)
    return { v, start, end: nl < 0 ? v.length : nl }
  }
  function replaceRange(v: string, start: number, end: number, block: string, caret?: number) {
    setText(v.slice(0, start) + block + v.slice(end))
    requestAnimationFrame(() => {
      const el = area.current
      if (!el) return
      el.focus()
      if (caret !== undefined) el.setSelectionRange(caret, caret)
      else el.setSelectionRange(start, start + block.length)
    })
  }
  function toggleLines(prefix: string) {
    const { v, start, end } = selectedLines()
    const lines = v.slice(start, end).split('\n')
    const single = lines.length === 1
    const all = lines.every((l) => l.startsWith(prefix) || (!single && !l.trim()))
    const out = lines.map((l) => (all ? (l.startsWith(prefix) ? l.slice(prefix.length) : l) : !single && !l.trim() ? l : prefix + l.replace(LINE_KIND, '')))
    const block = out.join('\n')
    replaceRange(v, start, end, block, single ? start + block.length : undefined)
  }
  /** Numbers the lines the selection touches as a list (1. 2. 3.), or takes the numbers off when they all have them. */
  function toggleNumbered() {
    const { v, start, end } = selectedLines()
    const lines = v.slice(start, end).split('\n')
    const all = lines.every((l) => /^\d{1,3}[.)]\s/.test(l) || (lines.length > 1 && !l.trim()))
    let n = 0
    const block = lines.map((l) => (all ? l.replace(/^\d{1,3}[.)]\s+/, '') : lines.length > 1 && !l.trim() ? l : `${++n}. ${l.replace(LINE_KIND, '')}`)).join('\n')
    replaceRange(v, start, end, block, lines.length === 1 ? start + block.length : undefined)
  }
  /** Puts an inline mark (** for bold) around the selection, or takes it off. With nothing selected, it adds a sample. */
  function toggleMark(mark: string, sample: string) {
    const el = area.current!
    const v = el.value
    let s = el.selectionStart
    let e = el.selectionEnd
    // Spaces at either end stay outside: "** bold**" isn't bold.
    while (s < e && /\s/.test(v[s])) s++
    while (e > s && /\s/.test(v[e - 1])) e--
    const m = mark.length
    // Italic (*) around bold (**x**) is part of the bold, not a mark of its own.
    const marked = v.slice(s - m, s) === mark && v.slice(e, e + m) === mark && !(m === 1 && v[s - 2] === '*' && v[e + 1] === '*' && v[s - 3] !== '*')
    const inner = s === e && !marked ? sample : v.slice(s, e)
    const next = marked ? v.slice(0, s - m) + inner + v.slice(e + m) : v.slice(0, s) + mark + inner + mark + v.slice(e)
    const from = marked ? s - m : s + m
    setText(next)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(from, from + inner.length)
    })
  }
  function togglePre() {
    const { v, start, end } = selectedLines()
    const lines = v.slice(start, end).split('\n')
    const wrapped = lines.length >= 2 && lines[0].startsWith('```') && lines[lines.length - 1].startsWith('```')
    replaceRange(v, start, end, wrapped ? lines.slice(1, -1).join('\n') : ['```', ...lines, '```'].join('\n'))
  }
  function insertLink(href: string, label: string) {
    const { v, start, end } = selectedLines()
    const line = `=> ${href.trim()}${label.trim() ? ` ${label.trim()}` : ''}`
    if (!v.slice(start, end).trim()) replaceRange(v, start, end, line, start + line.length)
    else replaceRange(v, end, end, `\n${line}`, end + 1 + line.length)
  }

  const working = busy !== null
  const ready = phase === 'ready'

  return (
    <div className="@container flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5">
        <Button size="sm" variant="ghost" className="h-8 gap-1.5" disabled={working} onClick={() => (dirty ? setConfirm('discard') : onClose(path))}>
          <ArrowLeft className="size-4" /> Done
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <Popover
            open={pickerOpen}
            onOpenChange={(o) => {
              setPickerOpen(o)
              if (o && listState === 'failed') void refreshList()
            }}
          >
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 max-w-56 min-w-0 gap-1.5 px-2.5" disabled={working} aria-label="Page">
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono">{path}</span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 p-0">
              <Command>
                <CommandInput placeholder="Find a page…" aria-label="Find a page" />
                <p className="px-3 pt-2 text-xs text-muted-foreground">
                  {list
                    ? list.max
                      ? `This room's pages · ${list.stored} of ${list.max} added`
                      : 'This room serves one page'
                    : listState === 'failed'
                      ? "Couldn't list the room's pages"
                      : "Listing the room's pages…"}
                </p>
                <CommandList className="max-h-72">
                  <CommandEmpty>No page by that path.</CommandEmpty>
                  <CommandGroup>
                    {pages.map((p) => (
                      <CommandItem
                        key={p.path}
                        value={p.path}
                        className="justify-between gap-3"
                        onSelect={() => {
                          setPickerOpen(false)
                          if (p.path !== path) openPage(p.path)
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Check className={cn('size-3.5 shrink-0', p.path !== path && 'invisible')} />
                          <span className="truncate font-mono">{p.path}</span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {p.path === path && isNew ? 'new' : p.builtIn ? 'built-in' : p.chunks ? plural(p.chunks, 'packet') : ''}
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
                <div className="border-t p-1">
                  {listState === 'failed' && (
                    <Button size="sm" variant="ghost" className="w-full justify-start" onClick={() => void refreshList()}>
                      Try listing again
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="w-full justify-start"
                    disabled={!list || full}
                    onClick={() => {
                      setPickerOpen(false)
                      setNewOpen(true)
                    }}
                  >
                    <Plus className="size-4" /> New page…
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="w-full justify-start"
                    disabled={!list?.pages.some((p) => !p.builtIn)}
                    onClick={() => {
                      setPickerOpen(false)
                      setDeleteOpen(true)
                    }}
                  >
                    <Trash2 className="size-4" /> Delete pages…
                  </Button>
                  {list && full && (
                    <p className="px-2 pb-1 text-xs text-muted-foreground">
                      {list.max ? `The room keeps ${list.max} pages. Delete one to add another.` : "This room's firmware serves only its home page."}
                    </p>
                  )}
                </div>
              </Command>
            </PopoverContent>
          </Popover>
          <span className="truncate text-muted-foreground">{[isNew && 'new page', dirty && 'not published'].filter(Boolean).join(' · ')}</span>
        </div>
        <div className="flex rounded-md bg-muted p-0.5 @2xl:hidden" role="group" aria-label="Editor view">
          {(
            [
              ['write', 'Write', PencilLine],
              ['preview', 'Preview', Eye],
            ] as const
          ).map(([v, label, Icon]) => (
            <Button
              key={v}
              size="sm"
              variant="ghost"
              aria-pressed={pane === v}
              className={cn('h-7 gap-1.5 px-2 text-xs', pane === v && 'bg-background shadow-sm hover:bg-background')}
              onClick={() => setPane(v)}
            >
              <Icon className="size-3.5" /> {label}
            </Button>
          ))}
        </div>
        <Button size="sm" className="h-8" disabled={!ready || working || empty || tooLong || noRoom} onClick={() => void publish()}>
          {busy === 'publish' ? (
            <>
              <Loader2 className="size-3.5 animate-spin" /> Sending {Math.min((progress?.done ?? 0) + 1, split.chunks.length)} of {split.chunks.length}…
            </>
          ) : (
            'Publish'
          )}
        </Button>
      </div>

      {phase !== 'ready' ? (
        <div className="mx-auto max-w-sm px-6 py-16 text-center">
          {phase === 'loading' ? (
            <>
              <Loader2 className="mx-auto mb-3 size-6 animate-spin text-muted-foreground" />
              <p className="font-medium">
                Reading <span className="font-mono">{path}</span> from the room…
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {progress ? `Chunk ${progress.done} of ${progress.total}` : 'Asking for chunk 1'}. This works from anywhere on the mesh, so it
                can take a while over several hops.
              </p>
            </>
          ) : (
            <>
              <p className="font-medium">
                Couldn't read <span className="font-mono">{path}</span>
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => setTarget({ ...target, n: target.n + 1 })}>
                  Try again
                </Button>
                {sourceFor(path) && (
                  <Button size="sm" variant="outline" onClick={() => startFrom(sourceFor(path)!)}>
                    Start from the page I have
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => startFrom('')}>
                  Start blank
                </Button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <section className={cn('flex min-w-0 flex-1 flex-col @2xl:border-r', pane === 'preview' && 'hidden @2xl:flex')}>
            <ThemeBar
              colorsOn={colorsOn}
              colors={colors}
              font={font}
              bytes={themeBytes}
              disabled={working}
              onColorsOn={setColorsOn}
              onColors={setColors}
              onFont={setFont}
              onPreset={(p) => {
                setColorsOn(true)
                setColors(p.colors)
                setFont(p.font)
              }}
            />
            <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b px-2 py-1" role="toolbar" aria-label="Formatting">
              <Tool label="Heading" onClick={() => toggleLines('# ')} disabled={working}>
                <Heading1 className="size-4" />
              </Tool>
              <Tool label="Subheading" onClick={() => toggleLines('## ')} disabled={working}>
                <Heading2 className="size-4" />
              </Tool>
              <Tool label="Bold (Ctrl+B)" onClick={() => toggleMark('**', 'bold')} disabled={working}>
                <Bold className="size-4" />
              </Tool>
              <Tool label="Italic (Ctrl+I)" onClick={() => toggleMark('*', 'italic')} disabled={working}>
                <Italic className="size-4" />
              </Tool>
              <Tool label="Bullet list" onClick={() => toggleLines('* ')} disabled={working}>
                <List className="size-4" />
              </Tool>
              <Tool label="Numbered list" onClick={toggleNumbered} disabled={working}>
                <ListOrdered className="size-4" />
              </Tool>
              <Tool label="Quote" onClick={() => toggleLines('> ')} disabled={working}>
                <TextQuote className="size-4" />
              </Tool>
              <Tool label="Preformatted" onClick={togglePre} disabled={working}>
                <Code className="size-4" />
              </Tool>
              <LinkTool onInsert={insertLink} disabled={working} />
              <EmojiButton target={area} disabled={working} side="bottom" className="size-8" />
              <FormattingHelp />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2" disabled={working}>
                    <LayoutTemplate className="size-4" /> Templates
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-72">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Start this page from a template</DropdownMenuLabel>
                  {PAGE_TEMPLATES.map((t) => (
                    <DropdownMenuItem key={t.name} className="flex-col items-start gap-0.5" onClick={() => (text.trim() ? setConfirm(t) : applyTemplate(t))}>
                      <span className="font-medium">{t.name}</span>
                      <span className="text-xs text-muted-foreground">{t.description}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Put a whole site on the room</DropdownMenuLabel>
                  {SITE_TEMPLATES.map((t) => (
                    <DropdownMenuItem key={t.name} className="flex-col items-start gap-0.5" onClick={() => setSite(t)}>
                      <span className="flex items-center gap-1.5 font-medium">
                        <BookOpen className="size-3.5" /> {t.name} · {t.pages.length} pages
                      </span>
                      <span className="text-xs text-muted-foreground">{t.description}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <span className="ml-auto hidden px-1 text-xs text-muted-foreground @2xl:inline">
                <span className="font-mono">#</span> heading · <span className="font-mono">**</span>bold<span className="font-mono">**</span> · <span className="font-mono">=&gt;</span> link
              </span>
            </div>
            <textarea
              ref={area}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
                const key = e.key.toLowerCase()
                if (key !== 'b' && key !== 'i') return
                e.preventDefault()
                if (key === 'b') toggleMark('**', 'bold')
                else toggleMark('*', 'italic')
              }}
              disabled={working}
              spellCheck
              placeholder={'# A heading\nA line of text is a paragraph, with **bold** and *italic*.\n* A bullet\n=> meshcore.io A link'}
              aria-label="Page text"
              className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 font-mono text-sm leading-relaxed outline-none placeholder:text-muted-foreground/70"
            />
            {noRoom && (
              <p className="shrink-0 border-t px-3 py-2 text-xs text-destructive">
                The room keeps {list!.max} pages and has no room for this one. Delete a page first.
              </p>
            )}
            <SizeMeter split={split} longLines={longLines} max={chunkMax} maxChunks={limits.chunks} />
            {canRemove && (
              <div className="flex shrink-0 justify-end border-t px-2 py-1">
                <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" disabled={working} onClick={() => setConfirm('remove')}>
                  {busy === 'remove' && <Loader2 className="size-3.5 animate-spin" />}
                  {path === '/' ? 'Restore the built-in home page' : `Delete ${path}`}
                </Button>
              </div>
            )}
          </section>
          <section className={cn('min-w-0 flex-1 flex-col', pane === 'write' ? 'hidden @2xl:flex' : 'flex')} aria-label="Preview">
            <p className="shrink-0 border-b px-4 py-1.5 text-xs text-muted-foreground">Preview</p>
            {empty ? (
              <p className="px-6 py-16 text-center text-sm text-muted-foreground">Write something and it shows up here as people will see it.</p>
            ) : (
              <PageDocument source={source} follow={() => {}} canSend />
            )}
          </section>
        </div>
      )}

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === 'remove'
                ? path === '/'
                  ? 'Restore the built-in home page?'
                  : `Delete ${path}?`
                : confirm === 'discard' || (confirm && 'open' in confirm)
                  ? 'Discard your changes?'
                  : `Start from the ${confirm?.name} template?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'remove'
                ? path === '/'
                  ? 'The room goes back to the home page built into its firmware, and the one you published is deleted from it.'
                  : 'The room stops serving it, and links to it show "Not found". If the firmware has a built-in page at this path, that one comes back.'
                : confirm === 'discard' || (confirm && 'open' in confirm)
                  ? `Your edits to ${path} haven't been published, and they'll be lost.`
                  : "It replaces the page's text and theme in the editor. The room keeps its page until you publish."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm === 'remove') void remove()
                else if (confirm === 'discard') onClose(path)
                else if (confirm && 'open' in confirm) setTarget(confirm.open)
                else if (confirm) applyTemplate(confirm)
              }}
            >
              {confirm === 'remove' ? (path === '/' ? 'Restore' : 'Delete') : confirm === 'discard' || (confirm && 'open' in confirm) ? 'Discard' : 'Use template'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <SiteInstallDialog
        keyHex={keyHex}
        site={site}
        limits={limits}
        list={list}
        listFailed={listState === 'failed'}
        onRetryList={() => void refreshList()}
        unsaved={dirty ? path : undefined}
        onClose={() => setSite(null)}
        onChanged={() => void refreshList()}
        onDone={() => {
          setSite(null)
          onPublished('/')
        }}
      />
      <DeletePagesDialog
        keyHex={keyHex}
        open={deleteOpen}
        list={list}
        listFailed={listState === 'failed'}
        onRetryList={() => void refreshList()}
        unsaved={dirty ? path : undefined}
        onClose={() => setDeleteOpen(false)}
        onDeleted={(paths) => {
          void refreshList()
          // The page in the editor went: show the home page (the built-in one, if that went too).
          if (paths.includes(path)) setTarget({ path: '/', fetch: true, n: target.n + 1 })
        }}
      />
      <NewPageDialog
        packetSize={limits.size}
        open={newOpen}
        onOpenChange={setNewOpen}
        existing={list?.pages.map((p) => p.path) ?? []}
        onCreate={(p) => {
          setNewOpen(false)
          openPage(p, false)
        }}
      />
    </div>
  )
}

/** Asks for the path of a page to add. */
function NewPageDialog({
  packetSize,
  open,
  onOpenChange,
  existing,
  onCreate,
}: {
  packetSize: number
  open: boolean
  onOpenChange: (o: boolean) => void
  existing: string[]
  onCreate: (path: string) => void
}) {
  const [value, setValue] = useState('/')
  useEffect(() => {
    if (open) setValue('/')
  }, [open])
  const p = value.trim()
  const problem = !p.startsWith('/')
    ? 'A path starts with /.'
    : /\s/.test(p)
      ? 'A path has no spaces.'
      : p.length > 24
        ? 'A path is at most 24 characters.'
        : existing.includes(p)
          ? 'The room has a page there already. Pick it from the list to edit it.'
          : null
  const ok = !problem && validPagePath(p) && p !== '/'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ok) onCreate(p)
          }}
        >
          <DialogHeader>
            <DialogTitle>New page</DialogTitle>
            <DialogDescription>Readers open it from a link on another page, like <span className="font-mono">=&gt; /news News</span>.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="new-page-path">Path</Label>
            <Input id="new-page-path" value={value} onChange={(e) => setValue(e.target.value)} placeholder="/news" autoFocus className="font-mono" aria-invalid={!!problem && p !== '/'} />
            <p className={cn('text-xs', problem && p !== '/' ? 'text-destructive' : 'text-muted-foreground')}>
              {problem && p !== '/' ? problem : ok ? `Each packet of ${p} holds up to ${chunkBodyMax(p, packetSize)} bytes: the path takes up room in every one.` : 'Like /news or /map. Shorter paths leave more room for text.'}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ok}>
              Add page
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The page's source: its theme line, if any, then its text without trailing blank lines. */
function compose(colorsOn: boolean, colors: Colors, font: PageFont | undefined, text: string): string {
  const line = themeLine({ ...(colorsOn ? colors : {}), font })
  const body = text.trimEnd()
  return line && body ? `${line}\n${body}` : line || body
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What can go in a page: one line each, as typed and what it does. */
const SYNTAX: [string, string][] = [
  ['# Heading', 'a heading; ## to #### are smaller'],
  ['**bold**', 'bold, inside any line'],
  ['*italic*', 'italic; _italic_ works too'],
  ['~~struck~~', 'crossed out'],
  ['`code`', 'code, kept as typed'],
  ['=> /page Label', 'a link on its own line'],
  ['[label](/page)', 'a link inside a line'],
  ['* item', 'a bullet; - item too'],
  ['1. item', 'a numbered list'],
  ['> quote', 'a quote'],
  ['---', 'a line across the page'],
  ['| a | b |', 'a table row'],
  ['|---|---|', 'after the first row, makes it the header'],
  ['```', 'before and after preformatted text'],
  ['\\*', 'shows a mark as typed'],
]

function FormattingHelp() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" className="size-8" title="Formatting help" aria-label="Formatting help" onMouseDown={(e) => e.preventDefault()}>
          <CircleHelp className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3">
        <p className="mb-2 text-sm font-medium">Formatting</p>
        <table className="w-full text-xs">
          <tbody>
            {SYNTAX.map(([typed, does]) => (
              <tr key={typed} className="align-top">
                <td className="py-1 pr-3 font-mono whitespace-nowrap">{typed}</td>
                <td className="py-1 text-muted-foreground">{does}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">Every mark costs a byte or two, and a packet holds about 150.</p>
      </PopoverContent>
    </Popover>
  )
}

function Tool({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Button size="icon" variant="ghost" className="size-8" title={label} aria-label={label} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {children}
    </Button>
  )
}

function LinkTool({ onInsert, disabled }: { onInsert: (href: string, label: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const [href, setHref] = useState('')
  const [label, setLabel] = useState('')
  const target = href.trim() ? linkTarget(href) : null
  const bad = !!href.trim() && !target
  function insert() {
    if (!target) return
    onInsert(href, label)
    setOpen(false)
    setHref('')
    setLabel('')
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" className="size-8" title="Link" aria-label="Link" disabled={disabled} onMouseDown={(e) => e.preventDefault()}>
          <Link2 className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-3" align="start">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            insert()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="page-link-href">Link to</Label>
            <Input id="page-link-href" value={href} onChange={(e) => setHref(e.target.value)} placeholder="/ or meshcore.io" autoFocus aria-invalid={bad} />
            <p className="text-xs text-muted-foreground">
              {bad ? 'A page path starting with /, or a web address.' : target?.kind === 'page' ? 'Another page of this room.' : target ? `Opens ${target.url} in a browser.` : 'A page path starting with /, or a web address.'}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="page-link-label">Text</Label>
            <Input id="page-link-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Optional" />
          </div>
          <Button type="submit" size="sm" className="w-full" disabled={!target}>
            Insert link
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

function ThemeBar(props: {
  colorsOn: boolean
  colors: Colors
  font: PageFont | undefined
  bytes: number
  disabled: boolean
  onColorsOn: (on: boolean) => void
  onColors: (c: Colors) => void
  onFont: (f: PageFont | undefined) => void
  onPreset: (p: (typeof PRESETS)[number]) => void
}) {
  const { colorsOn, colors, font, bytes, disabled } = props
  const faintText = colorsOn && contrast(colors.fg, colors.bg) < 4.5
  const faintAccent = colorsOn && contrast(colors.accent, colors.bg) < 3
  const swatch = (key: keyof Colors, label: string) => (
    <label className={cn('flex items-center gap-1.5 text-xs', !colorsOn && 'opacity-50')}>
      <input
        type="color"
        value={colors[key]}
        disabled={disabled || !colorsOn}
        onChange={(e) => props.onColors({ ...colors, [key]: e.target.value })}
        className="size-6 cursor-pointer rounded border bg-transparent p-0.5 disabled:cursor-not-allowed"
        aria-label={`${label} colour`}
      />
      {label}
    </label>
  )
  return (
    <div className="shrink-0 space-y-2 border-b px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-xs font-medium">
          <Switch checked={colorsOn} onCheckedChange={props.onColorsOn} disabled={disabled} aria-label="Page colours" />
          Colours
        </label>
        {swatch('bg', 'Background')}
        {swatch('fg', 'Text')}
        {swatch('accent', 'Accent')}
        <Select value={font ?? 'default'} onValueChange={(v) => props.onFont(v === 'default' ? undefined : (v as PageFont))} disabled={disabled}>
          <SelectTrigger size="sm" className="h-7 w-28 text-xs" aria-label="Font">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">App font</SelectItem>
            <SelectItem value="sans">Sans</SelectItem>
            <SelectItem value="serif">Serif</SelectItem>
            <SelectItem value="mono">Mono</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            disabled={disabled}
            onClick={() => props.onPreset(p)}
            className="flex items-center gap-1.5 rounded-md border px-2 py-0.5 hover:bg-accent disabled:opacity-60"
            style={{ fontFamily: p.font === 'mono' ? 'var(--font-mono)' : p.font === 'serif' ? 'var(--font-serif)' : undefined }}
          >
            <span className="flex size-3.5 items-center justify-center rounded-full border" style={{ background: p.colors.bg }}>
              <span className="size-1.5 rounded-full" style={{ background: p.colors.accent }} />
            </span>
            {p.name}
          </button>
        ))}
        <span className="ml-auto">{bytes ? `Theme uses ${bytes} bytes` : 'No theme: the page uses the app’s look'}</span>
      </div>
      {(faintText || faintAccent) && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {faintText ? 'The text is hard to read on this background, so people will see it in black or white instead.' : 'The accent is faint on this background, so headings and links will use the text colour.'}
        </p>
      )}
    </div>
  )
}

/** How full each packet is, and whether the page fits in the most a room sends. */
function SizeMeter({ split, longLines, max, maxChunks }: { split: PageSplit; longLines: number[]; max: number; maxChunks: number }) {
  const n = split.chunks.length
  const over = n > maxChunks
  // The page's text with its line breaks, less what the room's full packets hold: a cut at least this big is needed.
  const overBy = split.bytes + (n - 1) - (maxChunks * max + maxChunks - 1)
  const slots = Math.max(n, maxChunks)
  return (
    <div className="shrink-0 space-y-1.5 border-t px-3 py-2" aria-live="polite">
      <div className="flex gap-1" aria-hidden>
        {Array.from({ length: slots }, (_, i) => {
          const used = split.chunks[i] !== undefined ? textBytes(split.chunks[i]) : 0
          return (
            <div key={i} className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" title={used ? `Packet ${i + 1}: ${used} of ${max} bytes` : `Packet ${i + 1}: not needed`}>
              <div className={cn('h-full rounded-full', i >= maxChunks ? 'bg-destructive' : 'bg-primary')} style={{ width: `${(used / max) * 100}%` }} />
            </div>
          )
        })}
      </div>
      <p className={cn('text-xs', over ? 'text-destructive' : 'text-muted-foreground')}>
        {over
          ? `Too long: that's ${n} packets, and this room sends ${maxChunks} at most. Cut at least ${overBy} bytes.`
          : `${split.bytes} bytes · ${plural(n, 'packet')} of ${maxChunks} · up to ${max} bytes each`}
      </p>
      {longLines.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {longLines.length === 1 ? `Line ${longLines[0]} is` : `Lines ${longLines.join(', ')} are`} longer than one packet, so{' '}
          {longLines.length === 1 ? 'it' : 'each'} will be split and show as two paragraphs.
        </p>
      )}
    </div>
  )
}
