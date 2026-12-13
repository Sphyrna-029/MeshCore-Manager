// Custom WebGL layers for the 3D view: the point-to-point profile (line of sight, first Fresnel zone as a
// see-through tube, a curtain down to the ground, the masts) and the radio shadow of the selected coverage
// site (how high a receiver must be to see the antenna). They project with MapLibre's own shader code (flat
// map or globe); positions are in the units of one map tile (precise close up), heights in metres, scaled
// like the terrain.
// Ported from map.meshcore.io (src/webgl-layer.js, src/profile-3d.js, src/coverage-3d.js),
// MIT License, Copyright (c) 2025 Rastislav Vysoky.
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl'
import { FRESNEL_CLEAR, type ProfileSample, type ShadowGrid } from '@/lib/coverage'

const EXTENT = 8192

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 fragColor;
void main() {
  fragColor = vec4(v_color.rgb * v_color.a, v_color.a);
}`

type GL = WebGL2RenderingContext
type ShaderData = CustomRenderMethodInput['shaderData']
interface Tile {
  z: number
  x: number
  y: number
}

function compile(gl: GL, vertexSource: string, fragmentSource: string) {
  const program = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link')
  return program
}

/** Programs compiled once per projection variant (MapLibre's prelude differs between mercator and globe). */
class ProgramCache<K extends string> {
  private variants = new Map<string, Record<K, WebGLProgram>>()
  constructor(private bodies: Record<K, string>) {}
  get(gl: GL, { variantName, vertexShaderPrelude, define }: ShaderData) {
    let programs = this.variants.get(variantName)
    if (!programs) {
      programs = {} as Record<K, WebGLProgram>
      for (const [name, body] of Object.entries(this.bodies) as Array<[K, string]>) {
        programs[name] = compile(gl, `#version 300 es\n${vertexShaderPrelude}\n${define}\n${body}`, FRAGMENT_SHADER)
      }
      this.variants.set(variantName, programs)
    }
    return programs
  }
  delete(gl: GL) {
    for (const programs of this.variants.values()) for (const p of Object.values(programs)) gl.deleteProgram(p as WebGLProgram)
    this.variants.clear()
  }
}

/** A tile about as big as a box of mercator coordinates, and conversion into its units. */
function tileAround(from: { x: number; y: number }, to: { x: number; y: number }) {
  const span = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y), 1e-7)
  const z = Math.max(0, Math.min(16, Math.floor(-Math.log2(span))))
  const tiles = 2 ** z
  const tile = { z, x: Math.floor(Math.min(from.x, to.x) * tiles), y: Math.floor(Math.min(from.y, to.y) * tiles) }
  return {
    tile,
    toTile: (mx: number, my: number): [number, number] => [(mx * tiles - tile.x) * EXTENT, (my * tiles - tile.y) * EXTENT],
    unitAt: (c: MercatorCoordinate) => c.meterInMercatorCoordinateUnits() * tiles * EXTENT,
  }
}

const mercator = (lngLat: [number, number]) => MercatorCoordinate.fromLngLat(lngLat, 0)

function setProjection(gl: GL, program: WebGLProgram, args: CustomRenderMethodInput, tile: Tile) {
  const projection = args.getProjectionData({ tileID: { canonical: { z: tile.z, x: tile.x, y: tile.y }, wrap: 0 }, applyGlobeMatrix: true })
  const loc = (name: string) => gl.getUniformLocation(program, name)
  gl.uniformMatrix4fv(loc('u_projection_matrix'), false, projection.mainMatrix as Float32Array)
  gl.uniformMatrix4fv(loc('u_projection_fallback_matrix'), false, projection.fallbackMatrix as Float32Array)
  gl.uniform4f(loc('u_projection_tile_mercator_coords'), ...(projection.tileMercatorCoords as [number, number, number, number]))
  gl.uniform4f(loc('u_projection_clipping_plane'), ...(projection.clippingPlane as [number, number, number, number]))
  gl.uniform1f(loc('u_projection_transition'), projection.projectionTransition)
}

/** Float attributes ([name, size, offset] in floats) of the bound buffer; returns a function that disables them. */
function bindAttributes(gl: GL, program: WebGLProgram, attributes: Array<[string, number, number]>, stride: number) {
  const locations: number[] = []
  for (const [name, size, offset] of attributes) {
    const location = gl.getAttribLocation(program, name)
    if (location < 0) continue
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4)
    locations.push(location)
  }
  return () => locations.forEach((l) => gl.disableVertexAttribArray(l))
}

