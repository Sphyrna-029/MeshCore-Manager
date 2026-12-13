import { StreamFramer, type Transport } from './transport'

/** TCP/Wi-Fi (companion_radio_wifi firmware). Sockets live in the main process; see src/main/tcp.ts. */
export class TcpTransport implements Transport {
  readonly kind = 'tcp' as const
  onFrame: (frame: Uint8Array) => void = () => {}
  onClose: (reason?: string) => void = () => {}

  private id: string | null = null
  private closing = false
  private framer = new StreamFramer((f) => this.onFrame(f))
  private unsubs: Array<() => void> = []

  constructor(
    readonly host: string,
    readonly port: number,
  ) {}

  get label() {
    return `${this.host}:${this.port}`
  }

  async open() {
    this.closing = false
    const api = window.meshcore.tcp
    this.id = await api.connect(this.host, this.port)
    const id = this.id
    this.unsubs.push(
      api.onData(id, (chunk) => this.framer.push(chunk)),
      api.onClose(id, (reason) => {
        if (!this.closing) this.onClose(reason ?? 'Connection closed')
      }),
    )
  }

  async send(frame: Uint8Array) {
    if (!this.id) throw new Error('Not connected')
    await window.meshcore.tcp.write(this.id, StreamFramer.wrap(frame))
  }

  async close() {
    this.closing = true
    this.unsubs.forEach((u) => u())
    this.unsubs = []
    if (this.id) await window.meshcore.tcp.close(this.id)
    this.id = null
    this.framer.reset()
  }
}
