// The Web Room's settings and users, as the room firmware keeps them, for the mock radio: who may log in and read,
// how big an added page may be, and the admin commands web.cfg, web.set, user.list, user.set, user.rm, and the room
// and admin passwords (get/set guest.password, password).

const MAX_USERS = 32
const MAX_CHUNKS = 6
const TEXT_MIN = 80
const TEXT_MAX = 155
const THEME = '%theme bg=#0f1f17 fg=#e6efe4 accent=#7ee2a8 font=mono\n'

/** What a guest gets instead of what is for members. */
export const MEMBERS_ONLY_PAGE = [`${THEME}# Members only\nLog in with the room password to read this.`]
/** What anyone but an admin gets when an admin turned the pages, or the forum, off. */
export const PAGES_OFF_PAGE = ["# Pages are off\nThis room's admin has turned its pages off."]
export const FORUM_OFF_PAGE = ["# The forum is off\nThis room's admin has turned its forum off."]

/**
 * `storedCount()` gives the number of pages admins added, for web.cfg. Users are `{ key: Buffer(32), role: 0 guest |
 * 1 read only | 2 member | 3 admin, blocked, listed, seen: unix seconds or 0 }`, in the order the room has them.
 */
export function createRoomAdmin({ storedCount, maxPages, mailCount = () => 0 }) {
  // pages, forum, chat: whether guests may read them; off: what an admin turned off (pages, forum, chat, mail).
  const cfg = { pages: true, forum: true, chat: true, chunks: 3, size: TEXT_MAX, tries: 3, gap: 300, rate: 5, off: new Set() }
  const on = (feature) => !cfg.off.has(feature)
  const passwords = { room: 'hello', admin: 'admin' }
  const users = []
  const now = () => Math.floor(Date.now() / 1000)

  const find = (key) => users.find((u) => u.key.equals(key))
  const guestsAllowed = () => (cfg.pages && on('pages')) || (cfg.forum && on('forum')) || (cfg.chat && on('chat'))
  const onList = (u) => u.listed && (u.role > 0 || u.blocked)
  const remove = (u) => users.splice(users.indexOf(u), 1)

  /** Someone the room knows, by the start of their key in hex: `{ user }` or `{ why }`. */
  function findUser(hex) {
    if (!/^([0-9a-f]{2}){4,32}$/i.test(hex)) return { why: 'give the key in hex, 8 digits or more' }
    const matches = users.filter((u) => u.key.toString('hex').startsWith(hex.toLowerCase()))
    if (matches.length > 1) return { why: "more than one user's key starts so: give more of it" }
    return matches.length ? { user: matches[0] } : { why: 'no one with that key: give all 64 digits to add someone' }
  }

  /** As the firmware's login: the role someone gets, or null for no answer. */
  function login(key, password) {
    const known = find(key)
    if (known?.blocked) return null
    let user = password === '' && known && !(known.role === 0 && !guestsAllowed()) ? known : null
    if (!user) {
      let role
      let keep = false
      if (password === passwords.admin) [role, keep] = [3, true]
      else if (password === passwords.room) role = 2
      else role = 0 // a wrong password: a guest, if guests are let in
      // Someone on the list keeps their role whatever password they give: they are let in by their key.
      if (known && onList(known) && known.role > role) role = known.role
      else if (role === 0 && !guestsAllowed()) return null
      if (!known) {
        // A password login takes the place of another one, never of someone on the list.
        if (users.length >= MAX_USERS) {
          const out = users.filter((u) => u.role !== 3 && !onList(u)).sort((a, b) => a.seen - b.seen)[0]
          if (!out) return null
          remove(out)
        }
        users.push({ key: Buffer.from(key), role: 0, blocked: false, listed: false, seen: 0 })
      }
      user = find(key)
      if (keep) user.listed = true
      user.role = role
    }
    user.seen = now()
    return user.role
  }

  function webSet(args) {
    const help = 'Err - use web.set <key>=<value> ..., keys: pages forum chat mailbox chunks size tries gap rate'
    const next = { ...cfg, off: new Set(cfg.off) }
    const words = args.split(' ').filter(Boolean)
    if (!words.length) return help
    const ranges = {
      chunks: [1, MAX_CHUNKS, `1 to ${MAX_CHUNKS}`],
      size: [TEXT_MIN, TEXT_MAX, `${TEXT_MIN} to ${TEXT_MAX} bytes`],
      tries: [1, 5, '1 to 5'],
      gap: [0, 5000, '0 to 5000 ms'],
      rate: [0, 60, '0 to 60 posts an hour, 0 for no limit'],
    }
    for (const word of words) {
      const m = /^([^=]+)=(.*)$/.exec(word)
      if (!m) return help
      const [, key, v] = m
      if (['pages', 'forum', 'chat'].includes(key)) {
        if (v === 'off') next.off.add(key)
        else if (v === 'anyone' || v === 'members') {
          next.off.delete(key)
          next[key] = v === 'anyone'
        } else return `Err - ${key} is off, members or anyone`
      } else if (key === 'mailbox') {
        if (v === 'off') next.off.add('mail')
        else if (v === 'on') next.off.delete('mail')
        else return 'Err - mailbox is on or off'
      } else if (ranges[key]) {
        const [lo, hi, range] = ranges[key]
        if (!/^-?\d+$/.test(v) || Number(v) < lo || Number(v) > hi) return `Err - ${key} is ${range}`
        next[key] = Number(v)
      } else return help
    }
    Object.assign(cfg, next)
    return 'OK'
  }

  function userList(from) {
    let reply = `${users.length}/${MAX_USERS}`
    let i = Math.max(0, from)
    for (; i < users.length; i++) {
      const u = users[i]
      let role = u.blocked ? 'B' : 'GRMA'[u.role]
      if (!onList(u)) role = role.toLowerCase()
      const seen = u.seen ? String(Math.min(99999, Math.floor((now() - u.seen) / 60))) : '-'
      const line = `\n${role}${u.key.subarray(0, 4).toString('hex')} ${seen}`
      if (reply.length + line.length > 150 - 9) break
      reply += line
    }
    return i < users.length ? `${reply}\nmore ${i}` : reply
  }

  function userSet(args) {
    const usage = 'Err - use user.set admin|member|read|blocked <key>'
    const m = /^(\S+) (\S+)$/.exec(args)
    const role = m && { admin: 3, member: 2, read: 1, blocked: 'blocked' }[m[1]]
    if (role === undefined || !m) return usage
    let user
    if (m[2].length === 64) {
      if (!/^[0-9a-f]{64}$/i.test(m[2])) return 'Err - give the key in hex'
      const key = Buffer.from(m[2], 'hex')
      user = find(key)
      if (!user) {
        if (users.length >= MAX_USERS) {
          const out = users.find((u) => u.role !== 3 && (!u.listed || (u.role === 0 && !u.blocked)))
          if (!out) return 'Err - the list is full: user.rm someone first'
          remove(out)
        }
        user = { key, role: 0, blocked: false, listed: false, seen: 0 }
        users.push(user)
      }
    } else {
      const r = findUser(m[2])
      if (!r.user) return `Err - ${r.why}`
      user = r.user
    }
    user.blocked = role === 'blocked'
    user.role = user.blocked ? 0 : role
    user.listed = true
    if (user.blocked) user.seen = 0
    return 'OK'
  }

  /** An admin's console command, or null when it is none of these. */
  function command(cmd) {
    if (cmd === 'web.cfg') {
      const who = (k) => (!on(k) ? 'off' : cfg[k] ? 'anyone' : 'members')
      const used = 21 + storedCount()
      return `pages=${who('pages')} forum=${who('forum')} chat=${who('chat')} mailbox=${on('mail') ? 'on' : 'off'} chunks=${cfg.chunks} size=${cfg.size} tries=${cfg.tries} gap=${cfg.gap} rate=${cfg.rate} max_chunks=${MAX_CHUNKS} stored=${storedCount()}/${maxPages} mail=${mailCount()} flash=${used}/110`
    }
    if (cmd.startsWith('web.set ')) return webSet(cmd.slice(8))
    if (/^user\.list( -?\d+)?$/.test(cmd)) return userList(Number(cmd.slice(10) || 0))
    if (cmd.startsWith('user.set ')) return userSet(cmd.slice(9))
    if (cmd.startsWith('user.rm ')) {
      const r = findUser(cmd.slice(8))
      if (!r.user) return `Err - ${r.why}`
      remove(r.user)
      return 'OK'
    }
    if (cmd.startsWith('user.')) return 'Err - user commands: user.list, user.set, user.rm'
    if (cmd === 'get guest.password') return `> ${passwords.room}`
    if (cmd.startsWith('set guest.password ')) {
      const pw = cmd.slice(19).slice(0, 15)
      if (pw && pw === passwords.admin) return 'Error, must differ from admin and ro passwords'
      passwords.room = pw
      // The old password lets no one in any more: those who used it are logged out. Those on the list stay.
      for (const u of [...users]) if (!u.listed && u.role === 2) remove(u)
      return 'OK'
    }
    if (cmd.startsWith('password ')) {
      const pw = cmd.slice(9).slice(0, 15)
      if (pw === passwords.room) return 'Error, must differ from guest and ro passwords'
      passwords.admin = pw
      return `password now: ${pw}`
    }
    return null
  }

  return {
    cfg,
    users,
    login,
    command,
    /** Whether an admin left a feature on: pages, forum, chat or mail. */
    on,
    /** The room's answer to REQ_TYPE_GET_WEB_FEATURES: version 1, then a bit for each feature that is on. */
    features: () => Buffer.of(1, (on('chat') ? 1 : 0) | (on('pages') ? 2 : 0) | (on('forum') ? 4 : 0) | (on('mail') ? 8 : 0)),
    /** Whether a login with this role may read the forum (or the pages). */
    mayRead: (role, isForum) => role > 0 || (isForum ? cfg.forum : cfg.pages),
    /** Whether the room still knows this key (a password change or user.rm can log someone out). */
    has: (key) => !!find(key),
    /** Why web.put refuses a chunk of a page at `path`, or null. */
    uploadError(path, i, n, bytes) {
      const max = Math.min(TEXT_MAX - 6 - path.length, cfg.size - 6 - path.length)
      if (n < 1 || n > cfg.chunks) return `Err - a page is 1 to ${cfg.chunks} chunks here (web.set chunks=)`
      if (i < 1 || i > n) return `Err - no chunk ${i} in a page of ${n}`
      if (bytes > max) return `Err - chunk ${i} is ${bytes} bytes, max ${max} for ${path} here (web.set size=)`
      return null
    },
  }
}
