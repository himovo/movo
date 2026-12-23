import type { EnterpriseConnectionResult } from '../../shared/contracts'
import { enterpriseEndpoints } from '../../shared/server_address'
import type { SettingsStore } from './store'

interface SetupStatus {
  completed?: boolean
  orgName?: string
  mainId?: string
  ready?: boolean
}

export async function connectEnterpriseServer(
  address: string,
  settings: SettingsStore,
  fetcher: typeof fetch = fetch,
): Promise<EnterpriseConnectionResult> {
  const endpoints = enterpriseEndpoints(address)
  let response: Response
  try {
    response = await fetcher(endpoints.setup_status_url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`Unable to connect to this MOVO service: ${reason}`)
  }
  if (!response.ok) throw new Error(`MOVO service validation failed (HTTP ${response.status})`)

  let status: SetupStatus
  try {
    status = await response.json() as SetupStatus
  } catch {
    throw new Error('This address did not return a valid MOVO service response')
  }
  if (!status.completed) {
    throw new Error('This MOVO deployment has not completed administrator setup')
  }

  const current = settings.get()
  const saved = await settings.update({
    ...current,
    service_url: endpoints.service_url,
    service_main_id: String(status.mainId || ''),
    backend_url: endpoints.backend_url,
    agent_ws_url: endpoints.agent_ws_url,
    server_configured: true,
    user_id: '',
    auth_token: '',
  })
  return {
    settings: saved,
    org_name: String(status.orgName || ''),
    main_id: String(status.mainId || ''),
    services_ready: status.ready !== false,
  }
}
