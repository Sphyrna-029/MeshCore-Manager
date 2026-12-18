import { describe, expect, it } from 'vitest'
import { createRegionNode } from '../../../../scripts/region-firmware.mjs'
import {
  applyEdit,
  checkReply,
  editCommand,
  nameProblem,
  parseGet,
  parseTree,
  readRegions,
  regionRows,
  RegionsUnsupported,
  type RegionEdit,
} from './regions'

type Tree = Array<[string, string | null, boolean]>

const SMALL: Tree = [
  ['nz', null, true],
  ['auckland', 'nz', true],
  ['waiheke', 'auckland', false],
  ['au', null, false],
]

// Too long for one console reply (159 bytes): the tree is cut after "northland".
const LARGE: Tree = [
  ['nz', null, true],
  ['auckland', 'nz', true],
  ['north-shore', 'auckland', true],
  ['west-auckland', 'auckland', true],
  ['south-auckland', 'auckland', true],
  ['east-auckland', 'auckland', true],
  ['central-auckland', 'auckland', true],
  ['waiheke', 'auckland', false],
  ['waikato', 'nz', true],
  ['northland', 'nz', true],
  ['coromandel', 'nz', false],
  ['au', null, false],
]

const cliFor = (node: { command(line: string): string }) => {
  const sent: string[] = []
  const cli = async (c: string) => {
    sent.push(c)
    return node.command(c)
  }
  return { cli, sent }
}

describe('parseTree', () => {
  it('reads indent, home and forwarding', () => {
    expect(parseTree('* F\n nz F\n  auckland^ F\n   waiheke\n au\n')).toEqual({
      unscoped: true,
      regions: [
        { name: 'nz', parent: null, flood: true },
        { name: 'auckland', parent: 'nz', flood: true },
        { name: 'waiheke', parent: 'auckland', flood: false },
        { name: 'au', parent: null, flood: false },
      ],
      home: 'auckland',
      cut: false,
    })
  })

  it('takes a marked wildcard as no home region', () => {
    expect(parseTree('*^\n')).toEqual({ unscoped: false, regions: [], home: null, cut: false })
  })

  it('refuses a reply that is not a region list', () => {
    expect(parseTree('Unknown command')).toBeNull()
    expect(parseTree('Err - ??')).toBeNull()
  })
})

describe('parseGet', () => {
  it('reads parent and forwarding, with or without a leading #', () => {
    expect(parseGet(' #auckland (#nz) F')).toEqual({ name: 'auckland', parent: 'nz', flood: true })
    expect(parseGet(' au ')).toEqual({ name: 'au', parent: null, flood: false })
    expect(parseGet('Err - unknown region')).toBeNull()
  })
})

describe('readRegions', () => {
  it('reads a short list in two commands', async () => {
    const { cli, sent } = cliFor(createRegionNode({ tree: SMALL, home: 'auckland', defaultScope: 'auckland' }))
    expect(await readRegions(cli)).toEqual({
      unscoped: true,
      regions: SMALL.map(([name, parent, flood]) => ({ name, parent, flood })),
      home: 'auckland',
      defaultScope: 'auckland',
      incomplete: false,
    })
    expect(sent).toEqual(['region', 'region default'])
  })

  it('fills in a list that was cut short', async () => {
    const node = createRegionNode({ unscoped: false, tree: LARGE, home: 'coromandel' })
    expect(node.command('region').length).toBe(159)
    const { cli, sent } = cliFor(node)
    const s = await readRegions(cli)
    expect(s.regions).toEqual(LARGE.map(([name, parent, flood]) => ({ name, parent, flood })))
    expect(s).toMatchObject({ unscoped: false, home: 'coromandel', defaultScope: null, incomplete: false })
    expect(sent).toEqual([
      'region',
      'region list allowed',
      'region list denied',
      'region get coromandel',
      'region get au',
      'region home',
      'region default',
    ])
  })

  it('says when there are more regions than the replies can carry', async () => {
    const tree: Tree = Array.from({ length: 30 }, (_, i) => [`region-with-a-long-name-${i}`, null, i % 2 === 0])
    const s = await readRegions(cliFor(createRegionNode({ tree })).cli)
    expect(s.incomplete).toBe(true)
    expect(s.regions.length).toBeGreaterThan(5)
    expect(s.regions.length).toBeLessThan(30)
  })

  it('stops at firmware without regions', async () => {
    await expect(readRegions(async () => 'Unknown command')).rejects.toBeInstanceOf(RegionsUnsupported)
  })
})

describe('edits', () => {
  it('leave the settings as the node reads them back', async () => {
    const node = createRegionNode({ tree: SMALL, defaultScope: 'auckland' })
    const { cli } = cliFor(node)
    let s = await readRegions(cli)
    const edits: RegionEdit[] = [
      { kind: 'add', name: 'great-barrier', parent: 'auckland' },
      { kind: 'flood', name: 'nz', on: false },
      { kind: 'flood', name: '*', on: false },
      { kind: 'home', name: 'great-barrier' },
      { kind: 'remove', name: 'au' },
      { kind: 'default', name: 'waiheke' },
      { kind: 'add', name: 'wellington', parent: null },
      { kind: 'home', name: null },
    ]
    for (const e of edits) {
      checkReply(await cli(editCommand(e)))
      s = applyEdit(s, e)
    }
    expect(await readRegions(cli)).toEqual(s)
    expect(s.regions.find((r) => r.name === 'waiheke')?.flood).toBe(true)
  })

  it('turn the node’s refusals into reasons', async () => {
    const { cli } = cliFor(createRegionNode({ tree: SMALL }))
    expect(() => checkReply('Err - not empty')).toThrow('Remove the regions inside it first.')
    await expect(cli('region remove nz').then(checkReply)).rejects.toThrow('inside it first')
    expect(checkReply('OK - (flood allowed)')).toBe('OK - (flood allowed)')
  })

  it('take a removal sent twice as done', async () => {
    const { cli } = cliFor(createRegionNode({ tree: SMALL }))
    const e: RegionEdit = { kind: 'remove', name: 'au' }
    checkReply(await cli(editCommand(e)), e)
    expect(checkReply(await cli(editCommand(e)), e)).toBe('Err - not found')
    expect(() => checkReply('Err - not found')).toThrow('doesn’t have that region')
  })
})

describe('regionRows', () => {
  it('nests children under their parents and marks parents', () => {
    const rows = regionRows([
      { name: 'waiheke', parent: 'auckland', flood: false },
      { name: 'nz', parent: null, flood: true },
      { name: 'auckland', parent: 'nz', flood: true },
      { name: 'stray', parent: 'gone', flood: true },
    ])
    expect(rows.map((r) => [r.name, r.depth, r.hasChildren])).toEqual([
      ['nz', 0, true],
      ['auckland', 1, true],
      ['waiheke', 2, false],
      ['stray', 0, false],
    ])
  })
})

describe('nameProblem', () => {
  const regions = SMALL.map(([name, parent, flood]) => ({ name, parent, flood }))
  it('accepts names the firmware takes', () => {
    expect(nameProblem('', regions)).toBeNull()
    expect(nameProblem('#north-shore', regions)).toBeNull()
    expect(nameProblem('Ōtautahi', regions)).toBeNull()
  })
  it('rejects the rest', () => {
    expect(nameProblem('north shore', regions)).toMatch(/letters/)
    expect(nameProblem('a,b', regions)).toMatch(/letters/)
    expect(nameProblem('x'.repeat(31), regions)).toMatch(/30/)
    expect(nameProblem('#nz', regions)).toMatch(/already/)
  })
})