/** Keeps a custom layer on the map while show() is true; custom layers don't survive a style change. */
function keepLayer(map: MapLibreMap, layer: CustomLayerInterface, show: () => boolean, beforeId?: string) {
  function sync() {
    try {
      const on = show()
      if (on && !map.getLayer(layer.id)) map.addLayer(layer, beforeId && map.getLayer(beforeId) ? beforeId : undefined)
      else if (!on && map.getLayer(layer.id)) map.removeLayer(layer.id)
      map.triggerRepaint()
    } catch {
      /* style not ready yet: style.load calls again */
    }
  }
  map.on('style.load', sync)
  return sync
}

// ---------------------------------------------------------------------------
// Profile

const MAX_RINGS = 200
const RING_SEGMENTS = 28
const PROFILE_COLORS = {
  clear: [0.12, 0.53, 0.9],
  fresnel: [0.98, 0.66, 0.15],
  blocked: [0.9, 0.22, 0.21],
  mast: [0.2, 0.2, 0.22],
  hover: [1, 1, 1],
}
const TUBE_ALPHA = 0.3
const CURTAIN_ALPHA = [0.22, 0.03]
const LINE_WIDTH = 3
const MAST_WIDTH = 2

// screen-space wide lines: each vertex knows the other end of its segment and its side (-1, 1)
const LINE_VERTEX = `
uniform vec2 u_viewport;
uniform float u_width;
in vec3 a_pos;
in vec3 a_other;
in float a_side;
in vec4 a_color;
out vec4 v_color;
void main() {
  vec4 p = projectTileFor3D(a_pos.xy, a_pos.z);
  vec4 o = projectTileFor3D(a_other.xy, a_other.z);
  vec2 dir = normalize((o.xy / o.w - p.xy / p.w) * u_viewport);
  vec2 normal = vec2(-dir.y, dir.x);
  p.xy += normal * a_side * u_width / u_viewport * p.w;
  gl_Position = p;
  v_color = a_color;
}`
const TUBE_VERTEX = `
in vec3 a_pos;
in vec4 a_color;
out vec4 v_color;
void main() {
  gl_Position = projectTileFor3D(a_pos.xy, a_pos.z);
  v_color = a_color;
}`
const clearanceColor = (ratio: number) => (ratio >= FRESNEL_CLEAR ? PROFILE_COLORS.clear : ratio >= 0 ? PROFILE_COLORS.fresnel : PROFILE_COLORS.blocked)

export interface Profile3d {
  a: [number, number]
  b: [number, number]
  samples: ProfileSample[]
  hover: number | null
}

