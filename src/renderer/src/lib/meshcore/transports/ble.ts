import { Ble } from '../constants'
import type { Transport } from './transport'

/** Bluetooth LE via Web Bluetooth. One notification == one frame; writes are unframed. */
export class BleTransport implements Transport {
  readonly kind = 'ble' as const
  onFrame: (frame: Uint8Array) => void = () => {}
  onClose: (reason?: string) => void = () => {}

  private rx: BluetoothRemoteGATTCharacteristic | null = null
  private tx: BluetoothRemoteGATTCharacteristic | null = null
  private closing = false
  private writeChain: Promise<void> = Promise.resolve()

  constructor(readonly device: BluetoothDevice) {}

  get label() {
    return this.device.name || 'Bluetooth device'
  }

  static async request(): Promise<BleTransport> {
    if (!navigator.bluetooth) throw new Error('Web Bluetooth is not available')
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [Ble.service] }],
      optionalServices: [Ble.service],
    })
    return new BleTransport(device)
  }

  async open() {
    this.closing = false
    this.device.addEventListener('gattserverdisconnected', this.handleDisconnect)
    if (!this.device.gatt) throw new Error('Device has no GATT server')
    const server = await this.device.gatt.connect()
    const service = await server.getPrimaryService(Ble.service)
    this.rx = await service.getCharacteristic(Ble.rx)
    this.tx = await service.getCharacteristic(Ble.tx)
    this.tx.addEventListener('characteristicvaluechanged', this.handleNotify)
    await this.tx.startNotifications()
  }

  private handleNotify = (e: Event) => {
    const value = (e.target as BluetoothRemoteGATTCharacteristic).value
    if (value) this.onFrame(new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)))
  }

  private handleDisconnect = () => {
    if (!this.closing) this.onClose('Bluetooth link lost')
  }

  send(frame: Uint8Array): Promise<void> {
    // GATT allows one operation at a time; serialise writes.
    const run = async () => {
      if (!this.rx) throw new Error('Not connected')
      await this.rx.writeValueWithResponse(frame as BufferSource)
    }
    const p = this.writeChain.then(run, run)
    this.writeChain = p.catch(() => {})
    return p
  }

  async close() {
    this.closing = true
    this.device.removeEventListener('gattserverdisconnected', this.handleDisconnect)
    try {
      this.tx?.removeEventListener('characteristicvaluechanged', this.handleNotify)
      await this.tx?.stopNotifications()
    } catch {
      /* link already down */
    }
    this.device.gatt?.disconnect()
  }
}
