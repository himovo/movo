import { createHash } from 'node:crypto'
import { lstat, readFile, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

const checksum = bytes => createHash('sha256').update(bytes).digest('hex')
export function publication(folder, items) {
  if (!items.length) return
  return {folder, files:items.map(item=>({name:item.name, digest:checksum(item.bytes)}))}
}

// Never recursively remove a workspace directory. Preserve additions, edits and links.
export async function releasePublication(cwd, record) {
  if (!cwd || !record || !/^\.movo-steering-[0-9a-f-]{36}$/.test(record.folder)) return
  const dir = join(cwd,record.folder)
  if (!(await statEntry(dir))?.isDirectory()) return
  for (const file of record.files) {
    if (!/^\d+-[a-zA-Z0-9._-]+$/.test(file.name)) continue
    const path = join(dir,file.name)
    const info = await statEntry(path)
    if (info?.isFile() && info.size <= 50 * 1024 ** 2 &&
        checksum(await readFile(path)) === file.digest) await unlink(path)
  }
  await rmdir(dir).catch(error=>{
    if (!['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code)) throw error
  })
}

async function statEntry(path) {
  try { return await lstat(path) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}
