import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'

/** Resolve a user-facing relative path without allowing Workspace escape. */
export async function resolveWorkspacePath(root: string, requested = ''): Promise<string> {
  if (isAbsolute(requested)) throw new Error('Workspace path must be relative')
  const canonicalRoot = await realpath(root)
  const lexicalTarget = resolve(canonicalRoot, requested || '.')
  const lexicalRelation = relative(canonicalRoot, lexicalTarget)
  if (lexicalRelation === '..' || lexicalRelation.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(lexicalRelation)) {
    throw new Error('Workspace path escapes the active project')
  }
  const target = await realpath(lexicalTarget)
  const relation = relative(canonicalRoot, target)
  if (relation === '..' || relation.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(relation)) {
    throw new Error('Workspace path escapes the active project')
  }
  return target
}
