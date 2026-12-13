import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { rendererConfig } from './electron.vite.config.mjs'

/**
 * The renderer alone as a web app, for Chromium-based browsers (Web Serial and Web Bluetooth) without Electron.
 * `npm run dev:web` serves it for development; `npm run build:web` writes the installable PWA to dist/web, and
 * `npm run preview:web` serves that build locally.
 *
 * BASE_PATH sets the path it is served under, for hosting in a subfolder: GitHub Pages builds with
 * BASE_PATH=/MeshCore-Manager/ (see .github/workflows/pages.yml). The default is the site root.
 */
const base = `/${(process.env.BASE_PATH ?? '').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/')

export default defineConfig({
  ...rendererConfig(true, base),
  base,
  root: resolve(import.meta.dirname, 'src/renderer'),
  build: { outDir: resolve(import.meta.dirname, 'dist/web'), emptyOutDir: true },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
})
