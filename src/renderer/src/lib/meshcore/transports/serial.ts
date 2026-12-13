import { StreamFramer, type Transport } from './transport'

/** USB serial via Web Serial (companion_radio_usb firmware). */
export class SerialTransport implements Transport {
  readonly kind = 'serial' as const
  label = 'USB serial'
  onFrame: (frame: Uint8Array) => void = () => {}
  onClose: (reason?: string) => void = () => {}

  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private closing = false
  private framer = new StreamFramer((f) => this.onFrame(f))

  constructor(readonly port: SerialPort) {
    const info = port.getInfo()
    if (info.usbVendorId) {
      this.label = `USB ${info.usbVendorId.toString(16).padStart(4, '0')}:${(info.usbProductId ?? 0).toString(16).padStart(4, '0')}`
    }
  }

  /** Ask the user to pick a port (Electron routes this to our device picker). */
  static async request(): Promise<SerialTransport> {
    if (!('serial' in navigator)) throw new Error('Web Serial is not available')
    const port = await navigator.serial.requestPort({ filters: [] })
    return new SerialTransport(port)
  }

  /** Previously granted ports, for reconnecting without a picker. */
  static async known(): Promise<SerialPort[]> {
    if (!('serial' in navigator)) return []
    return navigator.serial.getPorts()
  }

  async open() {
    this.closing = false
    await this.port.open({ baudRate: 115200 })
    this.port.addEventListener('disconnect', this.handleDisconnect)
    void this.readLoop()
  }

  private handleDisconnect = () => {
    if (!this.closing) this.onClose('Device unplugged')
  }

  private async readLoop() {
    if (!this.port.readable) return
    this.reader = this.port.readable.getReader()
    try {
      for (;;) {
        const { value, done } = await this.reader.read()
        if (done) break
        if (value) this.framer.push(value)
      }
    } catch (e) {
      if (!this.closing) this.onClose(e instanceof Error ? e.message : String(e))
    } finally {
      this.reader?.releaseLock()
      this.reader = null
    }
  }

  async send(frame: Uint8Array) {
    if (!this.port.writable) throw new Error('Serial port is not writable')
    const writer = this.port.writable.getWriter()
    try {
      await writer.write(StreamFramer.wrap(frame))
    } finally {
      writer.releaseLock()
    }
  }

  async close() {
    this.closing = true
    this.port.removeEventListener('disconnect', this.handleDisconnect)
    try {
      await this.reader?.cancel()
    } catch {
      /* already closed */
    }
    try {
      await this.port.close()
    } catch {
      /* already closed */
    }
    this.framer.reset()
  }
}
