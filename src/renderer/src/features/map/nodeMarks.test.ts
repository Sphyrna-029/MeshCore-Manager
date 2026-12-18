import { describe, expect, it } from 'vitest'
import { nodeDiff, type NodeMark } from './nodeMarks'

const mark = (key: string, over: Partial<NodeMark['props']> & { lon?: number; lat?: number } = {}): NodeMark => {
  const { lon = 174.7, lat = -36.8, ...props } = over
  return { lon, lat, props: { key, name: key, type: 2, reach: -1, heard: false, ...props } }
}
const marks = (...list: NodeMark[]) => new Map(list.map((n) => [n.props.key, n]))

describe('nodeDiff', () => {
  it('sends nothing when no node changed', () => {
    expect(nodeDiff(marks(mark('a'), mark('b')), marks(mark('a'), mark('b')))).toBeNull()
  })

  it('adds new nodes and removes gone ones', () => {
    const diff = nodeDiff(marks(mark('a'), mark('b')), marks(mark('b'), mark('c')))
    expect(diff?.remove).toEqual(['a'])
    expect(diff?.add?.map((f) => f.properties?.key)).toEqual(['c'])
    expect(diff?.update).toEqual([])
  })

  it('moves a node without resending its properties', () => {
    const diff = nodeDiff(marks(mark('a')), marks(mark('a', { lon: 175 })))
    expect(diff?.update).toEqual([{ id: 'a', newGeometry: { type: 'Point', coordinates: [175, -36.8] } }])
  })

  it('updates every property of a node whose marker changed', () => {
    const diff = nodeDiff(marks(mark('a')), marks(mark('a', { name: 'Ridge', heard: true })))
    expect(diff?.update).toEqual([
      {
        id: 'a',
        addOrUpdateProperties: [
          { key: 'name', value: 'Ridge' },
          { key: 'type', value: 2 },
          { key: 'reach', value: -1 },
          { key: 'heard', value: true },
        ],
      },
    ])
  })
})
