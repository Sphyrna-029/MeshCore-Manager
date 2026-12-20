import { describe, expect, it } from 'vitest'
import { currentTrail, goBack, sameTrail, trailFromRequests, typedPath, visit } from './pageTrail'

const req = (path: string, at: number) => ({ path, at })

describe('trailFromRequests', () => {
  it('makes each request a visit, the last one the page shown', () => {
    expect(trailFromRequests([req('/', 1), req('/art', 2), req('/home', 3)])).toEqual({ back: ['/', '/art'], current: '/home', at: 3 })
  })

  it('counts a reload once', () => {
    expect(trailFromRequests([req('/', 1), req('/', 2), req('/art', 3), req('/art', 4)])).toEqual({ back: ['/'], current: '/art', at: 4 })
  })

  it('starts at the fallback with nothing to go back to when nothing was asked for', () => {
    expect(trailFromRequests([], '/news')).toEqual({ back: [], current: '/news', at: 0 })
  })
})

describe('visit and goBack', () => {
  const start = { back: [], current: '/', at: 1 }

  it('go forward and back like a browser', () => {
    const t = visit(visit(start, '/art', 2), '/home', 3)
    expect(t).toEqual({ back: ['/', '/art'], current: '/home', at: 3 })
    expect(goBack(t, 4)).toEqual({ back: ['/'], current: '/art', at: 4 })
    expect(goBack(goBack(t, 4), 5)).toEqual({ back: [], current: '/', at: 5 })
  })

  it('treats going to the page shown as a reload', () => {
    expect(visit(start, '/', 2)).toEqual({ back: [], current: '/', at: 2 })
  })

  it('stays put with nothing to go back to', () => {
    expect(goBack(start, 2)).toBe(start)
  })
})

describe('currentTrail', () => {
  const requests = [req('/', 1), req('/art', 2)]

  it('rebuilds from the requests when none is kept', () => {
    expect(currentTrail(undefined, requests, '/')).toEqual({ back: ['/'], current: '/art', at: 2 })
    expect(currentTrail({ back: [], current: '/', at: 0 }, requests, '/')).toEqual({ back: ['/'], current: '/art', at: 2 })
  })

  it('keeps going back from being undone by the requests that came before', () => {
    const kept = { back: [], current: '/', at: 5 }
    expect(currentTrail(kept, requests, '/')).toBe(kept)
  })

  it('counts a request sent since as a visit', () => {
    expect(currentTrail({ back: [], current: '/', at: 5 }, [...requests, req('/news', 6)], '/')).toEqual({ back: ['/'], current: '/news', at: 6 })
  })

  it('compares trails by value', () => {
    expect(sameTrail({ back: ['/'], current: '/a', at: 1 }, { back: ['/'], current: '/a', at: 1 })).toBe(true)
    expect(sameTrail({ back: [], current: '/a', at: 1 }, { back: ['/'], current: '/a', at: 1 })).toBe(false)
    expect(sameTrail(undefined, { back: [], current: '/', at: 0 })).toBe(false)
  })
})

describe('typedPath', () => {
  it('adds the leading slash and drops a pasted GET', () => {
    expect(typedPath('art')).toBe('/art')
    expect(typedPath(' /home ')).toBe('/home')
    expect(typedPath('GET /news')).toBe('/news')
    expect(typedPath('/')).toBe('/')
  })

  it('refuses what a room could not store a page at', () => {
    expect(typedPath('')).toBeNull()
    expect(typedPath('two words')).toBeNull()
    expect(typedPath('/' + 'x'.repeat(24))).toBeNull()
  })
})
