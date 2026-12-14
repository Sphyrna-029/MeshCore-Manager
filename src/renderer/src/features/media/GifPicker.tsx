import { useEffect, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { gifSearchReady, searchGifs, type GifResult } from '@/lib/gif'
import { toMedia } from '@/lib/media'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'

export function GifPicker({ onPick, maxBytes }: { onPick: (url: string) => void; maxBytes: number }) {
  const provider = useSettings((s) => s.gifProvider)
  useSettings((s) => s.giphyKey + s.tenorKey) // re-render when keys change
  const ready = gifSearchReady()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<GifResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState('')

  useEffect(() => {
    if (!ready) return
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        setResults(await searchGifs(q, ctrl.signal))
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setError((e as Error).message)
      } finally {
        setLoading(false)
      }
    }, q ? 350 : 0)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [q, ready])

  const linkMedia = link.trim() ? toMedia(link.trim()) : null
  const linkTooLong = new TextEncoder().encode(link.trim()).length > maxBytes

  return (
    <div className="flex h-[min(400px,60dvh)] w-[min(360px,calc(100vw-1rem))] flex-col">
      {ready ? (
        <>
          <div className="relative p-2">
            <Search className="pointer-events-none absolute top-1/2 left-4.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${provider === 'tenor' ? 'Tenor' : 'GIPHY'}`}
              className="h-8 pl-8"
            />
          </div>
          <div className="flex-1 overflow-y-auto px-2">
            {error ? (
              <p className="p-4 text-center text-sm text-destructive">{error}</p>
            ) : loading && results.length === 0 ? (
              <div className="flex h-full items-center justify-center">
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <div className="columns-3 gap-1.5">
                {results.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => onPick(g.sendUrl)}
                    className="mb-1.5 block w-full overflow-hidden rounded-md border bg-muted hover:border-ring focus-visible:outline-2 focus-visible:outline-ring"
                    title={g.title}
                  >
                    <img
                      src={g.preview}
                      alt={g.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="block w-full"
                      style={{ aspectRatio: `${g.width} / ${g.height}` }}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
            Powered by {provider === 'tenor' ? 'Tenor' : 'GIPHY'}. Only the link is sent over the mesh.
          </p>
        </>
      ) : (
        <div className="flex flex-1 flex-col justify-center gap-3 p-4 text-sm">
          <p className="font-medium">GIF search needs an API key</p>
          <p className="text-muted-foreground">
            Add a free GIPHY or Tenor key in Settings → App. You can still paste a link to any image or GIF below.
          </p>
          <Button variant="outline" size="sm" className="self-start" onClick={() => useUi.getState().set({ view: 'settings', settingsTab: 'app' })}>
            Open settings
          </Button>
        </div>
      )}
      <form
        className="flex gap-2 border-t p-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (linkMedia && !linkTooLong) onPick(link.trim())
        }}
      >
        <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste image or GIF link" className="h-8" />
        <Button type="submit" size="sm" disabled={!linkMedia || linkTooLong}>
          Send
        </Button>
      </form>
      {link.trim() && !linkMedia && <p className="px-3 pb-2 text-xs text-muted-foreground">Not a recognised image link.</p>}
      {linkTooLong && <p className="px-3 pb-2 text-xs text-destructive">Link is longer than one message allows.</p>}
    </div>
  )
}
