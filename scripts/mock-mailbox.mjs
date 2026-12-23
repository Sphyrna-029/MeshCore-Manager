// The room server firmware's mailbox (examples/simple_room_server/Mailbox.h in the room-web-pages firmware), for the
// mock radio: the same limits, the same answers, and the same deliveries and receipts.
//
//   POST /m <to> <text>  answered "~m+ <to> <time>" or "~m! <to> <why>"
//   ~m <from> <text>     a delivery, from the room, at the time the message was left
//   ~m> <to> <time>      a receipt for its sender, at the time it was delivered
//
// Keys are the first 8 bytes of a public key, as 16 lowercase hex digits.

export const MAIL_BYTES = 8192
export const MAIL_TEXT_MAX = 120
export const MAIL_MAX_AGE = 7 * 24 * 3600
const PER_SENDER = 8
const REC_HDR = 26

const bytes = (s) => Buffer.byteLength(s)
const hex8 = (n) => (n >>> 0).toString(16).padStart(8, '0')

export function createMailbox() {
  /** Oldest first: { to, from, time, kind: 'mail' | 'receipt', text }. */
  let recs = []
  const used = () => recs.reduce((n, r) => n + REC_HDR + bytes(r.text), 0)

  /** Leaves a message (or a receipt). Returns why not, or null. Makes room by dropping the oldest. */
  function add(to, from, time, kind, text) {
    text = text.replace(/[\r\n]/g, ' ')
    const len = bytes(text)
    if (len > (kind === 'mail' ? MAIL_TEXT_MAX : 40)) return 'too long'
    if (kind === 'mail' && len === 0) return 'the message is empty'
    if (kind === 'mail' && recs.filter((r) => r.kind === 'mail' && r.from === from).length >= PER_SENDER) {
      return `you have ${PER_SENDER} messages waiting already`
    }
    while (used() + REC_HDR + len > MAIL_BYTES) recs.shift()
    recs.push({ to, from, time, kind, text })
    return null
  }

  return {
    /**
     * "POST /m <to> <text>" from a client whose key (hex) and role (0 guest, 1 read only, 2 member, 3 admin) are given, to
     * the room with key roomKey (hex). Returns the room's answer, or null for anything else.
     */
    leave(text, key, role, time, roomKey) {
      if (!text.startsWith('POST /m ')) return null
      const rest = text.slice(8)
      const toHex = rest.slice(0, 16).split(/[\x00-\x20]/)[0].toLowerCase() || '-'
      const to = rest.slice(0, 16).toLowerCase()
      const refuse = (why) => `~m! ${toHex} ${why}`
      if (!/^[0-9a-f]{16}$/.test(to) || rest[16] !== ' ') return refuse('use POST /m <first 16 hex digits of their key> <text>')
      if (role < 2) return refuse('this login is read only: log in with the password to leave mail')
      if (to === key.slice(0, 16)) return refuse("that's your own key")
      if (to === roomKey.slice(0, 16)) return refuse("that's the room's own key")
      const why = add(to, key.slice(0, 16), time, 'mail', rest.slice(17))
      return why ? refuse(why) : `~m+ ${to} ${hex8(time)}`
    },
    /** The oldest message or receipt waiting for this key (hex), or null. */
    next(key) {
      return recs.find((r) => r.to === key.slice(0, 16)) ?? null
    },
    /** What a delivery says. */
    message(r) {
      return r.kind === 'mail' ? `~m ${r.from} ${r.text}` : `~m> ${r.text}`
    },
    /** A delivery was ACKed: the message goes, and a message leaves its sender a receipt. */
    delivered(r, now) {
      recs = recs.filter((x) => x !== r)
      if (r.kind === 'mail') add(r.from, r.to, now, 'receipt', `${r.to} ${hex8(r.time)}`)
    },
    expire(now) {
      recs = recs.filter((r) => !(now > r.time && now - r.time > MAIL_MAX_AGE))
    },
    count: (kind = 'mail') => recs.filter((r) => r.kind === kind).length,
    command(cmd) {
      if (cmd === 'mail') {
        const n = recs.filter((r) => r.kind === 'mail')
        const people = new Set(n.map((r) => r.to)).size
        const receipts = recs.length - n.length
        return `${n.length} message${n.length === 1 ? '' : 's'} for ${people} ${people === 1 ? 'person' : 'people'}, ${receipts} receipt${receipts === 1 ? '' : 's'}, ${used()} of ${MAIL_BYTES} bytes`
      }
      if (cmd === 'mail.clear') {
        recs = []
        return 'OK - the mailbox is empty'
      }
      if (/^mail\./.test(cmd)) return 'Err - mail commands: mail, mail.clear'
      return null
    },
  }
}
