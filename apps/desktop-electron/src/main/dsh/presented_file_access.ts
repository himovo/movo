import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'
import type { DshNativeEvent } from '../../shared/contracts'
import { resolveWorkspacePath } from './workspace_path'
import { presentedPath } from './presented_artifacts'

export async function resolvePresentedFile(root: string, events: DshNativeEvent[], artifactId: string, filename?: string): Promise<string> {
  const path = presentedPath(events, artifactId, filename)
  const requested = isAbsolute(path) ? relative(await realpath(root), await realpath(path)) : path
  const resolved = await resolveWorkspacePath(root, requested)
  if (!(await stat(resolved)).isFile()) throw new Error('Presented artifact is not a file')
  return resolved
}
