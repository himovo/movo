import { DSH_HOST_PROTOCOL_VERSION, DSH_KERNEL_VERSION, type DshRuntimeConnection } from './runtime_contracts'

export interface RuntimeHealth {
  ok: boolean
  kernel: string
  version: string
  protocolVersion: string
}

export async function probeRuntimeHealth(
  connection: Pick<DshRuntimeConnection, 'baseUrl' | 'authToken'>,
  signal?: AbortSignal,
): Promise<RuntimeHealth> {
  const response = await fetch(`${connection.baseUrl}/health`, {
    headers: { authorization: `Bearer ${connection.authToken}` },
    signal,
  })
  if (!response.ok) throw new Error(`DSH Runtime health returned ${response.status}`)
  const health = await response.json() as RuntimeHealth
  if (health.ok !== true || health.kernel !== 'dsh') throw new Error('DSH Runtime returned an invalid health document')
  if (health.version !== DSH_KERNEL_VERSION) {
    throw new Error(`DSH Runtime version mismatch: expected ${DSH_KERNEL_VERSION}, received ${health.version}`)
  }
  if (health.protocolVersion !== DSH_HOST_PROTOCOL_VERSION) {
    throw new Error(`DSH Runtime protocol mismatch: expected ${DSH_HOST_PROTOCOL_VERSION}, received ${health.protocolVersion}`)
  }
  return health
}
