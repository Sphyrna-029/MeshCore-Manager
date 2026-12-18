export interface RegionNodeSetup {
  unscoped?: boolean
  tree?: Array<[name: string, parent: string | null, flood: boolean]>
  home?: string | null
  defaultScope?: string | null
}

export function createRegionNode(setup?: RegionNodeSetup): { command(line: string): string }
