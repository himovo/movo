import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface WorktreeResult {
  path: string
  baseCommit: string
  sourceRef: string
  detached: true
}

export type GitRunner = (args: string[]) => Promise<string>

export class WorktreeProvisioner {
  constructor(
    private readonly managedRoot: string,
    private readonly runner: GitRunner = async args => (await execFileAsync('git', args, { maxBuffer: 4 * 1024 * 1024, timeout: 30_000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout.trim(),
  ) {}

  /** Managed worktrees are runtime implementation details, not user projects. */
  async managesPath(path: string): Promise<boolean> {
    let root = resolve(this.managedRoot)
    let target = resolve(path)
    try { [root, target] = await Promise.all([realpath(root), realpath(target)]) }
    catch { /* Fall back to normalized lexical paths for missing entries. */ }
    const candidate = relative(root, target)
    return candidate !== '' && candidate !== '..' && !candidate.startsWith(`..${sep}`) && !isAbsolute(candidate)
  }

  async prepare(sourcePath: string, draftId: string, requestedSourceRef = 'HEAD'): Promise<WorktreeResult> {
    const canonical = await realpath(sourcePath)
    if (!(await stat(canonical)).isDirectory()) throw new Error('Workspace is not a directory')
    const topLevel = await this.runner(['-C', canonical, 'rev-parse', '--show-toplevel'])
    if (await realpath(topLevel) !== canonical) throw new Error('select the Git repository root before creating a Worktree')
    const sourceRef = requestedSourceRef.trim() || 'HEAD'
    if (sourceRef !== 'HEAD' && !/^refs\/(heads|remotes)\/.+/.test(sourceRef)) {
      throw new Error('Unsupported Worktree source branch')
    }
    const baseCommit = await this.runner(['-C', canonical, 'rev-parse', '--verify', `${sourceRef}^{commit}`])
    if (!/^[0-9a-f]{40,64}$/i.test(baseCommit)) throw new Error('Git returned an invalid base commit')
    const safeDraft = draftId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
    if (!safeDraft) throw new Error('draftId is required for Worktree creation')
    const suffix = createHash('sha256').update(`${canonical}:${draftId}`).digest('hex').slice(0, 10)
    const path = join(this.managedRoot, suffix, safeDraft)
    await mkdir(join(this.managedRoot, suffix), { recursive: true, mode: 0o700 })
    try {
      const existing = await stat(path)
      if (!existing.isDirectory()) throw new Error('managed Worktree path is not a directory')
      const existingRoot = await this.runner(['-C', path, 'rev-parse', '--show-toplevel'])
      if (await realpath(existingRoot) !== await realpath(path)) throw new Error('managed Worktree identity mismatch')
      const existingCommit = (await this.runner(['-C', path, 'rev-parse', '--verify', 'HEAD^{commit}'])).trim()
      if (!/^[0-9a-f]{40,64}$/i.test(existingCommit)) throw new Error('Git returned an invalid base commit')
      const existingBranch = await this.runner(['-C', path, 'branch', '--show-current'])
      if (existingBranch) throw new Error('managed Worktree unexpectedly has a branch')
      return { path: await realpath(path), baseCommit: existingCommit, sourceRef, detached: true }
    } catch (error: any) {
      if (error?.code !== 'ENOENT') throw error
    }
    await this.runner(['-C', canonical, 'worktree', 'add', '--detach', path, baseCommit])
    return { path: await realpath(path), baseCommit, sourceRef, detached: true }
  }
}
