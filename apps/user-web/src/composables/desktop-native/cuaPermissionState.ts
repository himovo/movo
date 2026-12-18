import type { CuaPermissionKind, CuaStatusSnapshot } from '../../platform/nativeAutomationTypes'
import type { DshExecutionEvent } from '../../platform/types'

export function readCuaPermissionGranted(
  snapshot: CuaStatusSnapshot | null | undefined,
  kind: CuaPermissionKind,
): boolean {
  const sys = snapshot?.systemStatus
  if (!sys || typeof sys !== 'object') return false
  const raw = (sys as Record<string, unknown>)[kind]
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'string') return raw === 'granted' || raw === 'authorized'
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    const status = obj.status ?? obj.granted
    return status === true || status === 'granted' || status === 'authorized'
  }
  return false
}

export function missingMacCuaPermissions(snapshot: CuaStatusSnapshot | null | undefined): CuaPermissionKind[] {
  if (!snapshot || !snapshot.supported || snapshot.platform !== 'darwin') return []
  const missing: CuaPermissionKind[] = []
  if (!readCuaPermissionGranted(snapshot, 'accessibility')) missing.push('accessibility')
  if (!readCuaPermissionGranted(snapshot, 'screenRecording')) missing.push('screenRecording')
  return missing
}

const CUA_PERMISSION_DENIED_PATTERN = /PERMISSION_DENIED|Accessibility permission|Screen Recording/i

export function isCuaPermissionTriggerEvent(event: DshExecutionEvent): boolean {
  const payload = (event.payload ?? {}) as Record<string, unknown>
  const name = String(payload.name || '')
  if (event.item_kind === 'tool' && name === 'cua') return true
  const message = String(payload.error || payload.message || payload.output || payload.result || '')
  return CUA_PERMISSION_DENIED_PATTERN.test(message)
}
