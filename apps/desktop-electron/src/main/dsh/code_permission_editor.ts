import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Open TOML in a text editor without relying on a file association. */
export async function openCodeConfigInEditor(path: string, platform = process.platform): Promise<boolean> {
  if (platform === 'darwin') {
    await execFileAsync('/usr/bin/open', ['-a', 'TextEdit', path])
    return true
  }
  if (platform === 'win32') {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('notepad.exe', [path], { detached: true, stdio: 'ignore' })
      child.once('error', reject)
      child.once('spawn', () => { child.unref(); resolve() })
    })
    return true
  }
  return false
}
