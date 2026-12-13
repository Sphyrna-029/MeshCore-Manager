// Coverage estimates and point-to-point profiles off the main thread (see index.ts).
// Ported from map.meshcore.io (src/coverage-worker.js), MIT License, Copyright (c) 2025 Rastislav Vysoky.
import { computeCoverageGrid, computeProfile, type CoverageJob, type ProfileJob } from './model'

type Message = { id: number; kind: 'coverage'; job: CoverageJob } | { id: number; kind: 'profile'; job: ProfileJob }

self.onmessage = async ({ data }: MessageEvent<Message>) => {
  const { id } = data
  try {
    if (data.kind === 'profile') {
      const result = await computeProfile(data.job)
      self.postMessage({ id, result }, { transfer: [result.elevations.buffer, result.trees.buffer] })
      return
    }
    const result = await computeCoverageGrid(data.job)
    // the grids are big: hand them over instead of copying
    self.postMessage({ id, result }, { transfer: [result.grid.margins.buffer, result.grid.clutter.buffer] })
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message })
  }
}
