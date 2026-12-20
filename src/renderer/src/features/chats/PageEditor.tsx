import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Code, Eye, Heading1, Heading2, Link2, List, Loader2, PencilLine, TextQuote } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { publishRoomPage, readRoomPage, resetRoomPage } from '@/lib/roomPage'
import { errorText } from '@/lib/session'
import { cn } from '@/lib/utils'
import {
  CHUNK_BODY_MAX,
  contrast,
  linkTarget,
  PAGE_MAX_CHUNKS,
  pageTheme,
  splitPage,
  splitTheme,
  textBytes,
  themeLine,
  type PageFont,
  type PageSplit,
} from '@/lib/webpage'
import { PageDocument } from './PageDocument'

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

/** Prefixes that make a gemtext line a heading, bullet or quote: a line has one at most. */
const LINE_KIND = /^(#{1,3}\s+|\*\s+|>\s?)/

interface Props {
  keyHex: string
  /** The home page as this app last received it, to start from when the room can't be read. */
  lastSource?: string
  onClose: () => void
  /** The room took a new page (or went back to its built-in one). */
  onPublished: () => void
}

/**
 * The room admin's page editor: the home page's text and theme, a live preview, and how many bytes and packets the
 * page takes as it is now. Publishing uploads it chunk by chunk with console commands, so it works from anywhere on
 * the mesh, not only next to the room.
 */
export function PageEditor({ keyHex, lastSource, onClose, onPublished }: Props) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)

  const [colorsOn, setColorsOn] = useState(false)
  const [colors, setColors] = useState<Colors>(PRESETS[0].colors)
  const [font, setFont] = useState<PageFont | undefined>()
  const [text, setText] = useState('')
  const [baseline, setBaseline] = useState('')
  const [busy, setBusy] = useState<'publish' | 'reset' | null>(null)
  const [pane, setPane] = useState<'write' | 'preview'>('write')
  const [confirm, setConfirm] = useState<'discard' | 'reset' | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  const source = compose(colorsOn, colors, font, text)
  const split = useMemo(() => splitPage(source), [source])
  const dirty = phase === 'ready' && source !== baseline
  const themeBytes = textBytes(themeLine({ ...(colorsOn ? colors : {}), font }))
  const tooLong = split.chunks.length > PAGE_MAX_CHUNKS
  const empty = !text.trim()
  const isHtml = text.trimStart().startsWith('<')
  /** Lines of the text box (the theme line aside) that will be broken in two. */
  const longLines = isHtml ? [] : split.longLines.map((n) => n - (source === text.trimEnd() ? 0 : 1)).filter((n) => n > 0)

  function startFrom(src: string) {
    const { theme, body } = splitTheme(src)
    const checked = pageTheme(src)?.colors
    const next: Colors = theme.bg && checked ? { bg: theme.bg, fg: theme.fg ?? checked.fg, accent: theme.accent ?? checked.accent } : colors
    setColorsOn(!!theme.bg)
    setColors(next)
    setFont(theme.font)
    setText(body)
    setBaseline(compose(!!theme.bg, next, theme.font, body))
    setPhase('ready')
  }

  useEffect(() => {
    let live = true
    setPhase('loading')
    setProgress(null)
    readRoomPage(keyHex, (done, total) => live && setProgress({ done, total }))
      .then((src) => live && startFrom(src))
      .catch((e) => {
        if (!live) return
        setLoadError(errorText(e))
        setPhase('failed')
      })
    return () => {
      live = false
    }
    // startFrom only falls back on the colours as they are when the page arrives.
  }, [keyHex, attempt])

  async function publish() {
    setBusy('publish')
    setProgress({ done: 0, total: split.chunks.length })
    try {
      await publishRoomPage(keyHex, split.chunks, (done, total) => setProgress({ done, total }))
      toast.success('Page published', { description: `${split.bytes} bytes in ${plural(split.chunks.length, 'packet')}.` })
      onPublished()
    } catch (e) {
      toast.error('Could not publish the page', { description: `${errorText(e)} Unless every chunk got there, the room still serves its old page.` })
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  async function reset() {
    setBusy('reset')
    try {
      await resetRoomPage(keyHex)
      toast.success('The room serves its built-in page again')
      onPublished()
    } catch (e) {
      toast.error('Could not restore the built-in page', { description: errorText(e) })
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
        <Button size="sm" variant="ghost" className="h-8 gap-1.5" disabled={working} onClick={() => (dirty ? setConfirm('discard') : onClose())}>
          <ArrowLeft className="size-4" /> Done
        </Button>
        <div className="min-w-0 flex-1 truncate text-sm">
          Editing <span className="font-mono">/</span>
          {dirty && <span className="text-muted-foreground"> · not published</span>}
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
        <Button size="sm" className="h-8" disabled={!ready || working || empty || tooLong} onClick={() => void publish()}>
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
              <p className="font-medium">Reading the page from the room…</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {progress ? `Chunk ${progress.done} of ${progress.total}` : 'Asking for chunk 1'}. This works from anywhere on the mesh, so it
                can take a while over several hops.
              </p>
            </>
          ) : (
            <>
              <p className="font-medium">Couldn't read the room's page</p>
              <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => setAttempt((a) => a + 1)}>
                  Try again
                </Button>
                {lastSource && (
                  <Button size="sm" variant="outline" onClick={() => startFrom(lastSource)}>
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
              <Tool label="Bullet list" onClick={() => toggleLines('* ')} disabled={working}>
                <List className="size-4" />
              </Tool>
              <Tool label="Quote" onClick={() => toggleLines('> ')} disabled={working}>
                <TextQuote className="size-4" />
              </Tool>
              <Tool label="Preformatted" onClick={togglePre} disabled={working}>
                <Code className="size-4" />
              </Tool>
              <LinkTool onInsert={insertLink} disabled={working} />
              <span className="ml-auto hidden px-1 text-xs text-muted-foreground @md:inline">
                <span className="font-mono">#</span> heading · <span className="font-mono">*</span> bullet · <span className="font-mono">=&gt;</span> link
              </span>
            </div>
            <textarea
              ref={area}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={working}
              spellCheck
              placeholder={'# A heading\nA line of text is a paragraph.\n* A bullet\n=> meshcore.io A link'}
              aria-label="Page text"
              className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 font-mono text-sm leading-relaxed outline-none placeholder:text-muted-foreground/70"
            />
            <SizeMeter split={split} longLines={longLines} />
            <div className="flex shrink-0 justify-end border-t px-2 py-1">
              <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" disabled={working} onClick={() => setConfirm('reset')}>
                {busy === 'reset' && <Loader2 className="size-3.5 animate-spin" />} Restore the built-in page
              </Button>
            </div>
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
            <AlertDialogTitle>{confirm === 'reset' ? 'Restore the built-in page?' : 'Discard your changes?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'reset'
                ? 'The room goes back to the page built into its firmware, and the page you published is deleted from it.'
                : "Your edits haven't been published, and they'll be lost."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm === 'reset') void reset()
                else onClose()
              }}
            >
              {confirm === 'reset' ? 'Restore' : 'Discard'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** The page's source: its theme line, if any, then its text without trailing blank lines. */
function compose(colorsOn: boolean, colors: Colors, font: PageFont | undefined, text: string): string {
  const line = themeLine({ ...(colorsOn ? colors : {}), font })
  const body = text.trimEnd()
  return line && body ? `${line}\n${body}` : line || body
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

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
function SizeMeter({ split, longLines }: { split: PageSplit; longLines: number[] }) {
  const n = split.chunks.length
  const over = n > PAGE_MAX_CHUNKS
  // The page's text with its line breaks, less what three full packets hold: a cut at least this big is needed.
  const overBy = split.bytes + (n - 1) - (PAGE_MAX_CHUNKS * CHUNK_BODY_MAX + PAGE_MAX_CHUNKS - 1)
  const slots = Math.max(n, PAGE_MAX_CHUNKS)
  return (
    <div className="shrink-0 space-y-1.5 border-t px-3 py-2" aria-live="polite">
      <div className="flex gap-1" aria-hidden>
        {Array.from({ length: slots }, (_, i) => {
          const used = split.chunks[i] !== undefined ? textBytes(split.chunks[i]) : 0
          return (
            <div key={i} className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" title={used ? `Packet ${i + 1}: ${used} of ${CHUNK_BODY_MAX} bytes` : `Packet ${i + 1}: not needed`}>
              <div className={cn('h-full rounded-full', i >= PAGE_MAX_CHUNKS ? 'bg-destructive' : 'bg-primary')} style={{ width: `${(used / CHUNK_BODY_MAX) * 100}%` }} />
            </div>
          )
        })}
      </div>
      <p className={cn('text-xs', over ? 'text-destructive' : 'text-muted-foreground')}>
        {over
          ? `Too long: that's ${n} packets, and a room sends ${PAGE_MAX_CHUNKS} at most. Cut at least ${overBy} bytes.`
          : `${split.bytes} bytes · ${plural(n, 'packet')} of ${PAGE_MAX_CHUNKS} · up to ${CHUNK_BODY_MAX} bytes each`}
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
