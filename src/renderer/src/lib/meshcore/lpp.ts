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
  2: { name: 'Analog input', unit: '', size: 2, read: (v, o) => s16(v, o) / 100 },
  3: { name: 'Analog output', unit: '', size: 2, read: (v, o) => s16(v, o) / 100 },
  100: { name: 'Generic', unit: '', size: 4, read: u32 },
  101: { name: 'Illuminance', unit: 'lx', size: 2, read: u16 },
  102: { name: 'Presence', unit: '', size: 1, read: (v, o) => v.getUint8(o) },
  103: { name: 'Temperature', unit: '°C', size: 2, read: (v, o) => s16(v, o) / 10 },
  104: { name: 'Humidity', unit: '%', size: 1, read: (v, o) => v.getUint8(o) / 2 },
  113: {
    name: 'Accelerometer',
    unit: 'g',
    size: 6,
    read: (v, o) => [s16(v, o) / 1000, s16(v, o + 2) / 1000, s16(v, o + 4) / 1000],
  },
  115: { name: 'Pressure', unit: 'hPa', size: 2, read: (v, o) => u16(v, o) / 10 },
  116: { name: 'Voltage', unit: 'V', size: 2, read: (v, o) => u16(v, o) / 100 },
  117: { name: 'Current', unit: 'A', size: 2, read: (v, o) => u16(v, o) / 1000 },
  118: { name: 'Frequency', unit: 'Hz', size: 4, read: u32 },
  120: { name: 'Percentage', unit: '%', size: 1, read: (v, o) => v.getUint8(o) },
  121: { name: 'Altitude', unit: 'm', size: 2, read: s16 },
  125: { name: 'Concentration', unit: 'ppm', size: 2, read: u16 },
  128: { name: 'Power', unit: 'W', size: 2, read: u16 },
  130: { name: 'Distance', unit: 'm', size: 4, read: (v, o) => u32(v, o) / 1000 },
  131: { name: 'Energy', unit: 'kWh', size: 4, read: (v, o) => u32(v, o) / 1000 },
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

export function formatLppValue(x: LppValue): string {
  const val = x.value
  if (typeof val === 'number') {
    if (x.type === 133) return new Date(val * 1000).toLocaleString()
    return `${Number.isInteger(val) ? val : val.toFixed(2)}${x.unit ? ` ${x.unit}` : ''}`
  }
  if (Array.isArray(val)) return val.join(', ') + (x.unit ? ` ${x.unit}` : '')
  return `${val.lat.toFixed(5)}, ${val.lon.toFixed(5)} (${val.alt} m)`
}
