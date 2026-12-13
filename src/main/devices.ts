import { ipcMain, type BrowserWindow, type Session } from 'electron'

/**
 * Chromium asks the embedder to choose Web Serial ports and Web Bluetooth devices. We forward the
 * candidate list to the renderer, which shows its own picker and answers with an id (or '' to cancel).
 */
export interface PickerDevice {
  id: string
  name: string
  detail?: string
}

type Kind = 'serial' | 'ble'

let pending: { kind: Kind; callback: (id: string) => void } | null = null

function answer(id: string) {
  const p = pending
  pending = null
  p?.callback(id)
}

export function registerDeviceHandlers(win: BrowserWindow) {
  const ses: Session = win.webContents.session
  const send = (channel: string, payload: unknown) => {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }

  ses.setPermissionCheckHandler((_wc, permission) =>
    ['serial', 'bluetooth', 'notifications', 'clipboard-sanitized-write', 'clipboard-read'].includes(permission),
  )
  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial')
  ses.setPermissionRequestHandler((_wc, permission, cb) =>
    cb(['notifications', 'clipboard-sanitized-write', 'clipboard-read'].includes(permission)),
  )

  // --- Web Serial -----------------------------------------------------------
  let serialPorts: PickerDevice[] = []
  ses.on('select-serial-port', (event, portList, _wc, callback) => {
    event.preventDefault()
    if (pending) answer('')
    serialPorts = portList.map((p) => ({
      id: p.portId,
      name: p.displayName || p.portName || 'Serial port',
      detail: [p.portName, p.vendorId && `${p.vendorId}:${p.productId}`].filter(Boolean).join(' · '),
    }))
    pending = { kind: 'serial', callback }
    send('picker:open', { kind: 'serial', devices: serialPorts })
  })
  ses.on('serial-port-added', (_e, p) => {
    if (pending?.kind !== 'serial') return
    serialPorts = [
      ...serialPorts.filter((d) => d.id !== p.portId),
      { id: p.portId, name: p.displayName || p.portName || 'Serial port', detail: p.portName },
    ]
    send('picker:update', { kind: 'serial', devices: serialPorts })
  })
  ses.on('serial-port-removed', (_e, p) => {
    if (pending?.kind !== 'serial') return
    serialPorts = serialPorts.filter((d) => d.id !== p.portId)
    send('picker:update', { kind: 'serial', devices: serialPorts })
  })

  // --- Web Bluetooth -------------------------------------------------------
  // Fires repeatedly while scanning; the callback may only be called once.
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault()
    const list = devices.map((d) => ({ id: d.deviceId, name: d.deviceName || 'Unnamed device', detail: d.deviceId }))
    if (pending?.kind === 'ble') {
      pending.callback = callback
      send('picker:update', { kind: 'ble', devices: list })
      return
    }
    if (pending) answer('')
    pending = { kind: 'ble', callback }
    send('picker:open', { kind: 'ble', devices: list })
  })

  // MeshCore radios pair with a 6-digit passkey (shown on screen, or 123456 by default).
  ses.setBluetoothPairingHandler((details, callback) => {
    const reqId = Math.random().toString(36).slice(2)
    send('pairing:request', { reqId, kind: details.pairingKind, pin: details.pin, device: details.deviceId })
    const onReply = (_e: unknown, id: string, reply: { confirmed: boolean; pin?: string }) => {
      if (id !== reqId) return
      ipcMain.removeListener('pairing:reply', onReply)
      callback(reply.pin ? { confirmed: reply.confirmed, pin: reply.pin } : { confirmed: reply.confirmed })
    }
    ipcMain.on('pairing:reply', onReply)
  })

  ipcMain.removeAllListeners('picker:choose')
  ipcMain.on('picker:choose', (_e, id: unknown) => answer(typeof id === 'string' ? id : ''))
}
