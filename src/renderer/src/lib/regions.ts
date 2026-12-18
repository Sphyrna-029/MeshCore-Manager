import { utf8 } from './meshcore/bytes'

/*
 * A repeater's regions (flood scopes), read and changed through its console. The repeater forwards a flood scoped to a
 * region only when that region is in its list and allowed, and an unscoped flood only when the wildcard `*` is allowed.
 * Regions form a tree, but only for tidiness: each region's own setting applies, nothing is inherited from its parent.
 * The reply formats are the firmware's (CommonCLI.cpp and RegionMap.cpp, MeshCore 1.12 and newer).
 */

/** The firmware's table size, unless it was built with another. */
export const MAX_REGIONS = 32
/** A region name's limit in bytes, without the leading '#'. */
export const MAX_NAME_BYTES = 30
/** The firmware writes at most this many bytes of a console reply, cutting the rest without a marker. */
const REPLY_MAX = 159
/** A `region list` reply leaves out names that don't fit, which can only happen once it is this long. */
const LIST_SAFE = 127

export interface Region {
  /** Without a leading '#': the firmware treats "uk" and "#uk" as the same region. Case matters. */
  name: string
  /** null: top level. */
  parent: string | null
  /** Forwards floods scoped to this region. */
  flood: boolean
}

export interface RegionSettings {
  /** Forwards floods sent without a region (the firmware's wildcard `*`). */
  unscoped: boolean
  /** Parents before children, siblings in the node's order. */
  regions: Region[]
  home: string | null
  /** undefined: the firmware has no default scope. */
  defaultScope?: string | null
  /** Some regions couldn't be read: the list is too long for the node's replies. */
  incomplete: boolean
}

/** Runs one console command on the node and resolves with its reply. */
export type Cli = (command: string) => Promise<string>

/** The node answered `region` with something other than a region list: firmware without regions, or too old to list them remotely. */
export class RegionsUnsupported extends Error {
  constructor(readonly reply: string) {
    super('This repeater’s firmware can’t list its regions over the mesh')
  }
}

