export const DSH_HOST_PROTOCOL_VERSION = 'askai.dsh-host.v1'
export const DSH_KERNEL_VERSION = '0.3.0-rc.2'
export const DSH_READY_EVENT = 'askai-dsh-runtime-ready'

export type { DshRuntimePhase, DshRuntimeStatus } from '../../shared/contracts'

export interface DshRuntimeConnection {
  baseUrl: string
  authToken: string
  kernelVersion: string
  protocolVersion: string
  generation: number
}

export interface DshReadyMessage {
  type: typeof DSH_READY_EVENT
  host: '127.0.0.1' | '::1' | 'localhost'
  port: number
  kernel: 'dsh'
  kernelVersion: string
  protocolVersion: string
  pid: number
}

export interface DshRuntimeChild {
  readonly pid?: number
  onStdout(listener: (chunk: Buffer | string) => void): void
  onStderr(listener: (chunk: Buffer | string) => void): void
  onExit(listener: (code: number | null) => void): void
  kill(): void
}

export interface DshRuntimeProcessFactory {
  spawn(options: { storageRoot: string; authTokenFile: string }): DshRuntimeChild
}
