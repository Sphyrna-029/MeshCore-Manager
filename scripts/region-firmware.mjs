// A repeater's region table and its `region` console commands, as MeshCore firmware has them (RegionMap.cpp and
// CommonCLI.cpp, 1.12 and newer), down to the reply strings and the 160-byte reply buffer. Used by the mock radio and
// by the tests of the app's region reader.

const DENY_FLOOD = 1
const MAX_REGIONS = 32
const REPLY_SIZE = 160

const skipHash = (n) => (n.startsWith('#') ? n.slice(1) : n)
const isNameChar = (c) => c === '-' || c === '$' || c === '#' || (c >= '0' && c <= '9') || c >= 'A'
const bytes = (s) => new TextEncoder().encode(s).length

/** At most REPLY_SIZE - 1 bytes, cut without a marker, as the firmware's BufStream does. */
function capped(s) {
  const b = new TextEncoder().encode(s)
  return b.length < REPLY_SIZE ? s : new TextDecoder().decode(b.subarray(0, REPLY_SIZE - 1))
}

/**
 * `tree` lists regions as [name, parent | null, flood], parents first. `home` and `defaultScope` name one of them.
 */
export function createRegionNode({ unscoped = true, tree = [], home = null, defaultScope = null } = {}) {
  const wildcard = { id: 0, parent: 0, flags: unscoped ? 0 : DENY_FLOOD, name: '*' }
  const regions = []
  let nextId = 1
  let homeId = 0
  let defaultId = 0

  const findByName = (name) => {
    if (name === '*') return wildcard
    const n = skipHash(name)
    return regions.find((r) => skipHash(r.name) === n) ?? null
  }
  const findByNamePrefix = (prefix) => {
    if (prefix === '*') return wildcard
    const p = skipHash(prefix)
    let partial = null
    for (const r of regions) {
      if (skipHash(r.name) === p) return r
      if (skipHash(r.name).startsWith(p)) partial = r
    }
    return partial
  }
  const findById = (id) => (id === 0 ? wildcard : (regions.find((r) => r.id === id) ?? null))
  const putRegion = (name, parentId) => {
    if (![...name].every(isNameChar)) return null
    let r = findByName(name)
    if (r) {
      if (r.id === parentId) return null
      r.parent = parentId
    } else {
      if (regions.length >= MAX_REGIONS) return null
      r = { id: nextId++, parent: parentId, flags: DENY_FLOOD, name: name.slice(0, 30) }
      regions.push(r)
    }
    return r
  }
  const removeRegion = (r) => {
    if (r.id === 0 || regions.some((x) => x.parent === r.id)) return false
    regions.splice(regions.indexOf(r), 1)
    return true
  }
  const exportTree = () => {
    let out = ''
    const walk = (r, indent) => {
      out += `${' '.repeat(indent)}${skipHash(r.name)}${r.id === homeId ? '^' : ''}${r.flags & DENY_FLOOD ? '' : ' F'}\n`
      for (const c of regions) if (c.parent === r.id) walk(c, indent + 1)
    }
    walk(wildcard, 0)
    return capped(out)
  }
  const exportNames = (denied) => {
    const matches = (r) => (denied ? r.flags & DENY_FLOOD : !(r.flags & DENY_FLOOD))
    let out = matches(wildcard) ? '*,' : ''
    for (const r of regions) {
      const n = skipHash(r.name)
      if (matches(r) && bytes(out) + bytes(n) + 2 < REPLY_SIZE) out += `${n},`
    }
    return out.replace(/,$/, '')
  }

  for (const [name, parent, flood] of tree) {
    const r = putRegion(name, parent ? findByName(parent).id : 0)
    r.flags = flood ? 0 : DENY_FLOOD
  }
  if (home) homeId = findByName(home).id
  if (defaultScope) defaultId = findByName(defaultScope).id

  /** The reply to one `region ...` command line. */
  function command(line) {
    const words = line.trim().split(/ +/)
    const parts = [...words.slice(0, 3), ...(words.length > 3 ? [words.slice(3).join(' ')] : [])]
    const [, sub, arg, arg2] = parts
    const n = parts.length
    if (n === 1) return exportTree()
    if (sub === 'load') return ''
    if (sub === 'save') return 'OK'
    if (n >= 3 && (sub === 'allowf' || sub === 'denyf')) {
      const r = findByNamePrefix(arg)
      if (!r) return 'Err - unknown region'
      r.flags = sub === 'allowf' ? r.flags & ~DENY_FLOOD : r.flags | DENY_FLOOD
      return 'OK'
    }
    if (n >= 3 && sub === 'get') {
      const r = findByNamePrefix(arg)
      if (!r) return 'Err - unknown region'
      const parent = findById(r.parent)
      const f = r.flags & DENY_FLOOD ? '' : 'F'
      return parent && parent.id !== 0 ? ` ${r.name} (${parent.name}) ${f}` : ` ${r.name} ${f}`
    }
    if (sub === 'home') {
      if (n === 2) return ` home is ${findById(homeId)?.name ?? '*'}`
      const r = findByNamePrefix(arg)
      if (!r) return 'Err - unknown region'
      homeId = r.id
      return ` home is now ${r.name}`
    }
    if (sub === 'default') {
      if (n === 2) return ` default scope is ${defaultId ? (findById(defaultId)?.name ?? '<null>') : '<null>'}`
      if (arg === '<null>') {
        defaultId = 0
        return ' default scope is now <null>'
      }
      const r = findByNamePrefix(arg) ?? putRegion(arg, 0)
      if (!r) return 'Err - region table full'
      r.flags = 0
      defaultId = r.id
      return ` default scope is now ${r.name}`
    }
    if (n >= 3 && sub === 'put') {
      const parent = n >= 4 ? findByNamePrefix(arg2) : wildcard
      if (!parent) return 'Err - unknown parent'
      const r = putRegion(arg, parent.id)
      if (!r) return 'Err - unable to put'
      r.flags = 0
      return 'OK - (flood allowed)'
    }
    if (n >= 3 && sub === 'remove') {
      const r = findByName(arg)
      if (!r) return 'Err - not found'
      return removeRegion(r) ? 'OK' : 'Err - not empty'
    }
    if (n >= 3 && sub === 'list') {
      if (arg !== 'allowed' && arg !== 'denied') return "Err - use 'allowed' or 'denied'"
      return exportNames(arg === 'denied') || '-none-'
    }
    return 'Err - ??'
  }

  return { command }
}
