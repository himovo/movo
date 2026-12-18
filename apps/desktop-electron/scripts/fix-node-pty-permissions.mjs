import { chmod, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'

if (process.platform !== 'win32') {
  const prebuilds = resolve('node_modules', 'node-pty', 'prebuilds')
  try {
    for (const platform of await readdir(prebuilds)) {
      if (!platform.startsWith('darwin-') && !platform.startsWith('linux-')) continue
      await chmod(resolve(prebuilds, platform, 'spawn-helper'), 0o755).catch(() => {})
    }
  } catch {
    // node-pty may be intentionally absent in dependency-only workflows.
  }
}
