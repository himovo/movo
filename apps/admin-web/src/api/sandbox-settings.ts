import { apiClient } from './client'

export type SandboxRuntimeMode = 'on_demand' | 'forced'

export interface SandboxStatus {
  enabled: boolean
  healthy: boolean
  running?: number
  pending?: number
  capacity?: number
  task_capacity?: number
  clean_limit?: number
  clean_ready?: number
  clean_hits?: number
  clean_misses?: number
  clean_failures?: number
  skill_builds?: number
  skill_preparing?: number
  skill_failed?: number
  resident_containers?: number
  max_pending?: number
  plugin_runtimes?: number
  plugin_idle_seconds?: number
  runtime_mode?: SandboxRuntimeMode
}

export async function fetchSandboxStatus(): Promise<SandboxStatus> {
  const { data } = await apiClient.get<SandboxStatus>('/api/settings/sandbox/status')
  return data
}

export async function saveSandboxSettings(settings: {
  capacity: number
  resident_capacity: number
  max_pending: number
  plugin_idle_seconds: number
  runtime_mode: SandboxRuntimeMode
}): Promise<void> {
  await apiClient.put('/api/settings/sandbox/settings', settings)
}
