import { validPagePath } from './webpage'

/** Where a room's page view has been, like a browser tab's history. */
export interface PageTrail {
  /** Pages to go back to, oldest first. */
  back: string[]
  /** The page shown. */
  current: string
  /** When it last changed, 0 if never. A page request sent after this was a visit made some other way. */
  at: number
}

interface Request {
  path: string
  at: number
}

const MAX_BACK = 50

/** A trail rebuilt from the page requests already sent to a room: each one a visit, and a reload no new visit. */
export function trailFromRequests(requests: Request[], fallback = '/'): PageTrail {
  const paths: string[] = []
  for (const r of requests) if (paths.at(-1) !== r.path) paths.push(r.path)
  const current = paths.pop()
  if (current === undefined) return { back: [], current: fallback, at: 0 }
  return { back: paths.slice(-MAX_BACK), current, at: requests.at(-1)!.at }
}

/** Goes to a page. Going to the page shown is a reload, not a visit. */
export function visit(t: PageTrail, path: string, at: number): PageTrail {
  if (path === t.current) return { ...t, at }
  return { back: [...t.back, t.current].slice(-MAX_BACK), current: path, at }
}

/** Goes back a page, if there is one. */
export function goBack(t: PageTrail, at: number): PageTrail {
  const prev = t.back.at(-1)
  return prev === undefined ? t : { back: t.back.slice(0, -1), current: prev, at }
}

/**
 * The trail as it stands: the one kept this session, else rebuilt from the requests (so back still works after a
 * restart), with any request sent since it last changed counted as a visit.
 */
export function currentTrail(kept: PageTrail | undefined, requests: Request[], fallback: string): PageTrail {
  if (!kept || kept.at === 0) return trailFromRequests(requests, fallback)
  const latest = requests.at(-1)
  if (latest && latest.at > kept.at && latest.path !== kept.current) return visit(kept, latest.path, latest.at)
  return kept
}

export const sameTrail = (a: PageTrail | undefined, b: PageTrail) =>
  !!a && a.current === b.current && a.at === b.at && a.back.length === b.back.length && a.back.every((p, i) => p === b.back[i])

/** A page path from what was typed in the address bar: `art` means `/art`, and a pasted `GET /art` works too. */
export function typedPath(input: string): string | null {
  const t = input.trim().replace(/^GET\s+/i, '')
  if (!t) return null
  const path = t.startsWith('/') ? t : `/${t}`
  return validPagePath(path) ? path : null
}
