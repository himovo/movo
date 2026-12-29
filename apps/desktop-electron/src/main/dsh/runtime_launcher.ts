import { randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

import { RuntimeLogBuffer } from './runtime_log_buffer'
import { probeRuntimeHealth, type RuntimeHealth } from './runtime_health'
import {
  DSH_HOST_PROTOCOL_VERSION,
  DSH_KERNEL_VERSION,
  DSH_READY_EVENT,
  type DshReadyMessage,
  type DshRuntimeChild,
  type DshRuntimeConnection,
  type DshRuntimeProcessFactory,
  type DshRuntimeStatus,
} from './runtime_contracts'

interface LauncherOptions {
  storageRoot: string
  controlRoot: string
  startupTimeoutMs?: number
  healthIntervalMs?: number
  maxConsecutiveRestarts?: number
  processFactory: DshRuntimeProcessFactory
  healthProbe?: typeof probeRuntimeHealth
  restartDelaysMs?: readonly number[]
}

const INITIAL_STATUS: DshRuntimeStatus = {
  phase: 'stopped', generation: 0, restart_count: 0,
  kernel_version: DSH_KERNEL_VERSION, protocol_version: DSH_HOST_PROTOCOL_VERSION,
}

export class DshRuntimeLauncher {
  private readonly events = new EventEmitter()
  private readonly logs = new RuntimeLogBuffer()
  private readonly healthProbe: typeof probeRuntimeHealth
  private readonly restartDelaysMs: readonly number[]
  private statusValue: DshRuntimeStatus = { ...INITIAL_STATUS }
  private child: DshRuntimeChild | null = null
  private connectionValue: DshRuntimeConnection | null = null
  private lifecycle: Promise<void> = Promise.resolve()
  private desiredRunning = false
  private healthTimer: NodeJS.Timeout | null = null
  private consecutiveHealthFailures = 0

  get storageRoot() { return this.options.storageRoot }

  constructor(private readonly options: LauncherOptions) {
    this.healthProbe = options.healthProbe ?? probeRuntimeHealth
    this.restartDelaysMs = options.restartDelaysMs ?? [250, 1000, 3000]
  }

  status(): DshRuntimeStatus { return structuredClone(this.statusValue) }
  connection(): DshRuntimeConnection | null { return this.connectionValue ? { ...this.connectionValue } : null }
  diagnostics(): readonly string[] { return this.logs.snapshot() }
  onStatus(listener: (status: DshRuntimeStatus) => void): () => void {
    this.events.on('status', listener)
    return () => this.events.off('status', listener)
  }

  async start(): Promise<DshRuntimeStatus> {
    this.desiredRunning = true
    await this.enqueue(async () => {
      if (this.child && this.connectionValue) return
      await this.launch('starting')
    })
    return this.status()
  }

  async restart(): Promise<DshRuntimeStatus> {
    this.desiredRunning = true
    await this.enqueue(async () => {
      await this.stopChild(false)
      this.statusValue = { ...this.statusValue, restart_count: 0 }
      await this.launch('restarting')
    })
    return this.status()
  }

  async stop(): Promise<DshRuntimeStatus> {
    this.desiredRunning = false
    await this.enqueue(async () => {
      this.setStatus({ phase: 'stopping' })
      await this.stopChild(false)
      this.setStatus({ phase: 'stopped', port: undefined, pid: undefined, last_error: undefined })
    })
    return this.status()
  }

  private async launch(phase: 'starting' | 'restarting'): Promise<void> {
    this.clearHealthTimer()
    const generation = this.statusValue.generation + 1
    const authToken = randomBytes(32).toString('base64url')
    await mkdir(this.options.controlRoot, { recursive: true, mode: 0o700 })
    await mkdir(this.options.storageRoot, { recursive: true })
    const authTokenFile = join(this.options.controlRoot, `runtime-${process.pid}-${generation}.token`)
    await writeFile(authTokenFile, authToken, { encoding: 'utf8', mode: 0o600 })
    this.setStatus({ phase, generation, port: undefined, pid: undefined, last_error: undefined })
    const child = this.options.processFactory.spawn({ storageRoot: this.options.storageRoot, authTokenFile })
    this.child = child
    let stdout = ''
    const ready = new Promise<DshReadyMessage>((resolvePromise, reject) => {
      const timeout = setTimeout(() => reject(new Error('DSH Runtime startup timed out')), this.options.startupTimeoutMs ?? 30_000)
      child.onStdout(chunk => {
        const text = String(chunk)
        this.logs.append('stdout', text, [authToken])
        stdout += text
        while (stdout.includes('\n')) {
          const index = stdout.indexOf('\n')
          const line = stdout.slice(0, index).trim()
          stdout = stdout.slice(index + 1)
          if (!line) continue
          try {
            const message = JSON.parse(line) as Partial<DshReadyMessage>
            if (message.type !== DSH_READY_EVENT) continue
            clearTimeout(timeout)
            resolvePromise(message as DshReadyMessage)
          } catch {}
        }
      })
      child.onStderr(chunk => this.logs.append('stderr', String(chunk), [authToken]))
      child.onExit(code => {
        clearTimeout(timeout)
        if (this.child === child) this.handleUnexpectedExit(child, code)
        reject(new Error(`DSH Runtime exited before ready (${code ?? 'unknown'})`))
      })
    })
    try {
      const message = await ready
      this.assertReadyMessage(message)
      const connection: DshRuntimeConnection = {
        baseUrl: `http://${message.host}:${message.port}`,
        authToken,
        kernelVersion: message.kernelVersion,
        protocolVersion: message.protocolVersion,
        generation,
      }
      await this.probeHealth(connection)
      if (this.child !== child || !this.desiredRunning) {
        child.kill()
        return
      }
      this.connectionValue = connection
      this.consecutiveHealthFailures = 0
      this.setStatus({ phase: 'ready', port: message.port, pid: message.pid, last_error: undefined })
      this.scheduleHealthCheck(child, connection)
    } catch (error) {
      if (this.child === child) {
        this.child = null
        child.kill()
      }
      this.connectionValue = null
      if (this.desiredRunning) await this.scheduleRestart(error)
      else this.setStatus({ phase: 'stopped' })
    } finally {
      await rm(authTokenFile, { force: true })
    }
  }

  private assertReadyMessage(message: DshReadyMessage): void {
    if (!['127.0.0.1', '::1', 'localhost'].includes(message.host)) throw new Error('DSH Runtime announced a non-loopback address')
    if (!Number.isInteger(message.port) || message.port < 1 || message.port > 65535) throw new Error('DSH Runtime announced an invalid port')
    if (message.kernel !== 'dsh' || message.kernelVersion !== DSH_KERNEL_VERSION) throw new Error('DSH Runtime kernel version handshake failed')
    if (message.protocolVersion !== DSH_HOST_PROTOCOL_VERSION) throw new Error('DSH Runtime protocol version handshake failed')
  }

  private handleUnexpectedExit(child: DshRuntimeChild, code: number | null): void {
    if (this.child !== child) return
    this.child = null
    this.connectionValue = null
    this.clearHealthTimer()
    if (this.desiredRunning && this.statusValue.phase === 'ready') {
      void this.enqueue(() => this.scheduleRestart(new Error(`DSH Runtime exited (${code ?? 'unknown'})`)))
    }
  }

  private async scheduleRestart(error: unknown): Promise<void> {
    if (!this.desiredRunning) return
    const next = this.statusValue.restart_count + 1
    const maximum = this.options.maxConsecutiveRestarts ?? this.restartDelaysMs.length
    const message = error instanceof Error ? error.message : String(error)
    if (next > maximum) {
      this.setStatus({ phase: 'failed', restart_count: next - 1, last_error: message, port: undefined, pid: undefined })
      return
    }
    this.setStatus({ phase: 'restarting', restart_count: next, last_error: message, port: undefined, pid: undefined })
    await new Promise(resolvePromise => setTimeout(resolvePromise, this.restartDelaysMs[Math.min(next - 1, this.restartDelaysMs.length - 1)] ?? 0))
    if (this.desiredRunning && !this.child) await this.launch('restarting')
  }

  private scheduleHealthCheck(child: DshRuntimeChild, connection: DshRuntimeConnection): void {
    this.clearHealthTimer()
    this.healthTimer = setTimeout(() => {
      void this.probeHealth(connection).then(() => {
        if (this.child !== child) return
        this.consecutiveHealthFailures = 0
        if (this.statusValue.restart_count > 0) this.setStatus({ restart_count: 0, last_error: undefined })
        this.scheduleHealthCheck(child, connection)
      }, error => {
        if (this.child !== child) return
        this.consecutiveHealthFailures += 1
        if (this.consecutiveHealthFailures >= 3) child.kill()
        else this.scheduleHealthCheck(child, connection)
        this.logs.append('stderr', `health check failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    }, this.options.healthIntervalMs ?? 5_000)
  }

  private async stopChild(allowRestart: boolean): Promise<void> {
    this.clearHealthTimer()
    const child = this.child
    this.child = null
    this.connectionValue = null
    if (!allowRestart) this.consecutiveHealthFailures = 0
    if (child) {
      await new Promise<void>(resolvePromise => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          resolvePromise()
        }
        child.onExit(finish)
        child.kill()
        setTimeout(finish, 3_000)
      })
    }
  }

  private clearHealthTimer(): void {
    if (this.healthTimer) clearTimeout(this.healthTimer)
    this.healthTimer = null
  }

  private async probeHealth(connection: DshRuntimeConnection): Promise<RuntimeHealth> {
    return await this.healthProbe(connection, AbortSignal.timeout(3_000))
  }

  private setStatus(patch: Partial<DshRuntimeStatus>): void {
    this.statusValue = { ...this.statusValue, ...patch }
    this.events.emit('status', this.status())
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const next = this.lifecycle.then(operation, operation)
    this.lifecycle = next.then(() => undefined, () => undefined)
    return next
  }
}
