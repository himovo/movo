import { realpath } from 'node:fs/promises'
import { isNativeWorkspace } from './native_session/session_sandbox_dir'
import { projectRights } from './windows_project_rights'

// Only the private runtime storage layout is eligible for unattended repair.
// A handoff may retain a predecessor workspace. Never use a tool-supplied path.
export async function prepareManagedWorkspace(storage: string, root: string, rights = projectRights) {
  const base = await realpath(storage)
  if (!isNativeWorkspace(base, root)) return false
  if (await realpath(root) !== root) return false
  const identity = await rights(root)
  if (identity === 'ready') return true
  if (!/^\d+-\d+-\d+$/.test(identity)) return false
  return await rights(root, identity) === 'ready'
}
