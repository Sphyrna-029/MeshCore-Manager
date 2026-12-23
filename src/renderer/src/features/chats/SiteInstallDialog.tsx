import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { publishRoomPage, removeRoomPage } from '@/lib/roomPage'
import { errorText } from '@/lib/session'
import type { PageLimits } from '@/lib/roomSettings'
import type { SiteTemplate } from '@/lib/siteTemplates'
import { chunkBodyMax, splitPage, type RoomPages } from '@/lib/webpage'

/** One command's worth of work: delete a page, or upload one chunk by chunk. */
type Step = { kind: 'rm'; path: string } | { kind: 'put'; path: string; chunks: string[] }
const units = (s: Step) => (s.kind === 'rm' ? 1 : s.chunks.length)

interface Props {
  keyHex: string
  /** The site to put on the room; the dialog is open while it is set. */
  site: SiteTemplate | null
  /** How big a page the room takes. */
  limits: PageLimits
  list: RoomPages | null
  listFailed: boolean
  onRetryList: () => void
  /** A page with edits in the editor that aren't published, which the site may replace. */
  unsaved?: string
  onClose: () => void
  /** The room's pages changed: some or all of the site went on, or pages were deleted. */
  onChanged: () => void
  /** The whole site is on the room. */
  onDone: () => void
}

/**
 * Puts a whole site on a room: checks it has room for every page, deletes the pages the site doesn't have if the admin
 * says so, then uploads each page (the home page last, so the old one stays until the site is complete). Over the mesh
 * that is a command per packet, so it shows its progress, and can stop and carry on from where it stopped.
 */