const bare = (name: string) => name.replace(/^#/, '')
const clean = (reply: string) => reply.replace(/\0+$/, '')
const refused = (text: string) => /^(Err\b|Unknown command)/.test(text)

export interface TreeRead {
  unscoped: boolean
  regions: Region[]
  /** undefined: the home region's line was cut off. */
  home: string | null | undefined
  /** The reply was cut short, so regions may be missing. */
  cut: boolean
}

/**
 * Parses the reply to `region`: one line per region, one space of indent per level under the wildcard, `^` after the
 * home region's name and ` F` after each one that forwards floods, e.g. "*^ F\n nz F\n  auckland F\n  waiheke\n".
 */
export function parseTree(reply: string): TreeRead | null {
  const text = clean(reply)
  const cut = utf8(text).length >= REPLY_MAX
  let lines = text.split('\n')
  // The last line may have been cut part way.
  if (cut && !text.endsWith('\n')) lines = lines.slice(0, -1)
  const regions: Region[] = []
  const stack: string[] = [] // names by depth, the wildcard at 0
  let unscoped: boolean | undefined
  let home: string | null | undefined
  for (const line of lines) {
    if (!line.trim()) continue
    const depth = line.length - line.trimStart().length
    const [token, flag] = line.trim().split(/\s+/)
    const isHome = token.length > 1 && token.endsWith('^')
    const name = bare(isHome ? token.slice(0, -1) : token)
    if (unscoped === undefined) {
      if (depth !== 0 || name !== '*') return null
      unscoped = flag === 'F'
      if (isHome) home = null
      stack[0] = '*'
      continue
    }
    if (depth < 1 || depth > stack.length) continue
    regions.push({ name, parent: depth === 1 ? null : stack[depth - 1], flood: flag === 'F' })
    stack.length = depth
    stack[depth] = name
    if (isHome) home = name
  }
  if (unscoped === undefined) return null
  // A home region that was removed leaves no mark anywhere.
  if (home === undefined && !cut) home = null
  return { unscoped, regions, home, cut }
}

/** Parses `region list allowed|denied`: "*,nz,auckland" or "-none-". complete is false when names may have been left out. */
export function parseList(reply: string): { names: string[]; complete: boolean } | null {
  const text = clean(reply).trim()
  if (text === '-none-') return { names: [], complete: true }
  if (!text || refused(text)) return null
  return { names: text.split(',').filter(Boolean).map(bare), complete: utf8(text).length < LIST_SAFE }
}

/** Parses `region get <name>`: " auckland (nz) F", " nz F", or " nz " for one that doesn't forward floods. */
export function parseGet(reply: string): Region | null {
  const text = clean(reply).trim()
  if (!text || refused(text)) return null
  const parts = text.split(/\s+/)
  const parent = parts[1]?.match(/^\((.+)\)$/)
  return { name: bare(parts[0]), parent: parent ? bare(parent[1]) : null, flood: parts.length > 1 && parts.at(-1) === 'F' }
}

/** Parses `region home`: " home is auckland", or " home is *" when none is set. */
export function parseHome(reply: string): string | null | undefined {
  const m = clean(reply).match(/home is (?:now )?(\S+)/)
  return m ? (m[1] === '*' ? null : bare(m[1])) : undefined
}

/** Parses `region default`: " default scope is auckland" or " default scope is <null>". undefined: not supported. */
export function parseDefault(reply: string): string | null | undefined {
  const m = clean(reply).match(/default scope is (?:now )?(\S+)/)
  return m ? (m[1] === '<null>' ? null : bare(m[1])) : undefined
}

/**
 * Reads the node's regions. A list too long for one reply is filled in from `region list` and `region get`, which
 * costs a round trip per missing region.
 */
export async function readRegions(cli: Cli): Promise<RegionSettings> {
  const reply = await cli('region')
  const tree = parseTree(reply)
  if (!tree) throw new RegionsUnsupported(clean(reply).trim())
  const regions = [...tree.regions]
  let home = tree.home
  let incomplete = false
  if (tree.cut) {
    const allowed = parseList(await cli('region list allowed'))
    const denied = allowed && parseList(await cli('region list denied'))
    if (!allowed || !denied || !allowed.complete || !denied.complete) incomplete = true
    const known = new Set(regions.map((r) => r.name))
    for (const name of [...(allowed?.names ?? []), ...(denied?.names ?? [])]) {
      if (name === '*' || known.has(name)) continue
      const r = parseGet(await cli(`region get ${name}`))
      if (r && !known.has(r.name)) {
        regions.push(r)
        known.add(r.name)
      } else if (!r) incomplete = true
    }
    if (home === undefined) home = parseHome(await cli('region home'))
  }
  const defaultScope = parseDefault(await cli('region default'))
  return { unscoped: tree.unscoped, regions: inTreeOrder(regions), home: home ?? null, defaultScope, incomplete }
}

export interface RegionRow extends Region {
  depth: number
  /** Has regions inside it, which the firmware won't let you remove it before. */
  hasChildren: boolean
}

/** The regions as the rows of a tree, depth first. A region whose parent isn't known goes at the top level. */
export function regionRows(regions: Region[]): RegionRow[] {
  const names = new Set(regions.map((r) => r.name))
  const children = new Map<string | null, Region[]>()
  for (const r of regions) {
    const p = r.parent !== null && names.has(r.parent) && r.parent !== r.name ? r.parent : null
    children.set(p, [...(children.get(p) ?? []), r])
  }
  const rows: RegionRow[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null, depth: number) => {
    for (const r of children.get(parent) ?? []) {
      if (seen.has(r.name)) continue
      seen.add(r.name)
      rows.push({ ...r, depth, hasChildren: (children.get(r.name)?.length ?? 0) > 0 })
      walk(r.name, depth + 1)
    }
  }
  walk(null, 0)
  // A loop of parents (which the firmware doesn't allow) would leave regions out: show them rather than lose them.
  for (const r of regions) if (!seen.has(r.name)) rows.push({ ...r, depth: 0, hasChildren: false })
  return rows
}

const inTreeOrder = (regions: Region[]): Region[] => regionRows(regions).map(({ name, parent, flood }) => ({ name, parent, flood }))

export type RegionEdit =
  /** name '*': floods sent without a region. */
  | { kind: 'flood'; name: string; on: boolean }
  | { kind: 'add'; name: string; parent: string | null }
  | { kind: 'remove'; name: string }
  | { kind: 'home'; name: string | null }
  | { kind: 'default'; name: string | null }
  | { kind: 'save' }

export function editCommand(e: RegionEdit): string {
  switch (e.kind) {
    case 'flood':
      return `region ${e.on ? 'allowf' : 'denyf'} ${e.name}`
    case 'add':
      return e.parent ? `region put ${e.name} ${e.parent}` : `region put ${e.name}`
    case 'remove':
      return `region remove ${e.name}`
    case 'home':
      return `region home ${e.name ?? '*'}`
    case 'default':
      return `region default ${e.name ?? '<null>'}`
    case 'save':
      return 'region save'
  }
}

/** The settings after the node has accepted an edit, as the firmware changes them. */
export function applyEdit(s: RegionSettings, e: RegionEdit): RegionSettings {
  switch (e.kind) {
    case 'flood':
      if (e.name === '*') return { ...s, unscoped: e.on }
      return { ...s, regions: s.regions.map((r) => (r.name === e.name ? { ...r, flood: e.on } : r)) }
    case 'add': {
      // Putting a name that's there already moves it, and turns forwarding on.
      const added = { name: e.name, parent: e.parent, flood: true }
      const there = s.regions.some((r) => r.name === e.name)
      const regions = there ? s.regions.map((r) => (r.name === e.name ? added : r)) : [...s.regions, added]
      return { ...s, regions: inTreeOrder(regions) }
    }
    case 'remove':
      return {
        ...s,
        regions: s.regions.filter((r) => r.name !== e.name),
        home: s.home === e.name ? null : s.home,
        defaultScope: s.defaultScope === e.name ? null : s.defaultScope,
      }
    case 'home':
      return { ...s, home: e.name }
    case 'default':
      // The firmware turns forwarding on for the default scope's region.
      return { ...s, defaultScope: e.name, regions: s.regions.map((r) => (r.name === e.name ? { ...r, flood: true } : r)) }
    case 'save':
      return s
  }
}

/** Whether the node has stored everything once this edit is done: setting the default scope saves the whole list. */
export const savesAll = (e: RegionEdit) => e.kind === 'save' || e.kind === 'default'

const ERRORS: Record<string, string> = {
  'Err - unknown region': 'The repeater doesn’t have that region. Refresh to see its current list.',
  'Err - not found': 'The repeater doesn’t have that region. Refresh to see its current list.',
  'Err - not empty': 'Remove the regions inside it first.',
  'Err - unknown parent': 'The repeater doesn’t have that parent region. Refresh to see its current list.',
  'Err - unable to put': `The repeater couldn’t add it. Its list may be full (it holds ${MAX_REGIONS}).`,
  'Err - region table full': `The repeater’s region list is full (it holds ${MAX_REGIONS}).`,
  'Err - save failed': 'The repeater couldn’t write to its storage.',
  'Unknown command': 'This repeater’s firmware doesn’t support regions.',
}

/**
 * The reply to an edit, or an error with the node's reason when it refused. A removal the node can't find is done: a
 * command whose reply was lost is sent again, and the second finds the region already gone.
 */
export function checkReply(reply: string, e?: RegionEdit): string {
  const text = clean(reply).trim()
  if (e?.kind === 'remove' && text === 'Err - not found') return text
  if (refused(text)) throw new Error(ERRORS[text] ?? text)
  return text
}

/** Why a new region name won't do, or null when it will. Empty input is not a problem, just not ready. */
export function nameProblem(input: string, regions: Region[]): string | null {
  const name = bare(input.trim())
  if (!name) return null
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) return 'Use letters, numbers, - and _ only.'
  if (utf8(name).length > MAX_NAME_BYTES) return `Too long: ${MAX_NAME_BYTES} characters at most.`
  if (regions.some((r) => r.name === name)) return `#${name} is already in the list.`
  return null
}

export const regionName = (input: string) => bare(input.trim())
