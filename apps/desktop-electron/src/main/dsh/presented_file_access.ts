import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'
import type { DshNativeEvent } from '../../shared/contracts'
import { resolveWorkspacePath } from './workspace_path'
import { presentedPath } from './presented_artifacts'

export async function resolvePresentedFile(root: string, events: DshNativeEvent[], artifactId: string): Promise<string> {
  if (!/^\d+:\d+$/.test(artifactId)) throw new Error('Invalid presented artifact reference')
  const event = events.find(item => item.cursor === Number(artifactId.split(':')[0]))
  const path = event && presentedPath(event, artifactId)
  if (!path) throw new Error('Presented artifact is unavailable in this session')
  const requested = isAbsolute(path) ? relative(await realpath(root), await realpath(path)) : path
  const resolved = await resolveWorkspacePath(root, requested)
  if (!(await stat(resolved)).isFile()) throw new Error('Presented artifact is not a file')
  return resolved
}