export function SiteInstallDialog({ keyHex, site, limits, list, listFailed, onRetryList, unsaved, onClose, onChanged, onDone }: Props) {
  const [removeOthers, setRemoveOthers] = useState(false)
  const [phase, setPhase] = useState<'review' | 'running' | 'stopped'>('review')
  const [steps, setSteps] = useState<Step[]>([])
  const [next, setNext] = useState(0)
  const [done, setDone] = useState(0)
  const [error, setError] = useState('')
  const [rate, setRate] = useState<number | null>(null)
  const stop = useRef(false)

  useEffect(() => {
    if (!site) return
    setRemoveOthers(false)
    setPhase('review')
    setSteps([])
    setNext(0)
    setDone(0)
    setError('')
    setRate(null)
  }, [site])

  const pages = useMemo(
    () => (site ? site.pages.map((p) => ({ path: p.path, chunks: splitPage(p.source, chunkBodyMax(p.path, limits.size)).chunks })) : []),
    [site, limits.size],
  )
  /** Pages longer than the room's page settings let in. */
  const tooLong = pages.filter((p) => p.chunks.length > limits.chunks)
  const packets = pages.reduce((n, p) => n + p.chunks.length, 0)
  const bytes = site ? site.pages.reduce((n, p) => n + new TextEncoder().encode(p.source).length, 0) : 0

  const check = useMemo(() => {
    if (!list) return null
    const inSite = new Set(pages.map((p) => p.path))
    const stored = list.pages.filter((p) => !p.builtIn).map((p) => p.path)
    const others = stored.filter((p) => !inSite.has(p))
    const replaced = stored.filter((p) => inSite.has(p))
    const needed = pages.length - replaced.length
    const free = list.max - list.stored
    return { others, replaced, needed, free, tooSmall: list.max < pages.length, short: needed > free }
  }, [list, pages])
  const canStart = !!check && !check.tooSmall && !tooLong.length && (!check.short || removeOthers)

  const total = steps.reduce((n, s) => n + units(s), 0)
  const current = steps[Math.min(next, steps.length - 1)]
  const pagesDone = steps.slice(0, next).filter((s) => s.kind === 'put').length

  async function run(from: number, plan: Step[]) {
    setPhase('running')
    setError('')
    stop.current = false
    let unitsDone = plan.slice(0, from).reduce((n, s) => n + units(s), 0)
    const startUnits = unitsDone
    const t0 = performance.now()
    for (let i = from; i < plan.length; i++) {
      if (stop.current) {
        setNext(i)
        setPhase('stopped')
        onChanged()
        return
      }
      setNext(i)
      const step = plan[i]
      try {
        if (step.kind === 'rm') {
          await removeRoomPage(keyHex, step.path).catch((e) => {
            if (!/no added page/.test(errorText(e))) throw e // gone already: its reply was lost last time
          })
        } else {
          const base = unitsDone
          await publishRoomPage(keyHex, step.path, step.chunks, (d) => setDone(base + d))
        }
      } catch (e) {
        setError(errorText(e))
        setPhase('stopped')
        onChanged()
        return
      }
      unitsDone += units(step)
      setDone(unitsDone)
      setRate((unitsDone - startUnits) / ((performance.now() - t0) / 1000))
    }
    setNext(plan.length)
    onChanged()
    toast.success(`The ${site!.name.toLowerCase()} is on the room`, { description: `${pages.length} pages in ${packets} packets.` })
    onDone()
  }

  function start() {
    const home = pages.filter((p) => p.path === '/')
    const plan: Step[] = [
      ...(removeOthers && check ? check.others.map((path) => ({ kind: 'rm' as const, path })) : []),
      ...pages.filter((p) => p.path !== '/').map((p) => ({ kind: 'put' as const, ...p })),
      ...home.map((p) => ({ kind: 'put' as const, ...p })),
    ]
    setSteps(plan)
    setDone(0)
    void run(0, plan)
  }

  const left = rate && total > done ? Math.round((total - done) / rate) : null
  const name = site?.name.toLowerCase() ?? ''

  return (
    <Dialog open={!!site} onOpenChange={(o) => !o && phase !== 'running' && onClose()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={phase !== 'running'}>
        <DialogHeader>
          <DialogTitle>{phase === 'review' ? 'Upload template' : phase === 'running' ? `Putting the ${name} on the room` : 'Stopped'}</DialogTitle>
          <DialogDescription>
            {pages.length} pages, {packets} packets, {(bytes / 1000).toFixed(1)} kB. Each packet is one command to the room, so over the mesh this takes
            a few minutes. You can stop and carry on later.
          </DialogDescription>
        </DialogHeader>

        {phase === 'review' && (
          <div className="space-y-3 text-sm">
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>It replaces the room's home page{check && check.replaced.filter((p) => p !== '/').length ? `, and ${check.replaced.filter((p) => p !== '/').length} more at the same paths` : ''}.</li>
              <li>
                Parts in <span className="font-mono">[brackets]</span> are for you to fill in: your town, repeaters, meeting times.
              </li>
              {unsaved && (
                <li className="text-destructive">
                  Your unpublished edits to <span className="font-mono">{unsaved}</span> will be lost.
                </li>
              )}
            </ul>
            {tooLong.length > 0 ? (
              <p className="text-destructive">
                {tooLong.length === 1 ? 'One page is' : `${tooLong.length} pages are`} too long for this room, which takes {limits.chunks}{' '}
                {limits.chunks === 1 ? 'packet' : 'packets'} of {limits.size} bytes a page: <span className="font-mono">{tooLong.slice(0, 6).map((p) => p.path).join(', ')}</span>
                {tooLong.length > 6 && ` and ${tooLong.length - 6} more`}. Raise the room's page settings first.
              </p>
            ) : !check ? (
              listFailed ? (
                <p className="flex items-center gap-2 text-destructive">
                  Couldn't list the room's pages.
                  <Button size="sm" variant="outline" className="h-7" onClick={onRetryList}>
                    Try again
                  </Button>
                </p>
              ) : (
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Checking how many pages the room keeps…
                </p>
              )
            ) : check.tooSmall ? (
              <p className="text-destructive">
                {list!.max
                  ? `This room keeps ${list!.max} pages and the ${name} has ${pages.length}. Its firmware needs updating first.`
                  : `This room's firmware serves only its home page. It needs updating first.`}
              </p>
            ) : check.short ? (
              <div className="space-y-2 rounded-md border p-3">
                <p>
                  The {name} needs {check.needed} free pages and the room has {check.free}.{' '}
                  {check.others.length === 1 ? "This page isn't part of it:" : `These ${check.others.length} pages aren't part of it:`}{' '}
                  <span className="font-mono">{check.others.slice(0, 8).join(', ')}</span>
                  {check.others.length > 8 && ` and ${check.others.length - 8} more`}.
                </p>
                <div className="flex items-center gap-2">
                  <Checkbox id="site-remove-others" checked={removeOthers} onCheckedChange={(v) => setRemoveOthers(v === true)} />
                  <Label htmlFor="site-remove-others" className="font-normal">
                    Delete them first
                  </Label>
                </div>
              </div>
            ) : (
              <p className="text-muted-foreground">
                The room has space: it keeps {list!.max} pages.
              </p>
            )}
          </div>
        )}

        {phase !== 'review' && current && (
          <div className="space-y-2 text-sm">
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <div className="h-full bg-primary transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
            </div>
            <p aria-live="polite">
              {phase === 'running' ? (current.kind === 'rm' ? 'Deleting ' : 'Sending ') : 'Stopped at '}
              <span className="font-mono">{current.path}</span>
              <span className="text-muted-foreground">
                {' '}
                · page {Math.min(pagesDone + 1, pages.length)} of {pages.length} · {done} of {total} packets
                {phase === 'running' && left !== null && ` · about ${left < 90 ? `${left} s` : `${Math.round(left / 60)} min`} left`}
              </span>
            </p>
            {error && <p className="text-destructive">{error}</p>}
            {phase === 'stopped' && (
              <p className="text-muted-foreground">
                {pagesDone} of {pages.length} pages are on the room. Carrying on starts at <span className="font-mono">{current.path}</span>.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          {phase === 'review' && (
            <>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={!canStart} onClick={start}>
                {removeOthers && check?.short ? `Delete ${check.others.length} and upload` : 'Upload'}
              </Button>
            </>
          )}
          {phase === 'running' && (
            <Button variant="outline" onClick={() => (stop.current = true)}>
              Stop after this page
            </Button>
          )}
          {phase === 'stopped' && (
            <>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Button onClick={() => void run(next, steps)}>Carry on</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
