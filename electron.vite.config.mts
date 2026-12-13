import { readFileSync } from 'node:fs'
import type { Server as HttpServer } from 'node:http'
import { resolve } from 'node:path'
import net from 'node:net'
import { defineConfig } from 'electron-vite'
import type { Connect, Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { WebSocketServer } from 'ws'

const BRIDGE_PATH = '/__meshcore_tcp'

/**
 * Local servers only (`npm run dev:web` and `npm run preview:web`): lets the renderer, opened in a normal browser,
 * reach TCP radios (and the mock radio) through a WebSocket, standing in for the Electron main-process bridge in
 * src/main/tcp.ts. Only pages served by the same server may use it: the WebSocket Origin must match the Host it was
 * requested on. A hosted copy of the web app has no bridge, and the app says so on the Wi-Fi tab.
 */
function devTcpBridge(): Plugin {
  // A plain GET tells the page the bridge is there (see tcpBridgeAvailable in the browser shim).
  const probe: Connect.NextHandleFunction = (req, res, next) => {
    if (req.method !== 'GET' || req.url?.split('?')[0] !== BRIDGE_PATH) return next()
    res.statusCode = 204
    res.setHeader('x-meshcore-bridge', '1')
    res.end()
  }
  return {
    name: 'meshcore-dev-tcp-bridge',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(probe)
      attachBridge(server.httpServer as HttpServer | null)
    },
    configurePreviewServer(server) {
      server.middlewares.use(probe)
      attachBridge(server.httpServer as HttpServer | null)
    },
  }
}

function attachBridge(httpServer: HttpServer | null | undefined) {
  const wss = new WebSocketServer({ noServer: true })
  httpServer?.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== BRIDGE_PATH) return
    let originHost = ''
    try {
      originHost = new URL(req.headers.origin ?? '').host
    } catch {
      /* missing or malformed */
    }
    const host = url.searchParams.get('host') ?? ''
    const port = Number(url.searchParams.get('port'))
    if (originHost !== req.headers.host || !host || host.length > 253 || !Number.isInteger(port) || port < 1 || port > 65535) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const tcp = net.connect({ host, port })
      tcp.setNoDelay(true)
      tcp.setTimeout(8000, () => tcp.destroy(new Error(`Timed out connecting to ${host}:${port}`)))
      tcp.once('connect', () => {
        tcp.setTimeout(0)
        ws.send('open')
      })
      tcp.on('data', (chunk) => ws.readyState === ws.OPEN && ws.send(chunk))
      tcp.on('error', (e) => ws.close(1011, e.message.slice(0, 120)))
      tcp.on('close', () => ws.readyState === ws.OPEN && ws.close(1000, 'Connection closed'))
      ws.on('message', (msg, isBinary) => {
        if (isBinary) tcp.write(Array.isArray(msg) ? Buffer.concat(msg) : Buffer.from(msg as ArrayBuffer))
      })
      ws.on('close', () => tcp.destroy())
    })
  })
}

const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string }

const cacheFirst = (cacheName: string, pattern: RegExp, maxEntries: number) => ({
  urlPattern: pattern,
  handler: 'CacheFirst' as const,
  options: {
    cacheName,
    expiration: { maxEntries, maxAgeSeconds: 30 * 24 * 3600, purgeOnQuotaError: true },
    cacheableResponse: { statuses: [200] },
  },
})

/**
 * The web app (installable PWA). Off in the Electron renderer, where `virtual:pwa-register` then resolves to a no-op.
 * The service worker precaches the app shell and keeps map tiles it has fetched, so the app opens offline and maps
 * you have looked at still draw. GIF and image embeds are never cached.
 */
function pwa(enabled: boolean, base: string) {
  return VitePWA({
    disable: !enabled,
    registerType: 'prompt',
    injectRegister: false,
    // The icons are already in globPatterns below.
    includeManifestIcons: false,
    manifest: {
      id: base,
      name: 'MeshCore Desktop',
      short_name: 'MeshCore',
      description: 'Client for MeshCore companion radios over USB, Bluetooth or Wi-Fi.',
      start_url: base,
      scope: base,
      display: 'standalone',
      background_color: '#202326',
      theme_color: '#202326',
      categories: ['communication', 'utilities'],
      // One window at a time: a radio link belongs to one page.
      launch_handler: { client_mode: ['focus-existing', 'auto'] },
      icons: [
        { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
        { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    workbox: {
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,wasm}'],
      // MapLibre and the emoji data are large single chunks.
      maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      navigateFallback: 'index.html',
      navigateFallbackDenylist: [new RegExp(`^${BRIDGE_PATH}`)],
      cleanupOutdatedCaches: true,
      importScripts: ['sw-notifications.js'],
      runtimeCaching: [
        {
          // Style, fonts, sprites and the tile index (`/planet`) change in place; tiles under `/planet/<version>/` do not.
          urlPattern: /^https:\/\/tiles\.openfreemap\.org\/(styles\/|fonts\/|sprites\/|planet$)/,
          handler: 'StaleWhileRevalidate' as const,
          options: { cacheName: 'map-style', expiration: { maxEntries: 400, purgeOnQuotaError: true }, cacheableResponse: { statuses: [200] } },
        },
        cacheFirst('map-tiles', /^https:\/\/tiles\.openfreemap\.org\//, 3000),
        cacheFirst('terrain-tiles', /^https:\/\/(tiles\.mapterhorn\.com|elevation-tiles-prod\.s3\.amazonaws\.com)\//, 3000),
        {
          urlPattern: /^https:\/\/api\.meshcore\.nz\//,
          handler: 'NetworkFirst' as const,
          options: { cacheName: 'radio-presets', networkTimeoutSeconds: 5, expiration: { maxEntries: 4 }, cacheableResponse: { statuses: [200] } },
        },
      ],
    },
  })
}

/**
 * Shared with vite.web.config.mts, which builds and serves the renderer alone as a web app (`npm run dev:web`). `base`
 * is the path the web app is served under, such as `/MeshCore-Manager/` on GitHub Pages.
 */
export const rendererConfig = (web = false, base = '/') => ({
  resolve: {
    alias: { '@': resolve(import.meta.dirname, 'src/renderer/src') },
  },
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react(), tailwindcss(), devTcpBridge(), pwa(web, base)],
  worker: { format: 'es' as const },
})

export default defineConfig({
  main: {},
  preload: {},
  renderer: rendererConfig(),
})