function buildProfileGeometry({ a, b, samples, hover }: Profile3d, exaggeration: number) {
  const start = mercator(a)
  const end = mercator(b)
  const { tile, toTile, unitAt } = tileAround(start, end)
  const unit = unitAt(start)
  const [ax, ay] = toTile(start.x, start.y)
  const [bx, by] = toTile(end.x, end.y)
  const dx = bx - ax
  const dy = by - ay
  const length = Math.hypot(dx, dy) || 1
  const nx = -dy / length
  const ny = dx / length
  const last = samples.length - 1
  const distance = samples[last].x || 1
  const at = (s: ProfileSample): [number, number] => [ax + (dx * s.x) / distance, ay + (dy * s.x) / distance]
  // the map's terrain has no earth bulge: take it off the line instead
  const height = (s: ProfileSample) => (s.los - s.bulge) * exaggeration
  const groundHeight = (s: ProfileSample) => (s.ground - s.bulge) * exaggeration

  const step = Math.max(1, Math.ceil(last / MAX_RINGS))
  const rings: number[] = []
  for (let i = 0; i <= last; i += step) rings.push(i)
  if (rings.at(-1) !== last) rings.push(last)
  const worst = rings.map((i, r) => {
    const to = rings[r + 1] ?? last
    let ratio = Infinity
    for (let j = i; j <= to; j++) {
      const s = samples[j]
      if (s.fresnel > 0) ratio = Math.min(ratio, (s.los - s.top) / s.fresnel)
      else if (s.top > s.los) ratio = Math.min(ratio, -1)
    }
    return ratio
  })

  const tube: number[] = []
  rings.forEach((i, r) => {
    const s = samples[i]
    const [cx, cy] = at(s)
    const cz = height(s)
    const color = clearanceColor(worst[r])
    for (let k = 0; k <= RING_SEGMENTS; k++) {
      const angle = (2 * Math.PI * k) / RING_SEGMENTS
      const across = Math.cos(angle) * s.fresnel * unit
      const light = 0.8 + 0.35 * Math.sin(angle)
      tube.push(cx + nx * across, cy + ny * across, cz + Math.sin(angle) * s.fresnel * exaggeration, color[0] * light, color[1] * light, color[2] * light, TUBE_ALPHA)
    }
  })
  const indices: number[] = []
  const row = RING_SEGMENTS + 1
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < RING_SEGMENTS; k++) {
      const p = r * row + k
      const q = p + row
      indices.push(p, q, p + 1, p + 1, q, q + 1)
    }
  }
  const curtainStart = tube.length / 7
  rings.forEach((i, r) => {
    const s = samples[i]
    const [cx, cy] = at(s)
    const color = clearanceColor(worst[r])
    tube.push(cx, cy, height(s), color[0], color[1], color[2], CURTAIN_ALPHA[0])
    tube.push(cx, cy, Math.min(height(s), groundHeight(s)), color[0], color[1], color[2], CURTAIN_ALPHA[1])
  })
  for (let r = 0; r < rings.length - 1; r++) {
    const p = curtainStart + r * 2
    indices.push(p, p + 1, p + 2, p + 2, p + 1, p + 3)
  }

  const lines = { data: [] as number[], widths: [] as number[] }
  const segment = (from: number[], to: number[], color: number[], width: number) => {
    for (const [p, o, side] of [
      [from, to, 1],
      [from, to, -1],
      [to, from, -1],
      [to, from, 1],
    ] as Array<[number[], number[], number]>) {
      lines.data.push(...p, ...o, side, ...color, 1)
    }
    lines.widths.push(width)
  }
  for (let r = 0; r < rings.length - 1; r++) {
    const s = samples[rings[r]]
    const t = samples[rings[r + 1]]
    segment([...at(s), height(s)], [...at(t), height(t)], worst[r] < 0 ? PROFILE_COLORS.blocked : PROFILE_COLORS.clear, LINE_WIDTH)
  }
  for (const s of [samples[0], samples[last]]) {
    if (s.los - s.ground > 0.5) segment([...at(s), groundHeight(s)], [...at(s), height(s)], PROFILE_COLORS.mast, MAST_WIDTH)
  }
  if (hover !== null && samples[hover]) {
    const s = samples[hover]
    segment([...at(s), groundHeight(s)], [...at(s), height(s) + s.fresnel * exaggeration], PROFILE_COLORS.hover, MAST_WIDTH)
  }
  // more than 65k vertices would need 32-bit indices: rings are capped, so this stays small
  return { tile, tube: new Float32Array(tube), indices: new Uint16Array(indices), lines: { data: new Float32Array(lines.data), widths: lines.widths } }
}

type ProfileGeometry = ReturnType<typeof buildProfileGeometry> & { exaggeration: number }

class Profile3dLayer implements CustomLayerInterface {
  id = 'profile-3d'
  type = 'custom' as const
  renderingMode = '3d' as const
  profile: Profile3d | null = null
  private geometry: ProfileGeometry | null = null
  private uploaded: ProfileGeometry | null = null
  private map!: MapLibreMap
  private buffers!: { tube: WebGLBuffer; indices: WebGLBuffer; lines: WebGLBuffer }
  private programs = new ProgramCache({ line: LINE_VERTEX, tube: TUBE_VERTEX })

