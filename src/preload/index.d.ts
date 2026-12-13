import type { MeshCoreApi } from './index'

declare global {
  interface Window {
    meshcore: MeshCoreApi
  }
}

export {}
