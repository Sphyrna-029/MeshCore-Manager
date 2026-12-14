/**
 * Chat on the map: a speech bubble per sender, pointing at where they were. Built with DOM APIs, because names and
 * text come off the air and must not be parsed as HTML.
 */
import { Marker, type Map } from 'maplibre-gl'
import { cn } from '@/lib/utils'

export interface BubbleView {
  /** The sender, which keeps one bubble per sender as the conversation moves on. */
  who: string
  id: number
  lon: number
  lat: number
  name: string
  text: string
  time: string
  out: boolean
  /** Shows the text; otherwise only the name. */
  open: boolean
  selected: boolean
}

interface Shown {
  marker: Marker
  /** The bubble, inside the element MapLibre positions. */
  el: HTMLButtonElement
  id: number
  /** What it last drew, to skip rebuilding an unchanged bubble. */
  drawn: string
}

function fill(el: HTMLButtonElement, v: BubbleView) {
  el.className = cn(
    'relative block cursor-pointer rounded-md border text-left text-xs shadow-[0_2px_8px_rgba(0,0,0,0.08)] transition-colors duration-150',
    v.out ? 'border-transparent bg-bubble-out text-bubble-out-foreground' : 'bg-card text-card-foreground hover:border-foreground/40',
    v.open ? 'max-w-[220px] px-2 py-1.5' : 'max-w-[140px] px-1.5 py-0.5',
    v.selected && 'border-primary ring-2 ring-primary',
  )
  el.replaceChildren()
  const head = document.createElement('span')
  head.className = 'flex items-baseline gap-2'
  const name = document.createElement('span')
  name.className = 'truncate font-medium'
  name.textContent = v.name
  head.append(name)
  if (v.open) {
    const time = document.createElement('span')
    time.className = 'ml-auto shrink-0 opacity-70'
    time.textContent = v.time
    head.append(time)
  }
  el.append(head)
  if (v.open) {
    const text = document.createElement('span')
    text.className = 'mt-0.5 line-clamp-3 block break-words whitespace-pre-wrap'
    text.textContent = v.text
    el.append(text)
  }
  // The tail, pointing down at the sender's position.
  const tail = document.createElement('span')
  tail.setAttribute('aria-hidden', 'true')
  tail.className = cn(
    'absolute -bottom-[5px] left-1/2 size-2 -translate-x-1/2 rotate-45 border-r border-b',
    v.out ? 'border-transparent bg-bubble-out' : 'bg-card',
    v.selected && 'border-primary',
  )
  el.append(tail)
  el.setAttribute('aria-label', `${v.name}, ${v.time}: ${v.text}`)
  el.setAttribute('aria-pressed', String(v.selected))
}

/** Keeps one bubble per sender on the map. `onPick` gets the id of a clicked bubble's message. */
export function createChatBubbles(map: Map, onPick: (id: number) => void) {
  const shown = new globalThis.Map<string, Shown>()
  return {
    set(views: BubbleView[]) {
      const wanted = new Set(views.map((v) => v.who))
      for (const [who, s] of shown) {
        if (wanted.has(who)) continue
        s.marker.remove()
        shown.delete(who)
      }
      for (const v of views) {
        let s = shown.get(v.who)
        if (!s) {
          const el = document.createElement('button')
          el.type = 'button'
          const wrap = document.createElement('div')
          wrap.append(el)
          const marker = new Marker({ element: wrap, anchor: 'bottom', offset: [0, -6] }).setLngLat([v.lon, v.lat]).addTo(map)
          const entry: Shown = { marker, el, id: v.id, drawn: '' }
          el.addEventListener('click', (e) => {
            e.stopPropagation()
            onPick(entry.id)
          })
          s = entry
          shown.set(v.who, s)
        }
        s.id = v.id
        s.marker.setLngLat([v.lon, v.lat])
        const drawn = JSON.stringify(v)
        if (drawn !== s.drawn) {
          fill(s.el, v)
          // Newer bubbles over older ones, and the selected one over all.
          s.marker.getElement().style.zIndex = String(v.selected ? 3 : v.open ? 2 : 1)
          s.drawn = drawn
        }
      }
    },
    destroy() {
      for (const s of shown.values()) s.marker.remove()
      shown.clear()
    },
  }
}
