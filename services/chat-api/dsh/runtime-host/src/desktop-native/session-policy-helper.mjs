import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ASKAI_DESKTOP_NATIVE_PRESET_ID } from './desktop-native-preset.mjs'

export function usesDesktopPermissionGovernance(presetId) {
  return presetId === 'code' || presetId === ASKAI_DESKTOP_NATIVE_PRESET_ID
}

export async function ensureDesktopSessionSandboxDir(storageRoot, sessionId) {
  const safeSuffix = String(sessionId || 'session').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)
  const digest = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 12)
  const dir = resolve(storageRoot, 'desktop-session-workspaces', `${safeSuffix}-${digest}`)
  await mkdir(resolve(dir, 'downloads'), { recursive: true })
  return dir
}
