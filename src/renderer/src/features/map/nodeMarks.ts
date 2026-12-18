/**
 * The node markers. A busy mesh changes a node every few seconds, and redrawing all of them each time stalls the map
 * (every marker is re-sent to the map's worker and every tile re-cut). So only the nodes that changed are sent, at most
 * once a second, and not while the map moves: a change heard mid-pan waits until the map comes to rest.
 */
import type { GeoJSONFeatureDiff, GeoJSONSource, GeoJSONSourceDiff, Map as MapLibre } from 'maplibre-gl'
import type { Feature, FeatureCollection, Point } from 'geojson'

/** What a marker shows. The source promotes `key` to the feature's id, which `updateData` needs. */
export interface NodeProps {
  key: string
  name: string
  type: number
  /** Bars of an estimated link to the selected site: -1 when not estimating. */
  reach: number
  /** Heard advertising, not in contacts. */
  heard: boolean
}

export interface NodeMark {
  lon: number
  lat: number
  props: NodeProps
}

const MIN_GAP_MS = 1000

const PROPS = ['name', 'type', 'reach', 'heard'] as const

const sameProps = (a: NodeProps, b: NodeProps) => PROPS.every((k) => a[k] === b[k])

const point = (n: NodeMark): Point => ({ type: 'Point', coordinates: [n.lon, n.lat] })

const feature = (n: NodeMark): Feature<Point, NodeProps> => ({ type: 'Feature', geometry: point(n), properties: n.props })

/** What to send to turn `shown` into `next`, or null when nothing changed. */
export function nodeDiff(shown: Map<string, NodeMark>, next: Map<string, NodeMark>): GeoJSONSourceDiff | null {
  const remove: string[] = []
  const add: Feature[] = []
  const update: GeoJSONFeatureDiff[] = []
  for (const key of shown.keys()) if (!next.has(key)) remove.push(key)
  for (const [key, n] of next) {
    const was = shown.get(key)
    if (!was) {
      add.push(feature(n))
      continue
    }
    const moved = was.lon !== n.lon || was.lat !== n.lat
    const changed = !sameProps(was.props, n.props)
    if (!moved && !changed) continue
    update.push({
      id: key,
      ...(moved && { newGeometry: point(n) }),
      ...(changed && { addOrUpdateProperties: PROPS.map((k) => ({ key: k, value: n.props[k] })) }),
    })
  }
  if (!remove.length && !add.length && !update.length) return null
  return { remove, add, update }
}

export function createNodeMarks(map: MapLibre, sourceId: string) {
  /** The source drawn into, and what it holds. A new style brings a new, empty source. */
  let source: GeoJSONSource | undefined
  let shown = new Map<string, NodeMark>()
  let wanted: Map<string, NodeMark> | null = null
  let timer = 0
  let last = -Infinity
  let held = false

  const current = () => map.getSource(sourceId) as GeoJSONSource | undefined

  const resume = () => {
    held = false
    schedule()
  }

  function schedule() {
    // A new source is filled straight away; changes to one already drawn wait their turn.
    const fresh = current() !== source
    if (timer || !wanted || (held && !fresh)) return
    timer = window.setTimeout(flush, fresh ? 0 : Math.max(0, last + MIN_GAP_MS - performance.now()))
  }

  function flush() {
    timer = 0
    const src = current()
    if (!wanted || !src) return
    if (src !== source) {
      source = src
      shown = wanted
      wanted = null
      last = performance.now()
      const all: FeatureCollection = { type: 'FeatureCollection', features: [...shown.values()].map(feature) }
      void src.setData(all)
      return
    }
    if (map.isMoving()) {
      if (!held) map.once('moveend', resume)
      held = true
      return
    }
    const diff = nodeDiff(shown, wanted)
    shown = wanted
    wanted = null
    if (!diff) return
    last = performance.now()
    void src.updateData(diff)
  }

  return {
    /** The markers that should be on the map, by node key. */
    set(marks: Map<string, NodeMark>) {
      wanted = marks
      schedule()
    },
    destroy() {
      clearTimeout(timer)
      timer = 0
      map.off('moveend', resume)
      wanted = null
    },
  }
}

export type NodeMarks = ReturnType<typeof createNodeMarks>
