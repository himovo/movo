import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'

/** Copy only an authorized session journal; retain its original workspace/data. */
export async function restoreLegacyNativeSession(root: string, isolationKey: string, sessionId: string): Promise<void> {
  if (!/^dsh-native-[a-zA-Z0-9_-]+$/.test(sessionId)) throw new Error('Invalid native session ID')
  const destinationKey = createHash('sha256').update(isolationKey).digest('hex')
  const destination = join(root, destinationKey)
  for (const workspace of await readdir(destination, { withFileTypes: true }).catch(() => [])) {
    if (!workspace.isDirectory() || !workspace.name.startsWith('--')) continue
    const file = join(destination, workspace.name, sessionId, 'session.v4.jsonl')
    if (await lstat(file).then(entry => entry.isFile(), () => false)) return
  }
  for (const runtime of await readdir(root, { withFileTypes: true })) {
    if (!runtime.isDirectory() || !/^[a-f0-9]{64}$/.test(runtime.name) || runtime.name === destinationKey) continue
    const sourceRoot = join(root, runtime.name)
    for (const workspace of await readdir(sourceRoot, { withFileTypes: true })) {
      if (!workspace.isDirectory() || !workspace.name.startsWith('--')) continue
      const source = join(sourceRoot, workspace.name, sessionId)
      const journal = await lstat(join(source, 'session.v4.jsonl')).catch(() => null)
      if (!journal?.isFile() || !(await lstat(source)).isDirectory()) continue
      const parent = join(root, destinationKey, workspace.name)
      const target = join(parent, sessionId)
      if (await lstat(target).catch(() => null)) return
      await mkdir(parent, { recursive: true })
      const temporary = join(parent, `.restore-${randomUUID()}`)
      try {
        await cp(source, temporary, { recursive: true, filter: path => basename(path) !== 'session.lock' })
        await rename(temporary, target)
      } finally {
        await rm(temporary, { recursive: true, force: true })
      }
      return
    }
  }
}
