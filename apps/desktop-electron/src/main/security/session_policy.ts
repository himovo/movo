import type { Session } from 'electron'

const installed = new WeakSet<Session>()
const passivePermissions = new Set(['clipboard-sanitized-write', 'fullscreen'])

export function installSessionPolicy(session: Session): void {
  if (installed.has(session)) return
  installed.add(session)
  session.setPermissionCheckHandler((_webContents, permission) => passivePermissions.has(permission))
  session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(passivePermissions.has(permission))
  })
}
