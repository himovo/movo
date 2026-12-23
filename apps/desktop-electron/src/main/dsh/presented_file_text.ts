import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'

export async function readPresentedFileText(path: string) {
  if ((await stat(path)).size > 5 * 1024 * 1024) throw new Error('Text preview is too large')
  const bytes = await readFile(path)
  if (bytes.includes(0)) throw new Error('File is not text')
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), filename: basename(path) }
}