  setProfile(profile: Profile3d | null) {
    this.profile = profile
    this.geometry = null
  }
  onAdd(map: MapLibreMap, gl: GL) {
    this.map = map
    this.buffers = { tube: gl.createBuffer()!, indices: gl.createBuffer()!, lines: gl.createBuffer()! }
    this.uploaded = null
  }
  onRemove(_map: MapLibreMap, gl: GL) {
    for (const buffer of Object.values(this.buffers)) gl.deleteBuffer(buffer)
    this.programs.delete(gl)
  }
  private upload(gl: GL) {
    const exaggeration = this.map.getTerrain()?.exaggeration ?? 1
    if (!this.geometry || exaggeration !== this.geometry.exaggeration) this.geometry = { ...buildProfileGeometry(this.profile!, exaggeration), exaggeration }
    if (this.uploaded === this.geometry) return
    const { tube, indices, lines } = this.geometry
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.tube)
    gl.bufferData(gl.ARRAY_BUFFER, tube, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.indices)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.lines)
    gl.bufferData(gl.ARRAY_BUFFER, lines.data, gl.STATIC_DRAW)
    this.uploaded = this.geometry
  }
  render(gl: GL | WebGLRenderingContext, args: CustomRenderMethodInput) {
    if (!this.profile || !('bindVertexArray' in gl)) return
    // the index buffer binding belongs to the bound vertex array: not one of MapLibre's
    gl.bindVertexArray(null)
    this.upload(gl)
    const { tile, indices, lines } = this.geometry!
    const programs = this.programs.get(gl, args.shaderData)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.disable(gl.CULL_FACE)

    // the line and the masts first (they write depth), then the see-through tube over them
    gl.depthMask(true)
    gl.useProgram(programs.line)
    setProjection(gl, programs.line, args, tile)
    gl.uniform2f(gl.getUniformLocation(programs.line, 'u_viewport'), gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2)
    const widthLocation = gl.getUniformLocation(programs.line, 'u_width')
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.lines)
    let release = bindAttributes(
      gl,
      programs.line,
      [
        ['a_pos', 3, 0],
        ['a_other', 3, 3],
        ['a_side', 1, 6],
        ['a_color', 4, 7],
      ],
      11,
    )
    const pixelRatio = devicePixelRatio || 1
    lines.widths.forEach((width, i) => {
      gl.uniform1f(widthLocation, (width * pixelRatio) / 2)
      gl.drawArrays(gl.TRIANGLE_STRIP, i * 4, 4)
    })
    release()

    gl.depthMask(false)
    gl.useProgram(programs.tube)
    setProjection(gl, programs.tube, args, tile)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.tube)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.indices)
    release = bindAttributes(
      gl,
      programs.tube,
      [
        ['a_pos', 3, 0],
        ['a_color', 4, 3],
      ],
      7,
    )
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0)
    release()
    gl.depthMask(true)
  }
}

/** The profile in the 3D view: shown while `is3d()` and there's a profile. */
export function createProfile3d(map: MapLibreMap, is3d: () => boolean, beforeId?: string) {
  const layer = new Profile3dLayer()
  const sync = keepLayer(map, layer, () => is3d() && !!layer.profile, beforeId)
  return {
    set(profile: Profile3d | null) {
      layer.setProfile(profile)
      sync()
    },
    sync,
  }
}

// ---------------------------------------------------------------------------
// Radio shadow

// depth (m) -> colour, opacity: fades in above the ground, out where it's too high to be of use
const SHADOW_COLOR_STOPS: Array<[number, number[]]> = [
  [5, [0.35, 0.8, 0.95]],
  [30, [0.25, 0.45, 0.95]],
  [100, [0.45, 0.25, 0.8]],
]
const SHADOW_ALPHA_STOPS: Array<[number, number]> = [
  [5, 0],
  [15, 0.4],
  [100, 0.4],
  [200, 0],
]
export const SHADOW_LEGEND = SHADOW_COLOR_STOPS.map(([depth, [r, g, b]]) => ({ depth, color: `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})` }))

function interpolateColor(value: number) {
  const stops = SHADOW_COLOR_STOPS
  if (value <= stops[0][0]) return stops[0][1]
  for (let i = 1; i < stops.length; i++) {
    const [to, b] = stops[i]
    if (value <= to) {
      const [from, a] = stops[i - 1]
      const t = (value - from) / (to - from)
      return a.map((v, k) => v + (b[k] - v) * t)
    }
  }
  return stops[stops.length - 1][1]
}
function interpolateAlpha(value: number) {
  const stops = SHADOW_ALPHA_STOPS
  if (value <= stops[0][0]) return stops[0][1]
  for (let i = 1; i < stops.length; i++) {
    const [to, b] = stops[i]
    if (value <= to) {
      const [from, a] = stops[i - 1]
      return a + ((b - a) * (value - from)) / (to - from)
    }
  }
  return stops[stops.length - 1][1]
}

