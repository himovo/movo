import { spawn } from 'node:child_process'
import { bundlePreload } from './bundle-preload.mjs'
import { once } from 'node:events'
import { watch } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { startTypeScriptWatch } from './typescript-watch.mjs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { resolveMovoSource } from './movo-source.mjs'
import { assertElectronDependency } from './check-electron-dependency.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const [major, minor, patch] = process.versions.node.split('.').map(Number)
const useElectronNode = !(major > 26 || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1)))
  || (major === 24 && (minor > 22 || (minor === 22 && patch >= 3))))
const runtimeNode = useElectronNode ? require('electron') : process.execPath
assertElectronDependency(root)
const movoSource = resolveMovoSource()
const userWeb = resolve(movoSource, 'apps/user-web')
// Use local services unless the developer explicitly configures another origin.
// Set MOVO_DEV_SERVICE_URL=local to keep the local-backend workflow.
const configuredService = process.env.MOVO_DEV_SERVICE_URL?.trim()
const serviceUrl = configuredService === 'local'
  ? ''
  : (configuredService || '').replace(/\/+$/, '')
if (serviceUrl && !/^https?:\/\/[^/]+$/i.test(serviceUrl)) {
  throw new Error('MOVO_DEV_SERVICE_URL must be an HTTP(S) service origin or "local"')
}
// Keep the online-backed preview separate from an existing local-stack Vite on 3000.
const uiPort = serviceUrl ? 3011 : 3000
const uiUrl = `http://127.0.0.1:${uiPort}`
const children = new Set()
let themeWatcher = null
let themeRestartTimer = null

function run(command, args, cwd, env = process.env, shell = process.platform === 'win32') {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit', shell })
  children.add(child)
  child.once('exit', () => children.delete(child))
  return child
}

function runAndWait(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = run(command, args, cwd)
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)))
  })
}

async function waitFor(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {}
    await delay(250)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function isReady(url) {
  try { return (await fetch(url)).ok } catch { return false }
}

async function verifyServiceProxy() {
  if (!serviceUrl) return
  const path = '/admin-api/api/setup/status'
  const expected = await (await fetch(`${serviceUrl}${path}`, { signal: AbortSignal.timeout(10_000) })).json()
  const response = await fetch(`${uiUrl}${path}`, { signal: AbortSignal.timeout(10_000) })
  const actual = response.ok ? await response.json().catch(() => null) : null
  if (!expected?.completed || !expected?.mainId || actual?.mainId !== expected.mainId) {
    throw new Error(`The Vite server on ${uiUrl} is not proxying to ${serviceUrl}. Stop the existing server on port ${uiPort} and run npm run dev again.`)
  }
}

function shutdown() {
  if (themeRestartTimer) clearTimeout(themeRestartTimer)
  themeWatcher?.close()
  themeWatcher = null
  for (const child of children) child.kill('SIGTERM')
}

let electron = null
let electronRestarting = false
let electronRestartQueued = false
let shuttingDown = false

function launchElectron() {
  // Spawn the Windows executable directly: cmd/npx can return while the GUI
  // process is still running, ending the dev supervisor and orphaning Vite.
  const executable = process.platform === 'win32'
    ? resolve(root, 'node_modules/electron/dist/electron.exe')
    : 'npx'
  const child = run(
    executable,
    process.platform === 'win32' ? ['.'] : ['electron', '.'],
    root,
    {
      ...process.env,
      MOVO_DEV_SERVER_URL: uiUrl,
      MOVO_DEV_SERVICE_URL: serviceUrl,
      ...(serviceUrl && {
        MOVO_DEV_BACKEND_URL: `${serviceUrl}/askai-api`,
      }),
      MOVO_SOURCE_DIR: movoSource,
      MOVO_DSH_NODE_EXECUTABLE: runtimeNode,
      MOVO_DSH_ELECTRON_AS_NODE: useElectronNode ? '1' : '',
    },
    false,
  )
  electron = child
  child.once('exit', (code) => {
    if (electron !== child) return
    electron = null
    if (electronRestarting || shuttingDown) return
    shutdown()
    process.exit(code || 0)
  })
}

async function restartElectron() {
  if (shuttingDown) return
  if (electronRestarting) {
    electronRestartQueued = true
    return
  }

  electronRestarting = true
  do {
    electronRestartQueued = false
    const previous = electron
    electron = null
    if (previous && previous.exitCode === null) {
      previous.kill('SIGTERM')
      await once(previous, 'exit')
    }
    if (!shuttingDown) { await bundlePreload(); launchElectron() }
  } while (electronRestartQueued && !shuttingDown)
  electronRestarting = false
}

function stop() {
  shuttingDown = true
  shutdown()
}

process.once('SIGINT', stop)
process.once('SIGTERM', stop)

await runAndWait('npm', ['run', 'compile'], root)
let markCompilerReady
const compilerReady = new Promise((resolve) => { markCompilerReady = resolve })
const compiler = startTypeScriptWatch({
  cwd: root,
  onReady: markCompilerReady,
  onSuccessfulRebuild: () => {
    console.log('\nElectron main/preload code rebuilt; restarting the desktop process...')
    void restartElectron()
  },
})
children.add(compiler)
compiler.once('exit', () => children.delete(compiler))
if (!await isReady(uiUrl)) {
  run('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(uiPort), '--strictPort'], userWeb, {
    ...process.env,
    MOVO_DEV_SERVICE_URL: serviceUrl,
  })
}
await Promise.all([
  waitFor(uiUrl),
  compilerReady,
])
try {
  await verifyServiceProxy()
} catch (error) {
  stop()
  throw error
}
await bundlePreload()
launchElectron()
if (process.platform === 'win32') {
  themeWatcher = watch(resolve(root, 'assets'), (_event, filename) => {
    if (!/^windows-.*-theme\.css$/.test(String(filename ?? ''))) return
    if (themeRestartTimer) clearTimeout(themeRestartTimer)
    themeRestartTimer = setTimeout(() => {
      themeRestartTimer = null
      console.log('\nWindows theme changed; restarting the desktop process...')
      void restartElectron()
    }, 150)
  })
}
