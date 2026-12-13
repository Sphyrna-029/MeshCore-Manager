export type TransportKind = 'serial' | 'ble' | 'tcp'

export interface Transport {
  readonly kind: TransportKind
  readonly label: string
  /** Called once per complete companion-protocol frame from the radio. */
  onFrame: (frame: Uint8Array) => void
  /** Called when the link drops for any reason other than close(). */
  onClose: (reason?: string) => void
  open(): Promise<void>
  send(frame: Uint8Array): Promise<void>
  close(): Promise<void>
}

/**
 * Stream framing used by USB serial and TCP: app->radio frames are '<' + u16le length + data,
 * radio->app frames are '>' + u16le length + data.
 */
export class StreamFramer {
  private buf = new Uint8Array(0)

  constructor(private onFrame: (frame: Uint8Array) => void) {}

  static wrap(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(3 + data.length)
    out[0] = 0x3c
    out[1] = data.length & 0xff
    out[2] = (data.length >> 8) & 0xff
    out.set(data, 3)
    return out
  }

  push(chunk: Uint8Array) {
    const merged = new Uint8Array(this.buf.length + chunk.length)
    merged.set(this.buf)
    merged.set(chunk, this.buf.length)
    let pos = 0
    while (merged.length - pos >= 3) {
      const type = merged[pos]
      if (type !== 0x3e) {
        pos++ // resync on unexpected byte (e.g. boot logs on serial)
        continue
      }
      const len = merged[pos + 1] | (merged[pos + 2] << 8)
      if (len === 0 || len > 300) {
        pos++
        continue
      }
      if (merged.length - pos < 3 + len) break
      const frame = merged.slice(pos + 3, pos + 3 + len)
      pos += 3 + len
      this.onFrame(frame)
    }
    this.buf = merged.slice(pos)
  }

  reset() {
    this.buf = new Uint8Array(0)
  }
}