function buildShadowGeometry({ depth, ground, cells, left, top, size, worldSize }: ShadowGrid, exaggeration: number) {
  const toMercator = (cx: number, cy: number) => ({ x: (left + (cx * size) / cells) / worldSize, y: (top + (cy * size) / cells) / worldSize })
  const { tile, toTile } = tileAround(toMercator(0, 0), toMercator(cells, cells))
  const vertices = new Float32Array(cells * cells * 7)
  const shows = new Uint8Array(cells * cells)
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const i = cy * cells + cx
      const d = depth[i]
      if (Number.isNaN(d)) continue
      const { x, y } = toMercator(cx + 0.5, cy + 0.5)
      const [tx, ty] = toTile(x, y)
      const alpha = interpolateAlpha(d)
      const color = interpolateColor(d)
      vertices.set([tx, ty, (ground[i] + d) * exaggeration, color[0], color[1], color[2], alpha], i * 7)
      shows[i] = alpha > 0 ? 2 : 1
    }
  }
  const indices: number[] = []
  for (let cy = 0; cy < cells - 1; cy++) {
    for (let cx = 0; cx < cells - 1; cx++) {
      const p = cy * cells + cx
      const q = p + cells
      const corners = [shows[p], shows[p + 1], shows[q], shows[q + 1]]
      // all four with a height, at least one of them above the ground
      if (corners.includes(0) || !corners.includes(2)) continue
      indices.push(p, q, p + 1, p + 1, q, q + 1)
    }
  }
  return { tile, vertices, indices: new Uint32Array(indices) }
}

type ShadowGeometry = ReturnType<typeof buildShadowGeometry> & { exaggeration: number }

class Coverage3dLayer implements CustomLayerInterface {
  id = 'coverage-3d'
  type = 'custom' as const
  renderingMode = '3d' as const
  shadow: ShadowGrid | null = null
  private geometry: ShadowGeometry | null = null
  private uploaded: ShadowGeometry | null = null
  private map!: MapLibreMap
  private buffers!: { vertices: WebGLBuffer; indices: WebGLBuffer }
  private programs = new ProgramCache({ sheet: TUBE_VERTEX })

  setShadow(shadow: ShadowGrid | null) {
    if (shadow === this.shadow) return
    this.shadow = shadow
    this.geometry = null
  }
  onAdd(map: MapLibreMap, gl: GL) {
    this.map = map
    this.buffers = { vertices: gl.createBuffer()!, indices: gl.createBuffer()! }
    this.uploaded = null
  }
  onRemove(_map: MapLibreMap, gl: GL) {
    for (const buffer of Object.values(this.buffers)) gl.deleteBuffer(buffer)
    this.programs.delete(gl)
  }
  private upload(gl: GL) {
    const exaggeration = this.map.getTerrain()?.exaggeration ?? 1
    if (!this.geometry || exaggeration !== this.geometry.exaggeration) this.geometry = { ...buildShadowGeometry(this.shadow!, exaggeration), exaggeration }
    if (this.uploaded === this.geometry) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.vertices)
    gl.bufferData(gl.ARRAY_BUFFER, this.geometry.vertices, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.indices)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.geometry.indices, gl.STATIC_DRAW)
    this.uploaded = this.geometry
  }
  render(gl: GL | WebGLRenderingContext, args: CustomRenderMethodInput) {
    if (!this.shadow || !('bindVertexArray' in gl)) return
    gl.bindVertexArray(null)
    this.upload(gl)
    const { tile, indices } = this.geometry!
    if (!indices.length) return
    const { sheet } = this.programs.get(gl, args.shaderData)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)

    gl.useProgram(sheet)
    setProjection(gl, sheet, args, tile)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.vertices)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.indices)
    const release = bindAttributes(
      gl,
      sheet,
      [
        ['a_pos', 3, 0],
        ['a_color', 4, 3],
      ],
      7,
    )
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_INT, 0)
    release()
    gl.depthMask(true)
  }
}

/** The selected site's radio shadow in the 3D view: shown while `is3d()` and there's a shadow grid. */
export function createCoverage3d(map: MapLibreMap, is3d: () => boolean, beforeId?: string) {
  const layer = new Coverage3dLayer()
  const sync = keepLayer(map, layer, () => is3d() && !!layer.shadow, beforeId)
  return {
    set(shadow: ShadowGrid | null) {
      layer.setShadow(shadow)
      sync()
    },
    sync,
  }
}
