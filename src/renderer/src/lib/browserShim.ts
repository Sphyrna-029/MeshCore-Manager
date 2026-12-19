/**
 * Stand-in for the Electron preload API (window.meshcore) when the renderer runs as a web app. TCP goes over a
 * WebSocket to the local server's bridge (`npm run dev:web` or `npm run preview:web`, see electron.vite.config.mts);
 * a hosted copy has none. USB and Bluetooth use the browser's own Web Serial / Web Bluetooth where it has them.
 */
import { APP_NAME } from './meshcore/constants'

type Api = Window['meshcore']
type Unsub = () => void

const BRIDGE_PATH = '/__meshcore_tcp'

function subs<T>() {
  const map = new Map<string, Set<(v: T) => void>>()
  return {
    add(id: string, cb: (v: T) => void): Unsub {
      if (!map.has(id)) map.set(id, new Set())
      map.get(id)!.add(cb)
      return () => map.get(id)?.delete(cb)
    },
    emit(id: string, v: T) {
      map.get(id)?.forEach((cb) => cb(v))
    },
    clear(id: string) {
      map.delete(id)
    },
  }
}

let installed = false
let bridge: Promise<boolean> | undefined

/** True when running as the web app rather than inside Electron. */
export const isWebApp = () => installed

/** Whether Wi-Fi (TCP) radios can be reached: always in Electron, only with a local server's bridge on the web. */
export function tcpBridgeAvailable(): Promise<boolean> {
  if (!installed) return Promise.resolve(true)
  bridge ??= fetch(BRIDGE_PATH, { cache: 'no-store' })
    .then((r) => r.headers.get('x-meshcore-bridge') === '1')
    .catch(() => {
      bridge = undefined
      return false
    })
  return bridge
}

export function installBrowserShim() {
  installed = true
  const sockets = new Map<string, WebSocket>()
  const data = subs<Uint8Array>()
  const closed = subs<string | null>()
  const alertClicks = subs<string>()
  const alerts = new Map<string, Notification>()
  const noop = () => {}

  /** The browser's closest to an urgent notification: it stays until dismissed, and makes a sound and vibrates. */
  async function showAlert(title: string, body: string, conv: string) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    // renotify and vibrate are missing from TypeScript's types, though Chrome has them.
    const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
      body,
      tag: `alert:${conv}`,
      renotify: true,
      requireInteraction: true,
      silent: false,
      icon: `${import.meta.env.BASE_URL}emergency-192.png`,
    }
    try {
      alerts.get(conv)?.close()
      const n = new Notification(title, options)
      alerts.set(conv, n)
      n.onclick = () => {
        window.focus()
        alertClicks.emit('click', conv)
      }
      n.onclose = () => {
        if (alerts.get(conv) === n) alerts.delete(conv)
      }
    } catch {
      // Chrome on Android shows notifications only through the service worker, whose click handler opens the chat.
      const reg = await navigator.serviceWorker?.getRegistration()
      const withVibrate: typeof options = { ...options, vibrate: [400, 200, 400, 200, 400], data: { conv } }
      await reg?.showNotification(title, withVibrate)
    }
  }

  async function closeAlert(conv: string) {
    alerts.get(conv)?.close()
    alerts.delete(conv)
    const reg = await navigator.serviceWorker?.getRegistration()
    for (const n of (await reg?.getNotifications({ tag: `alert:${conv}` })) ?? []) n.close()
  }

  const api: Api = {
    tcp: {
      connect: (host, port) =>
        new Promise((resolve, reject) => {
          const id = crypto.randomUUID()
          const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
          const ws = new WebSocket(`${scheme}://${location.host}${BRIDGE_PATH}?host=${encodeURIComponent(host)}&port=${port}`)
          ws.binaryType = 'arraybuffer'
          let open = false
          ws.onmessage = (e) => {
            if (typeof e.data === 'string') {
              if (e.data === 'open') {
                open = true
                sockets.set(id, ws)
                resolve(id)
              }
              return
            }
            data.emit(id, new Uint8Array(e.data as ArrayBuffer))
          }
          ws.onclose = (e) => {
            sockets.delete(id)
            if (!open) reject(new Error(e.reason || `Could not reach ${host}:${port}. Wi-Fi radios need the desktop app or a local web server.`))
            else closed.emit(id, e.reason || null)
            data.clear(id)
            closed.clear(id)
          }
        }),
      write: async (id, bytes) => {
        const ws = sockets.get(id)
        if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Not connected')
        ws.send(bytes)
      },
      close: async (id) => {
        sockets.get(id)?.close(1000)
        sockets.delete(id)
      },
      onData: (id, cb) => data.add(id, cb),
      onClose: (id, cb) => closed.add(id, cb),
    },
    // The browser shows its own device chooser and pairing prompts.
    picker: { onOpen: () => noop, onUpdate: () => noop, choose: noop },
    pairing: { onRequest: () => noop, reply: noop },
    app: {
      info: async () => ({ version: __APP_VERSION__, platform: navigator.platform, electron: 'none', chrome: navigator.userAgent }),
      setBadge: (count) => {
        document.title = count > 0 ? `(${count}) ${APP_NAME}` : APP_NAME
        // The installed app's icon badge, where the platform has one.
        if (count > 0) void navigator.setAppBadge?.(count).catch(() => {})
        else void navigator.clearAppBadge?.().catch(() => {})
      },
      openExternal: (url) => {
        if (/^(https?|mailto):/i.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
      },
      setTheme: noop,
      focus: () => window.focus(),
      onDeepLink: () => noop,
      alert: ({ title, body, conv }) => void showAlert(title, body, conv),
      closeAlert: (conv) => void closeAlert(conv).catch(() => {}),
      onAlertClick: (cb) => alertClicks.add('click', cb),
    },
  }

  Object.defineProperty(window, 'meshcore', { value: api, configurable: false })
}
