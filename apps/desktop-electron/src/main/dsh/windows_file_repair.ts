import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import type { DshNativeEvent } from '../../shared/contracts'
import { readNativeToolResult } from './native_tool_result'
import { projectRights } from './windows_project_rights'

// Tool output may trigger a picker, but never determines the path or grants permission.
export function shellAccessDenied(event: DshNativeEvent) {
  if (event.nativeType !== 'tool/result' || !(event.data.meta as { cwd?: unknown } | undefined)?.cwd) return false
  const { text } = readNativeToolResult(event.data)
  // Non-terminating PowerShell errors can be followed by a successful read.
  if (/FullyQualifiedErrorId\s*:\s*(UnauthorizedAccessException|GetContentWriterUnauthorizedAccessError)\b/.test(text)) return true
  return /\[exit code: [1-9]\d*\]\s*$/.test(text) && /PermissionDenied:|UnauthorizedAccessException/.test(text)
}

export async function repairSelectedFile(resolveRoot: () => Promise<string>, file: string,
  confirm: (file: string) => Promise<boolean>, rights = projectRights) {
  const root = await resolveRoot()
  const child = relative(root, file)
  if (!child || isAbsolute(child) || child.split(sep).some(part => /^\.\.?$|^\.git$|:|[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/i.test(part))) return false
  if (await realpath(root) !== root || await realpath(file) !== file) return false
  const id = await rights(file, '', true)
  if (!/^\d+-\d+-\d+$/.test(id) || !await confirm(file)) return false
  if (root !== await resolveRoot() || await realpath(root) !== root || await realpath(file) !== file) return false
  return await rights(file, id, true) === 'updated' && await rights(file, '', true) === 'inheriting'
}
