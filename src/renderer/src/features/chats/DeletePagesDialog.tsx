import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { removeRoomPage } from '@/lib/roomPage'
import { errorText } from '@/lib/session'
import type { RoomPages } from '@/lib/webpage'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

interface Props {
  keyHex: string
  open: boolean
  list: RoomPages | null
  listFailed: boolean
  onRetryList: () => void
  /** A page with edits in the editor that aren't published. */
  unsaved?: string
  onClose: () => void
  /** Pages were deleted from the room, these ones. */
  onDeleted: (paths: string[]) => void
}

/**
 * Deletes the pages an admin ticks. A filter narrows the list, so a whole section (`/t`) or everything can go at once.
 * Over the mesh each page is a command to the room, so it shows its progress, and can stop and carry on.
 */
export function DeletePagesDialog({ keyHex, open, list, listFailed, onRetryList, unsaved, onClose, onDeleted }: Props) {
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [phase, setPhase] = useState<'pick' | 'running' | 'stopped'>('pick')
  const [plan, setPlan] = useState<string[]>([])
  const [next, setNext] = useState(0)
  const [error, setError] = useState('')
  const [rate, setRate] = useState<number | null>(null)
  const stop = useRef(false)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setPicked(new Set())
    setPhase('pick')
    setPlan([])
    setNext(0)
    setError('')
    setRate(null)
  }, [open])

  /** The pages an admin added, home first: a built-in page can't be deleted. */
  const pages = useMemo(
    () => (list?.pages ?? []).filter((p) => !p.builtIn).sort((a, b) => (a.path === '/' ? -1 : b.path === '/' ? 1 : a.path.localeCompare(b.path))),
    [list],
  )
  // "/t" is a section: the paths that start with it. Anything else is looked for anywhere in a path.
  const q = query.trim().toLowerCase()
  const shown = q ? pages.filter((p) => (q.startsWith('/') ? p.path.toLowerCase().startsWith(q) : p.path.toLowerCase().includes(q))) : pages
  const allShown = shown.length > 0 && shown.every((p) => picked.has(p.path))

  function toggle(path: string, on: boolean) {
    const s = new Set(picked)
    if (on) s.add(path)
    else s.delete(path)
    setPicked(s)
  }
  function toggleShown(on: boolean) {
    const s = new Set(picked)
    for (const p of shown) {
      if (on) s.add(p.path)
      else s.delete(p.path)
    }
    setPicked(s)
  }

  async function run(from: number, paths: string[]) {
    setPhase('running')
    setError('')
    stop.current = false
    const deleted: string[] = []
    const t0 = performance.now()
    for (let i = from; i < paths.length; i++) {
      setNext(i)
      if (stop.current) {
        setPhase('stopped')
        onDeleted(deleted)
        return
      }
      try {
        await removeRoomPage(keyHex, paths[i]).catch((e) => {
          if (!/no added page/.test(errorText(e))) throw e // gone already: its reply was lost last time
        })
      } catch (e) {
        setError(errorText(e))
        setPhase('stopped')
        onDeleted(deleted)
        return
      }
      deleted.push(paths[i])
      setRate(deleted.length / ((performance.now() - t0) / 1000))
    }
    setNext(paths.length)
    onDeleted(deleted)
    toast.success(paths.length === 1 ? `Deleted ${paths[0]}` : `Deleted ${paths.length} pages`, {
      description: paths.includes('/') ? 'The room serves its built-in home page again.' : undefined,
    })
    onClose()
  }

  function start() {
    // The home page last: until then it still links to the pages that are left.
    const paths = [...picked].sort((a, b) => (a === '/' ? 1 : b === '/' ? -1 : a.localeCompare(b)))
    setPlan(paths)
    void run(0, paths)
  }

  const left = rate && plan.length > next ? Math.round((plan.length - next) / rate) : null
  const current = plan[Math.min(next, plan.length - 1)]
  const count = picked.size

  return (
    <Dialog open={open} onOpenChange={(o) => !o && phase !== 'running' && onClose()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={phase !== 'running'}>
        <DialogHeader>
          <DialogTitle>{phase === 'pick' ? 'Delete pages' : phase === 'running' ? 'Deleting pages' : 'Stopped'}</DialogTitle>
          <DialogDescription>
            Each page is one command to the room, so over the mesh deleting many takes a while. You can stop and carry on later.
          </DialogDescription>
        </DialogHeader>

        {phase === 'pick' &&
          (!list ? (
            listFailed ? (
              <p className="flex items-center gap-2 text-sm text-destructive">
                Couldn't list the room's pages.
                <Button size="sm" variant="outline" className="h-7" onClick={onRetryList}>
                  Try again
                </Button>
              </p>
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Listing the room's pages…
              </p>
            )
          ) : !pages.length ? (
            <p className="text-sm text-muted-foreground">There are no added pages. A room's built-in home page can't be deleted.</p>
          ) : (
            <div className="min-w-0 space-y-2 text-sm">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter, like /t or rssi" aria-label="Filter pages" className="h-8 pl-8 font-mono" />
              </div>
              <div className="flex items-center justify-between gap-3 px-1">
                <label className="flex items-center gap-2">
                  <Checkbox checked={allShown} disabled={!shown.length} onCheckedChange={(v) => toggleShown(v === true)} aria-label="Select all shown" />
                  {q ? (shown.length === 1 ? 'The 1 match' : `All ${shown.length} matches`) : `All ${plural(shown.length, 'page')}`}
                </label>
                <span className="text-xs text-muted-foreground">{count ? `${count} picked` : 'None picked'}</span>
              </div>
              <ul className="max-h-72 overflow-y-auto rounded-md border" aria-label="Pages">
                {shown.map((p) => (
                  <li key={p.path} className="border-b last:border-b-0">
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-accent">
                      <Checkbox checked={picked.has(p.path)} onCheckedChange={(v) => toggle(p.path, v === true)} />
                      <span className="min-w-0 flex-1 truncate font-mono">{p.path}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{p.path === '/' ? 'built-in home comes back' : plural(p.chunks, 'packet')}</span>
                    </label>
                  </li>
                ))}
                {!shown.length && <li className="px-3 py-3 text-center text-muted-foreground">No page matches.</li>}
              </ul>
              {unsaved && picked.has(unsaved) && (
                <p className="text-destructive">
                  Your unpublished edits to <span className="font-mono">{unsaved}</span> will be lost.
                </p>
              )}
            </div>
          ))}

        {phase !== 'pick' && current && (
          <div className="space-y-2 text-sm">
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={plan.length} aria-valuenow={next}>
              <div className="h-full bg-destructive transition-[width]" style={{ width: `${(next / plan.length) * 100}%` }} />
            </div>
            <p aria-live="polite">
              {phase === 'running' ? 'Deleting ' : 'Stopped at '}
              <span className="font-mono">{current}</span>
              <span className="text-muted-foreground">
                {' '}
                · {Math.min(next + 1, plan.length)} of {plan.length}
                {phase === 'running' && left !== null && ` · about ${left < 90 ? `${left} s` : `${Math.round(left / 60)} min`} left`}
              </span>
            </p>
            {error && <p className="text-destructive">{error}</p>}
            {phase === 'stopped' && (
              <p className="text-muted-foreground">
                {next} of {plan.length} deleted. Carrying on starts at <span className="font-mono">{current}</span>.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          {phase === 'pick' && (
            <>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!count} onClick={start}>
                {count === 1 ? `Delete ${[...picked][0]}` : `Delete ${plural(count, 'page')}`}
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
              <Button variant="destructive" onClick={() => void run(next, plan)}>
                Carry on
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
