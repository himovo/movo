import { withDesktopArtifacts } from './desktop-plugin-artifacts.mjs'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import { dirname, resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { pluginUserHome } from './plugin-user-home.mjs'
import { RuntimeIdleReaper } from './runtime-idle-reaper.mjs'
import { SharedOperation } from './shared-operation.mjs'

const HOST_ENTRY = resolve(dirname(fileURLToPath(import.meta.url)), 'host.mjs')
const READY_EVENT = 'askai-dsh-runtime-ready'

export function pluginChildEnvironment(token, home) {
  const names = [
    'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT',
    'TEMP', 'TMP', 'TMPDIR', 'NODE_ENV', 'DSH_TELEMETRY_DISABLED',
    'MOVO_RUNTIME_EXTENSION_MODULE',
  ]
  const env = Object.fromEntries(names.filter(name => process.env[name] !== undefined)
    .map(name => [name, process.env[name]]))
  env.DSH_RUNTIME_HOST_TOKEN = token
  env.MOVO_DSH_PLUGIN_CHILD = '1'
  env.HOME = home
  env.USERPROFILE = home
  env.APPDATA = resolve(home, 'AppData', 'Roaming')
  env.LOCALAPPDATA = resolve(home, 'AppData', 'Local')
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
  return env
}

function waitForReady(child) {
  return new Promise((resolveReady, rejectReady) => {
    let output = ''
    let errorOutput = ''
    const timeout = setTimeout(() => rejectReady(new Error('isolated plugin Runtime did not start')), 30000)
    const cleanup = () => {
      clearTimeout(timeout)
      child.stdout.off('data', onData)
      child.stderr.off('data', onError)
      child.off('exit', onExit)
      child.off('error', onSpawnError)
    }
    const onSpawnError = error => { cleanup(); rejectReady(error) }
    const onExit = code => { cleanup(); rejectReady(new Error(`isolated plugin Runtime exited (${code}): ${errorOutput.slice(-800)}`)) }
    const onError = chunk => { errorOutput = (errorOutput + String(chunk)).slice(-1600) }
    const onData = chunk => {
      output += String(chunk)
      let lineEnd
      while ((lineEnd = output.indexOf('\n')) >= 0) {
        const line = output.slice(0, lineEnd)
        output = output.slice(lineEnd + 1)
        try {
          const event = JSON.parse(line)
          if (event.type === READY_EVENT && Number.isInteger(event.port)) {
            cleanup()
            resolveReady(event.port)
            return
          }
        } catch { /* DSH may write ordinary startup diagnostics. */ }
      }
    }
    child.on('exit', onExit)
    child.on('error', onSpawnError)
    child.stdout.on('data', onData)
    child.stderr.on('data', onError)
  })
}

function requestJson(port, token, method, path, body, signal) {
  return new Promise((resolveRequest, rejectRequest) => {
    const request = httpRequest({
      hostname: '127.0.0.1', port, path, method, signal,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    }, response => {
      let text = ''
      response.on('data', chunk => { text += String(chunk) })
      response.on('end', () => {
        let result
        try { result = JSON.parse(text) } catch { rejectRequest(new Error('isolated plugin Runtime returned invalid JSON')); return }
        if (response.statusCode >= 400) rejectRequest(new Error(result?.error?.message || 'isolated plugin Runtime failed'))
        else resolveRequest(result)
      })
    })
    request.on('error', rejectRequest)
    request.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

export class IsolatedPluginRuntimePool {
  #creation = new SharedOperation()
  #reaper = new RuntimeIdleReaper({
    idleMs: 900_000,
    canRetire: async entry => (await requestJson(entry.port, entry.token, 'GET',
      `/v1/runtimes/${entry.runtime.runtimeId}/idle`, undefined, AbortSignal.timeout(2500))).idle === true,
    onIdle: entry => this.dispose(entry.runtime.runtimeId),
  })
  #byRuntime = new Map()
  #byIsolation = new Map()

  constructor(storageRoot) { this.storageRoot = storageRoot }

  async create(body) {
    return this.#creation.run(body.isolationKey, () => withDesktopArtifacts(this.storageRoot, body, () => this.#create(body)))
  }

  async #create(body) {
    if (this.#byIsolation.has(body.isolationKey)) throw new Error('isolation key already has a Runtime')
    const token = randomBytes(32).toString('hex')
    const home = pluginUserHome(this.storageRoot, body)
    await mkdir(home, { recursive: true })
    const child = spawn(process.execPath, [HOST_ENTRY, '--host', '127.0.0.1', '--port', '0', '--storage-root', this.storageRoot], {
      env: pluginChildEnvironment(token, home), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    let port
    try {
      port = await waitForReady(child)
      const created = await requestJson(port, token, 'POST', '/v1/runtimes', body)
      const runtime = await requestJson(port, token, 'GET', `/v1/runtimes/${created.runtimeId}`)
      const entry = { child, port, token, runtime }
      child.stdout.on('data', () => {})
      child.stderr.on('data', () => {})
      this.#byRuntime.set(runtime.runtimeId, entry)
      this.#byIsolation.set(body.isolationKey, entry)
      this.#reaper.add(entry)
      child.once('exit', () => {
        this.#reaper.delete(entry)
        this.#byRuntime.delete(runtime.runtimeId)
        if (this.#byIsolation.get(body.isolationKey) === entry) this.#byIsolation.delete(body.isolationKey)
      })
      return runtime
    } catch (error) {
      child.kill('SIGTERM')
      throw error
    }
  }

  get(runtimeId) { return this.#byRuntime.get(runtimeId) }
  upgradeTarget(entry, path) {
    return { url: `ws://127.0.0.1:${entry.port}${path}`,
      headers: { authorization: `Bearer ${entry.token}` } }
  }
  findByIsolation(isolationKey) { return this.#byIsolation.get(isolationKey)?.runtime }
  inventory() { return [...this.#byRuntime.values()].map(entry => entry.runtime) }

  async exportCompletedSeed(runtimeId, sessionId, side) {
    const entry = this.get(runtimeId)
    if (!entry) throw new Error(`runtime not found: ${runtimeId}`)
    const result = await this.#reaper.use(entry, () => requestJson(entry.port, entry.token, 'POST',
      `/v1/runtimes/${runtimeId}/seed-export`, { sessionId, side }))
    return result.seed
  }

  async createSession(entry, body) {
    return await this.#reaper.use(entry, () => requestJson(entry.port, entry.token, 'POST',
      `/v1/runtimes/${entry.runtime.runtimeId}/trusted-session`, body))
  }

  async forward(entry, request, response) {
    const target = new URL(request.url, `http://127.0.0.1:${entry.port}`)
    await this.#reaper.forward(entry, request, () => new Promise((resolveForward, rejectForward) => {
      let finished = false
      const finish = error => {
        if (finished) return
        finished = true
        if (error) rejectForward(error)
        else resolveForward()
      }
      const upstream = httpRequest(target, {
        method: request.method,
        headers: { ...request.headers, host: `127.0.0.1:${entry.port}`, authorization: `Bearer ${entry.token}` },
      }, result => {
        response.writeHead(result.statusCode ?? 502, result.headers)
        result.pipe(response)
        result.once('end', () => finish())
        result.once('error', finish)
      })
      upstream.once('error', finish)
      response.once('close', () => { upstream.destroy(); finish() })
      request.pipe(upstream)
    }))
  }

  async dispose(runtimeId, { purge = false } = {}) {
    const entry = this.#byRuntime.get(runtimeId)
    if (!entry) throw new Error(`runtime not found: ${runtimeId}`)
    this.#reaper.delete(entry)
    this.#byRuntime.delete(runtimeId)
    this.#byIsolation.delete(entry.runtime.isolationKey)
    try { await requestJson(entry.port, entry.token, 'DELETE', `/v1/runtimes/${runtimeId}${purge ? '?purge=1' : ''}`) }
    finally { entry.child.kill('SIGTERM') }
  }

  async disposeAll() {
    this.#reaper.stop()
    await this.#creation.drain()
    await Promise.allSettled([...this.#byRuntime.keys()].map(runtimeId => this.dispose(runtimeId)))
  }
}
