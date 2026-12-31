import type { DshNativeEvent } from '../../shared/contracts'
import { readNativeToolResult } from './native_tool_result'
import { projectRights } from './windows_project_rights'

export type OfferProjectRepair = {
  (resolveRoot: () => Promise<string>, failure?: string): Promise<void>
  fileDenied?: (resolveRoot: () => Promise<string>) => Promise<void>
}

// Observe only the live execution stream. A model message or ordinary tool
// output must never be treated as a sandbox preparation error.
export function sandboxFailure(event: DshNativeEvent): string {
  if (event.nativeType !== 'tool/result') return ''
  const error = event.data.error
  if (!error || typeof error !== 'object' || !('code' in error) ||
      error.code !== 'SANDBOX_PREPARATION_FAILED') return ''
  const result = readNativeToolResult(event.data)
  return result.error ? result.text : ''
}

interface RepairUI {
  confirm(root: string, preflight: boolean): Promise<boolean>
  notify(root: string, verified: boolean): Promise<void>
}

export function createProjectRepair(ui: RepairUI, rights = projectRights): OfferProjectRepair {
  const pending = new Map<string, Promise<void>>()
  const declined = new Set<string>()
  return async (resolveRoot, failure) => {
    const root = await resolveRoot()
    const key = root.toLowerCase()
    const preflight = failure === undefined
    if (!preflight && (!failure.toLowerCase().includes('(' + key + ')') || declined.has(key))) return
    const existing = pending.get(key)
    if (existing) return existing
    const check = async () => {
      const identity = await rights(root)
      if (!/^\d+-\d+-\d+$/.test(identity)) return
      if (!await ui.confirm(root, preflight)) {
        declined.add(key)
        return
      }
      declined.delete(key)
      if (await resolveRoot() !== root) return
      const verified = await rights(root, identity).then(value => value === 'ready', () => false)
      if (!preflight || !verified) await ui.notify(root, verified)
    }
    const task = check().finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }
}
