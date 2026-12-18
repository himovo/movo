import { readJson, sendJson } from '../http-utils.mjs'

export async function readCuaStatusSnapshot(runtime) {
  const cuaAccess = runtime.cuaAccessService()
  const platform = process.platform
  if (!cuaAccess) {
    return {
      supported: platform === 'win32' && runtime.hasComputerUseProvider(),
      platform,
      provider: runtime.computerUseProviderName() ?? null,
      ptcPersistent: runtime.isPtcPersistent(),
      systemStatus: null,
      applications: { allowedApps: [], blockedApps: [], durable: true },
      applicationIcons: {},
    }
  }

  let systemStatus
  let applications
  let applicationIcons
  try {
    ;[systemStatus, applications, applicationIcons] = await Promise.all([
      cuaAccess.systemStatus(),
      cuaAccess.applications(),
      cuaAccess.applicationIcons().catch(() => ({})),
    ])
  } catch (error) {
    const causeMsg = error instanceof Error && error.cause instanceof Error
      ? ` (cause: ${error.cause.message})`
      : ''
    throw new Error(`${error instanceof Error ? error.message : String(error)}${causeMsg}`)
  }
  const ptc = cuaAccess.ptcConfiguration()
  return {
    supported: true,
    platform,
    provider: runtime.computerUseProviderName() ?? 'dsh-cua',
    ptcPersistent: Boolean(ptc?.persistent),
    systemStatus,
    applications,
    applicationIcons,
  }
}

export async function handleCuaRuntimeRoute(request, response, runtime, subparts) {
  const action = subparts.join('/')

  if (request.method === 'GET' && (action === '' || action === 'status')) {
    const snapshot = await readCuaStatusSnapshot(runtime)
    return sendJson(response, 200, snapshot)
  }

  const cuaAccess = runtime.cuaAccessService()
  if (!cuaAccess) {
    return sendJson(response, 400, {
      error: {
        code: 'cua_access_unavailable',
        message: 'Native CUA permission controls are unavailable on this platform or runtime',
      },
    })
  }

  if (request.method === 'POST' && action === 'request-permission') {
    const body = await readJson(request)
    const permission = String(body.permission || '')
    const locale = String(body.locale || 'en')
    const systemStatus = await cuaAccess.requestPermission(permission, locale)
    return sendJson(response, 200, { systemStatus })
  }

  if (request.method === 'POST' && action === 'open-settings') {
    const body = await readJson(request)
    const permission = String(body.permission || '')
    const locale = String(body.locale || 'en')
    await cuaAccess.openSettings(permission, locale)
    return sendJson(response, 200, { opened: true })
  }

  if (request.method === 'POST' && action === 'revoke') {
    const body = await readJson(request)
    const appId = String(body.id || '')
    if (!appId) throw new Error('Application id is required')
    await cuaAccess.revoke(appId)
    return sendJson(response, 200, { revoked: true })
  }

  if (request.method === 'POST' && action === 'retry-approval') {
    const body = await readJson(request)
    const appId = String(body.id || '')
    if (!appId) throw new Error('Application id is required')
    await cuaAccess.retryApproval(appId)
    return sendJson(response, 200, { cleared: true })
  }

  return sendJson(response, 404, {
    error: { code: 'not_found', message: 'Unknown CUA runtime route' },
  })
}
