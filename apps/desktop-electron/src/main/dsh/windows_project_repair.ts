import type { DshNativeEvent } from '../../shared/contracts'
import { readNativeToolResult } from './native_tool_result'
import { projectRights } from './windows_project_rights'

export type OfferProjectRepair = (resolveRoot: () => Promise<string>, failure: string) => Promise<void>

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
  confirm(root: string): Promise<boolean>
  notify(root: string, verified: boolean): Promise<void>
}

export function createProjectRepair(ui: RepairUI, rights = projectRights): OfferProjectRepair {
  const pending = new Set<string>()
  return async (resolveRoot, failure) => {
    const root = await resolveRoot()
    const key = root.toLowerCase()
    if (pending.has(key) || !failure.toLowerCase().includes('(' + key + ')')) return
    pending.add(key)
    try {
      const identity = await rights(root)
      if (!/^\d+-\d+-\d+$/.test(identity) || !(await ui.confirm(root))) return
      if (await resolveRoot() !== root) return
      const verified = await rights(root, identity).then(value => value === 'ready', () => false)
      await ui.notify(root, verified)
    } finally {
      pending.delete(key)
    }
  }
}
