import { Socket } from 'node:net'
import { randomUUID } from 'node:crypto'
import { ipcMain, type WebContents } from 'electron'

/**
 * TCP bridge for companion_radio_wifi firmware. The renderer cannot open raw sockets, so sockets
 * live here and bytes are relayed over IPC. Each socket belongs to the WebContents that opened it.
 */
const sockets = new Map<string, { socket: Socket; owner: WebContents }>()

export function registerTcpBridge() {
  ipcMain.handle('tcp:connect', (event, host: unknown, port: unknown) => {
    if (typeof host !== 'string' || !host || host.length > 253) throw new Error('Invalid host')
    const p = Number(port)
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('Invalid port')

    const id = randomUUID()
    const socket = new Socket()
    const owner = event.sender
    sockets.set(id, { socket, owner })
    socket.setNoDelay(true)
    socket.setKeepAlive(true, 10_000)

    return new Promise<string>((resolve, reject) => {
      const onConnectError = (err: Error) => {
        sockets.delete(id)
        reject(new Error(`Could not reach ${host}:${p}: ${err.message}`))
      }
      socket.once('error', onConnectError)
      socket.setTimeout(8000, () => socket.destroy(new Error('timed out')))
      socket.connect(p, host, () => {
        socket.off('error', onConnectError)
        socket.setTimeout(0)
        socket.on('data', (chunk) => {
          if (!owner.isDestroyed()) owner.send(`tcp:data:${id}`, new Uint8Array(chunk))
        })
        socket.on('error', (err) => {
          if (!owner.isDestroyed()) owner.send(`tcp:close:${id}`, err.message)
        })
        socket.on('close', () => {
          sockets.delete(id)
          if (!owner.isDestroyed()) owner.send(`tcp:close:${id}`, null)
        })
        resolve(id)
      })
    })
  })

  ipcMain.handle('tcp:write', (event, id: unknown, data: unknown) => {
    const entry = typeof id === 'string' ? sockets.get(id) : undefined
    if (!entry || entry.owner !== event.sender) throw new Error('Unknown socket')
    if (!(data instanceof Uint8Array)) throw new Error('Expected bytes')
    entry.socket.write(data)
  })

  ipcMain.handle('tcp:close', (event, id: unknown) => {
    const entry = typeof id === 'string' ? sockets.get(id) : undefined
    if (!entry || entry.owner !== event.sender) return
    entry.socket.destroy()
    sockets.delete(id as string)
  })
}

export function closeSocketsFor(owner: WebContents) {
  for (const [id, entry] of sockets) {
    if (entry.owner === owner) {
      entry.socket.destroy()
      sockets.delete(id)
    }
  }
}
