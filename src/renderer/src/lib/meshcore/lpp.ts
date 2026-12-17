// Cayenne LPP decoder for MeshCore telemetry (big-endian values).

export interface LppValue {
  channel: number
  type: number
  name: string
  unit: string
  value: number | number[] | { lat: number; lon: number; alt: number }
}

interface Spec {
  name: string
  unit: string
  size: number
  read: (v: DataView, o: number) => LppValue['value']
  /** Decimal places the encoding carries, for scalar values. */
  dp?: number
}

const s16 = (v: DataView, o: number) => v.getInt16(o)
const u16 = (v: DataView, o: number) => v.getUint16(o)
const u32 = (v: DataView, o: number) => v.getUint32(o)
const s24 = (v: DataView, o: number) => {
  const x = (v.getUint8(o) << 16) | (v.getUint8(o + 1) << 8) | v.getUint8(o + 2)
  return x & 0x800000 ? x - 0x1000000 : x
}

const SPECS: Record<number, Spec> = {
  0: { name: 'Digital input', unit: '', size: 1, read: (v, o) => v.getUint8(o) },
  1: { name: 'Digital output', unit: '', size: 1, read: (v, o) => v.getUint8(o) },
  2: { name: 'Analog input', unit: '', size: 2, read: (v, o) => s16(v, o) / 100, dp: 2 },
  3: { name: 'Analog output', unit: '', size: 2, read: (v, o) => s16(v, o) / 100, dp: 2 },
  100: { name: 'Generic', unit: '', size: 4, read: u32 },
  101: { name: 'Illuminance', unit: 'lx', size: 2, read: u16 },
  102: { name: 'Presence', unit: '', size: 1, read: (v, o) => v.getUint8(o) },
  103: { name: 'Temperature', unit: '°C', size: 2, read: (v, o) => s16(v, o) / 10, dp: 1 },
  104: { name: 'Humidity', unit: '%', size: 1, read: (v, o) => v.getUint8(o) / 2, dp: 1 },
  113: {
    name: 'Accelerometer',
    unit: 'g',
    size: 6,
    read: (v, o) => [s16(v, o) / 1000, s16(v, o + 2) / 1000, s16(v, o + 4) / 1000],
  },
  115: { name: 'Pressure', unit: 'hPa', size: 2, read: (v, o) => u16(v, o) / 10, dp: 1 },
  116: { name: 'Voltage', unit: 'V', size: 2, read: (v, o) => u16(v, o) / 100, dp: 2 },
  117: { name: 'Current', unit: 'A', size: 2, read: (v, o) => u16(v, o) / 1000, dp: 3 },
  118: { name: 'Frequency', unit: 'Hz', size: 4, read: u32 },
  120: { name: 'Percentage', unit: '%', size: 1, read: (v, o) => v.getUint8(o) },
  121: { name: 'Altitude', unit: 'm', size: 2, read: s16 },
  125: { name: 'Concentration', unit: 'ppm', size: 2, read: u16 },
  128: { name: 'Power', unit: 'W', size: 2, read: u16 },
  130: { name: 'Distance', unit: 'm', size: 4, read: (v, o) => u32(v, o) / 1000, dp: 3 },
  131: { name: 'Energy', unit: 'kWh', size: 4, read: (v, o) => u32(v, o) / 1000, dp: 3 },
  132: { name: 'Direction', unit: '°', size: 2, read: u16 },
  133: { name: 'Time', unit: '', size: 4, read: u32 },
  134: {
    name: 'Gyrometer',
    unit: '°/s',
    size: 6,
    read: (v, o) => [s16(v, o) / 100, s16(v, o + 2) / 100, s16(v, o + 4) / 100],
  },
  135: { name: 'Colour', unit: '', size: 3, read: (v, o) => [v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2)] },
  136: {
    name: 'GPS',
    unit: '',
    size: 9,
    read: (v, o) => ({ lat: s24(v, o) / 10000, lon: s24(v, o + 3) / 10000, alt: s24(v, o + 6) / 100 }),
  },
  142: { name: 'Switch', unit: '', size: 1, read: (v, o) => v.getUint8(o) },
}

export function decodeLpp(bytes: Uint8Array): LppValue[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out: LppValue[] = []
  let o = 0
  while (o + 2 <= bytes.length) {
    const channel = bytes[o]
    const type = bytes[o + 1]
    if (channel === 0 && type === 0) break
    const spec = SPECS[type]
    if (!spec || o + 2 + spec.size > bytes.length) break
    out.push({ channel, type, name: spec.name, unit: spec.unit, value: spec.read(v, o + 2) })
    o += 2 + spec.size
  }
  return out
}

/** LPP channel 1 is the node itself (MeshCore's TELEM_CHANNEL_SELF); sensors attached to it take channels 2 and up. */
export const SELF_CHANNEL = 1

/** What a value measures. On the node's own channel the voltage is its battery, and the temperature its chip's. */
export function lppLabel(channel: number, type: number, withChannel = channel > SELF_CHANNEL): string {
  if (channel === SELF_CHANNEL && type === 116) return 'Battery voltage'
  if (channel === SELF_CHANNEL && type === 103) return 'Chip temperature'
  const name = SPECS[type]?.name ?? `Type ${type}`
  return withChannel ? `${name} (ch ${channel})` : name
}

/** Labels for a set of values, naming the channel only where two channels measure the same thing. */
export function lppLabels(values: ReadonlyArray<{ channel: number; type: number }>): string[] {
  const names = values.map((v) => lppLabel(v.channel, v.type, false))
  const channels = new Map<string, Set<number>>()
  names.forEach((n, i) => channels.set(n, (channels.get(n) ?? new Set()).add(values[i].channel)))
  return names.map((n, i) => (channels.get(n)!.size > 1 ? lppLabel(values[i].channel, values[i].type, true) : n))
}

export const lppUnit = (type: number) => SPECS[type]?.unit ?? ''

/** Decimal places a value of this type is sent with. */
export const lppDecimals = (type: number) => SPECS[type]?.dp ?? 0

export function formatLppValue(x: LppValue): string {
  const val = x.value
  if (typeof val === 'number') {
    if (x.type === 133) return new Date(val * 1000).toLocaleString()
    return `${val.toFixed(SPECS[x.type]?.dp ?? (Number.isInteger(val) ? 0 : 2))}${x.unit ? ` ${x.unit}` : ''}`
  }
  if (Array.isArray(val)) return val.join(', ') + (x.unit ? ` ${x.unit}` : '')
  return `${val.lat.toFixed(5)}, ${val.lon.toFixed(5)} (${val.alt} m)`
}
