import { exchangeSsoCode, fetchSsoProviders } from '../../api/sso'
import { authorizeDesktopSso, getSettings } from '../../platform/electron'

let autoPending = false

export function scheduleDesktopSso() {
  autoPending = true
}

export async function desktopCatalog() {
  const settings = await getSettings()
  return fetchSsoProviders(settings.service_main_id || '')
}

export function claimAutoLogin() {
  const pending = autoPending
  autoPending = false
  return pending
}

export async function completeDesktopSso(url: string, state: string) {
  const code = await authorizeDesktopSso(url, state)
  return code ? exchangeSsoCode({ code, state }) : null
}
