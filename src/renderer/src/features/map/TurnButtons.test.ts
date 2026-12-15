import { describe, expect, it } from 'vitest'
import { nextBearing } from './TurnButtons'

describe('turning the map a step', () => {
  it('goes to the next compass point either way', () => {
    expect(nextBearing(0, 1)).toBe(45)
    expect(nextBearing(0, -1)).toBe(-45)
    expect(nextBearing(90, -1)).toBe(45)
  })

  it('lands on a compass point when starting between two', () => {
    expect(nextBearing(10, 1)).toBe(45)
    expect(nextBearing(10, -1)).toBe(0)
    expect(nextBearing(-100, 1)).toBe(-90)
    expect(nextBearing(-100, -1)).toBe(-135)
  })

  it('treats a bearing a hair off a compass point as on it', () => {
    expect(nextBearing(45.0000000001, 1)).toBe(90)
    expect(nextBearing(44.9999999999, -1)).toBe(0)
  })
})
