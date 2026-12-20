import { describe, expect, it } from 'vitest'
import { backStep } from './backStep'

const home = { view: 'chats' as const, activeConv: null, chatDetailKey: null, detailKey: null }

describe('backStep', () => {
  it('closes a sender’s details before the chat under them', () => {
    expect(backStep({ ...home, activeConv: 'ch:1', chatDetailKey: 'a1' })).toEqual({ chatDetailKey: null })
  })

  it('closes the open chat, back to the list', () => {
    expect(backStep({ ...home, activeConv: 'ch:1' })).toEqual({ activeConv: null })
  })

  it('goes back a page in a room before closing it', () => {
    expect(backStep({ ...home, activeConv: 'c:1' }, true)).toBe('page')
    expect(backStep({ ...home, activeConv: 'c:1', chatDetailKey: 'a1' }, true)).toEqual({ chatDetailKey: null })
    expect(backStep({ ...home, view: 'contacts' }, true)).toEqual({ view: 'chats' })
  })

  it('leaves the app from the chat list', () => {
    expect(backStep(home)).toBeNull()
    expect(backStep({ ...home, chatDetailKey: 'a1' })).toBeNull()
  })

  it('closes a contact’s details, then goes back to Chats', () => {
    expect(backStep({ ...home, view: 'contacts', detailKey: 'a1' })).toEqual({ detailKey: null })
    expect(backStep({ ...home, view: 'contacts' })).toEqual({ view: 'chats' })
  })

  it('goes back to Chats from the other tabs', () => {
    for (const view of ['map', 'tools', 'settings'] as const) expect(backStep({ ...home, view, detailKey: 'a1' })).toEqual({ view: 'chats' })
  })
})
