/** Telemetry readings, saved as they arrive so they can be graphed. */
import Dexie from 'dexie'
import { db, type TelemetryReading } from './db'
import { toHex } from './meshcore/bytes'
import { decodeLpp, type LppValue } from './meshcore/lpp'
import type { Contact } from './meshcore/types'
import { requireClient } from './session'
import { sensorValues } from './sensorSeries'

/** When each node's latest reading came, as far as this session knows. */
const latest = new Map<string, number>()

/** Saves the numbers in a telemetry reply. A reply with none (only a position, say) saves nothing. */
export async function recordReading(key: string, lpp: LppValue[], at = Date.now()): Promise<void> {
  const values = sensorValues(lpp)
  if (!values.length) return
  latest.set(key, Math.max(at, latest.get(key) ?? 0))
  try {
    await db.telemetry.add({ key, at, values })
  } catch (e) {
    console.warn('Could not save a telemetry reading', e)
  }
}

/** When the node's latest saved reading came, or 0 if there is none. */
export async function lastReadingAt(key: string): Promise<number> {
  const known = latest.get(key)
  if (known !== undefined) return known
  const last = await db.telemetry.where('[key+at]').between([key, Dexie.minKey], [key, Dexie.maxKey]).last()
  const at = Math.max(last?.at ?? 0, latest.get(key) ?? 0)
  latest.set(key, at)
  return at
}

/** Asks a node for its telemetry, saves the numbers for graphing, and returns everything it sent. */
export async function requestTelemetry(contact: Contact): Promise<LppValue[]> {
  const values = decodeLpp(await requireClient().getTelemetry(contact.publicKey))
  await recordReading(toHex(contact.publicKey), values)
  return values
}

/** Deletes a node's readings and returns them, for an undo. */
export async function clearReadings(key: string): Promise<TelemetryReading[]> {
  const range = db.telemetry.where('[key+at]').between([key, Dexie.minKey], [key, Dexie.maxKey])
  const gone = await range.toArray()
  await range.delete()
  latest.delete(key)
  return gone
}

export async function restoreReadings(readings: TelemetryReading[]): Promise<void> {
  await db.telemetry.bulkPut(readings)
  for (const key of new Set(readings.map((r) => r.key))) latest.delete(key)
}
