import type { SettingsStore } from './store'

export async function useDevelopmentBackend(settings: SettingsStore, uiUrl: string, backendUrl: string, serviceUrl?: string): Promise<void> {
  const normalizedBackend = backendUrl.trim().replace(/\/$/, '')
  if (!normalizedBackend) return
  const configured = serviceUrl?.trim().replace(/\/+$/, '')
  const serviceAddress = configured && configured !== 'local' ? configured : uiUrl
  const current = settings.get()
  if (current.backend_url === normalizedBackend && current.service_url === serviceAddress && current.server_configured) return
  await settings.update({
    ...current,
    backend_url: normalizedBackend,
    service_url: serviceAddress,
    service_main_id: undefined,
    server_configured: true,
  })
  console.info('[desktop] development backend configured', { backendUrl: normalizedBackend, serviceUrl: serviceAddress, uiUrl })
}
