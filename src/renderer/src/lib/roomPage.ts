/**
 * Editing a room's home page as its admin, with the room server's console commands (see webpage.ts). Unlike loading
 * the page, these work from anywhere on the mesh: they go the way any console command does.
 */
import { runCli } from './session'
import { parseWebGet, WEB_RESET_COMMAND, webGetCommand, webPutCommand } from './webpage'

const NO_WEB = "This room doesn't run the web pages firmware."

/** The reason in a room's error reply ("Err - …"). */
function failure(reply: string): Error {
  const m = /^Err\s*-\s*(.*)$/is.exec(reply.trim())
  return new Error(m ? `The room said: ${m[1]}` : NO_WEB)
}

/** The room's home page as it serves it now, read chunk by chunk. */
export async function readRoomPage(keyHex: string, onProgress?: (done: number, total: number) => void): Promise<string> {
  const bodies: string[] = []
  let total = 1
  for (let i = 1; i <= total; i++) {
    const reply = await runCli(keyHex, webGetCommand(i))
    const chunk = parseWebGet(reply)
    if (!chunk || chunk.index !== i || (i > 1 && chunk.total !== total)) throw failure(reply)
    total = chunk.total
    bodies.push(chunk.body)
    onProgress?.(i, total)
  }
  return bodies.join('\n')
}

/**
 * Uploads a new home page, one chunk per command. The room serves it once the last chunk is in, and keeps serving its
 * old page if the upload stops partway. Resolves with the room's last reply.
 */
export async function publishRoomPage(keyHex: string, chunks: string[], onProgress?: (done: number, total: number) => void): Promise<string> {
  let reply = ''
  for (let i = 0; i < chunks.length; i++) {
    reply = await runCli(keyHex, webPutCommand(i + 1, chunks.length, chunks[i]))
    if (!/^OK\b/.test(reply.trim())) throw failure(reply)
    onProgress?.(i + 1, chunks.length)
  }
  return reply
}

/** Goes back to the page built into the room's firmware. */
export async function resetRoomPage(keyHex: string): Promise<void> {
  const reply = await runCli(keyHex, WEB_RESET_COMMAND)
  if (!/^OK\b/.test(reply.trim())) throw failure(reply)
}
