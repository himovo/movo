import { access, readdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))

async function exists(path) {
  try { await access(path); return true } catch { return false }
}

async function executable() {
  const release = resolve(root, 'release')
  if (process.platform === 'darwin') {
    const directories = await readdir(release)
    for (const directory of directories.filter(name => name.startsWith('mac'))) {
      const candidate = resolve(release, directory, 'MOVO.app', 'Contents', 'MacOS', 'MOVO')
      if (await exists(candidate)) return candidate
    }
  }
  const candidates = process.platform === 'win32'
    ? [resolve(release, 'win-unpacked', 'MOVO.exe')]
    : [resolve(release, 'linux-unpacked', 'movo'), resolve(release, 'linux-unpacked', 'MOVO')]
  for (const candidate of candidates) if (await exists(candidate)) return candidate
  throw new Error('packaged MOVO executable was not found; run electron-builder --dir first')
}

const binary = await executable()
const child = spawn(binary, ['--dsh-runtime-smoke'], { stdio: 'inherit' })
// Windows runtime startup has a 120-second allowance; give shutdown time too.
let timedOut = false
const timeout = setTimeout(() => {
  timedOut = true
  child.kill('SIGKILL')
}, 150_000)
const code = await new Promise((resolvePromise, reject) => {
  child.once('error', reject)
  child.once('exit', resolvePromise)
})
clearTimeout(timeout)
if (code !== 0) throw new Error(timedOut
  ? 'packaged DSH Runtime smoke exceeded 150 seconds'
  : `packaged DSH Runtime smoke exited with ${code}`)
