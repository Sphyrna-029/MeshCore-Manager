import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

type Unsub = () => void

function subscribe<T>(channel: string, cb: (payload: T) => void): Unsub {
  const handler = (_e: IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = {
  tcp: {
    connect: (host: string, port: number): Promise<string> => ipcRenderer.invoke('tcp:connect', host, port),
    write: (id: string, data: Uint8Array): Promise<void> => ipcRenderer.invoke('tcp:write', id, data),
    close: (id: string): Promise<void> => ipcRenderer.invoke('tcp:close', id),
    onData: (id: string, cb: (chunk: Uint8Array) => void): Unsub => subscribe(`tcp:data:${id}`, cb),
    onClose: (id: string, cb: (reason: string | null) => void): Unsub => subscribe(`tcp:close:${id}`, cb),
  },
  picker: {
    onOpen: (cb: (p: PickerPayload) => void): Unsub => subscribe('picker:open', cb),
    onUpdate: (cb: (p: PickerPayload) => void): Unsub => subscribe('picker:update', cb),
    choose: (id: string) => ipcRenderer.send('picker:choose', id),
  },
  pairing: {
    onRequest: (cb: (r: PairingRequest) => void): Unsub => subscribe('pairing:request', cb),
    reply: (reqId: string, reply: { confirmed: boolean; pin?: string }) => ipcRenderer.send('pairing:reply', reqId, reply),
  },
  app: {
    info: (): Promise<{ version: string; platform: string; electron: string; chrome: string }> =>
      ipcRenderer.invoke('app:info'),
    setBadge: (count: number) => ipcRenderer.send('app:badge', count),
    openExternal: (url: string) => ipcRenderer.send('app:open-external', url),
    setTheme: (theme: 'light' | 'dark' | 'system') => ipcRenderer.send('app:theme', theme),
    focus: () => ipcRenderer.send('app:focus'),
    onDeepLink: (cb: (url: string) => void): Unsub => subscribe('deeplink', cb),
    /** An urgent system notification for a conversation: it stays until dismissed, and a newer one replaces it. */
    alert: (a: UrgentAlert) => ipcRenderer.send('app:alert', a),
    closeAlert: (conv: string) => ipcRenderer.send('app:alert-close', conv),
    onAlertClick: (cb: (conv: string) => void): Unsub => subscribe('alert:click', cb),
  },
}

export interface PickerPayload {
  kind: 'serial' | 'ble'
  devices: Array<{ id: string; name: string; detail?: string }>
}

export interface UrgentAlert {
  title: string
  body: string
  /** The conversation it's about: a click opens it. */
  conv: string
}

export interface PairingRequest {
  reqId: string
  kind: 'confirm' | 'confirmPin' | 'providePin'
  pin?: string
  device: string
}

export type MeshCoreApi = typeof api

contextBridge.exposeInMainWorld('meshcore', api)
