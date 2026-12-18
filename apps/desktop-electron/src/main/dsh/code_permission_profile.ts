export type CodePermissionMode = 'ask' | 'auto' | 'full' | 'custom'
export interface CodePermissionPolicy {
  permissionPreset: 'read-only' | 'workspace-write' | 'danger-full-access'
  approvalReviewer: 'user' | 'auto_review'
  approvalPolicy: 'ask' | 'never'
}

export const DEFAULT_CUSTOM_CONFIG = `# MOVO Code permissions. Changes apply to the next turn.\n# Supported sandbox_mode: read-only, workspace-write, danger-full-access.\n# Network access is not sandboxed by this DSH runtime.\nsandbox_mode = "workspace-write"\napproval_policy = "ask"\napproval_reviewer = "user"\n`

export function parseCustomCodeConfig(source: string): CodePermissionPolicy {
  const entries = new Map<string, string>()
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([a-z_]+)\s*=\s*"([a-z_-]+)"$/.exec(line)
    if (!match || !['sandbox_mode', 'approval_policy', 'approval_reviewer'].includes(match[1])) {
      throw new Error(`Unsupported Code permission setting: ${line.slice(0, 80)}`)
    }
    if (entries.has(match[1])) throw new Error(`Duplicate Code permission setting: ${match[1]}`)
    entries.set(match[1], match[2])
  }
  const permissionPreset = entries.get('sandbox_mode')
  const approvalPolicy = entries.get('approval_policy')
  const approvalReviewer = entries.get('approval_reviewer')
  if (!['read-only', 'workspace-write', 'danger-full-access'].includes(permissionPreset || '') ||
      !['ask', 'never'].includes(approvalPolicy || '') ||
      !['user', 'auto_review'].includes(approvalReviewer || '')) {
    throw new Error('Code permission config requires valid sandbox_mode, approval_policy, and approval_reviewer')
  }
  if (permissionPreset === 'danger-full-access' && approvalReviewer === 'auto_review') {
    throw new Error('Automatic review requires a sandbox boundary')
  }
  if (approvalPolicy === 'never' && approvalReviewer === 'auto_review') {
    throw new Error('Automatic review requires approval_policy ask')
  }
  return { permissionPreset: permissionPreset as CodePermissionPolicy['permissionPreset'],
    approvalPolicy: approvalPolicy as CodePermissionPolicy['approvalPolicy'],
    approvalReviewer: approvalReviewer as CodePermissionPolicy['approvalReviewer'] }
}

export function codePermissionProfile(mode: CodePermissionMode, custom?: string): CodePermissionPolicy {
  if (mode === 'ask') return { permissionPreset: 'workspace-write', approvalPolicy: 'ask', approvalReviewer: 'user' }
  if (mode === 'auto') return { permissionPreset: 'workspace-write', approvalPolicy: 'ask', approvalReviewer: 'auto_review' }
  if (mode === 'full') return { permissionPreset: 'danger-full-access', approvalPolicy: 'never', approvalReviewer: 'user' }
  if (mode === 'custom') return parseCustomCodeConfig(custom || '')
  throw new Error('Unsupported Code permission mode')
}
