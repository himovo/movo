import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { realpath, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'
import type { DshGitCommitResult, DshGitPushResult } from '../../shared/contracts'
import { sourceChangePathsFromStatus, sourceStageBatches } from './workspace_artifacts'

const runFile = promisify(execFile)
const COMMIT_TIMEOUT_MS = 120_000
const PUSH_TIMEOUT_MS = 180_000
const MAX_MESSAGE_LENGTH = 2_000

function commandError(error: any): Error {
  const detail = String(error?.stderr || error?.stdout || error?.message || error)
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1***:***@')
    .trim()
  return new Error(detail || 'Git commit failed')
}

async function git(root: string, args: string[], timeout = 15_000): Promise<string> {
  try {
    const result = await runFile('git', ['--no-pager', ...args], {
      cwd: root,
      timeout,
      maxBuffer: 2_000_000,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
    return result.stdout
  } catch (error) {
    throw commandError(error)
  }
}

function validateMessage(value: string): string {
  const message = value.trim()
  if (!message) throw new Error('Commit message is required')
  if (message.length > MAX_MESSAGE_LENGTH) throw new Error(`Commit message must not exceed ${MAX_MESSAGE_LENGTH} characters`)
  if (message.includes('\0')) throw new Error('Commit message contains an invalid character')
  return message
}

/** Commits selected changes in one session-bound Git workspace. */
export class GitCommitService {
  private readonly activeRoots = new Set<string>()

  async commitAll(root: string, rawMessage: string, push = false, rawBranchName?: string, paths?: string[]): Promise<DshGitCommitResult> {
    const message = validateMessage(rawMessage)
    if (this.activeRoots.has(root)) throw new Error('A Git commit is already in progress for this workspace')
    this.activeRoots.add(root)
    try {
      await git(root, ['rev-parse', '--is-inside-work-tree'])
      const normalizedRoot = await realpath(root)
      const topRoot = await realpath((await git(normalizedRoot, ['rev-parse', '--show-toplevel'])).trim())
      const workspacePrefix = relative(topRoot, normalizedRoot).replaceAll('\\', '/')
      const scope = workspacePrefix ? `:(top,literal)${workspacePrefix}` : '.'
      const status = await git(topRoot, [
        'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', scope,
      ])
      const available = sourceChangePathsFromStatus(status, workspacePrefix)
      const allowed = new Set(available)
      if (paths !== undefined && (!Array.isArray(paths) || !paths.length || paths.some(path => typeof path !== 'string'))) {
        throw new Error('Select changes to commit')
      }
      const sourcePaths = paths === undefined ? available : [...new Set(paths.map(path => workspacePrefix ? workspacePrefix + '/' + path : path))]
      if (sourcePaths.some(path => !allowed.has(path))) throw new Error('Selected changes are no longer available')
      const changedFiles = sourcePaths.length
      if (!changedFiles) throw new Error('There are no changes to commit')

      const currentBranch = (await git(root, ['branch', '--show-current'])).trim()
      if (!currentBranch) {
        const branchName = String(rawBranchName || '').trim()
        if (!branchName) throw new Error('Create a branch before committing this Worktree')
        await git(root, ['check-ref-format', '--branch', branchName])
        await git(root, ['switch', '-c', branchName])
      }

      for (const batch of sourceStageBatches(sourcePaths)) {
        await git(topRoot, ['add', '--all', '--', ...batch])
      }
      // Restrict the commit itself too. Other files may already be staged.
      const temp = await mkdtemp(join(tmpdir(), 'movo-commit-'))
      try {
        const file = join(temp, 'paths')
        await writeFile(file, sourcePaths.map(path => ':(top,literal)' + path + '\0').join(''))
        await git(topRoot, ['commit', '--only', '--message', message, '--pathspec-from-file=' + file, '--pathspec-file-nul'], COMMIT_TIMEOUT_MS)
      } finally {
        await rm(temp, { recursive: true, force: true })
      }

      const commitHash = (await git(root, ['rev-parse', 'HEAD'])).trim()
      const branch = (await git(root, ['branch', '--show-current'])).trim()
      const result: DshGitCommitResult = {
        commit_hash: commitHash,
        short_hash: commitHash.slice(0, 8),
        branch,
        message,
        changed_files: changedFiles,
      }
      if (push) {
        try { result.push = await this.pushUnlocked(root, commitHash) }
        catch (error) { result.push_error = commandError(error).message }
      }
      return result
    } finally {
      this.activeRoots.delete(root)
    }
  }

  async push(root: string, expectedCommitHash?: string): Promise<DshGitPushResult> {
    if (this.activeRoots.has(root)) throw new Error('A Git operation is already in progress for this workspace')
    this.activeRoots.add(root)
    try { return await this.pushUnlocked(root, expectedCommitHash) }
    finally { this.activeRoots.delete(root) }
  }

  private async pushUnlocked(root: string, expectedCommitHash?: string): Promise<DshGitPushResult> {
    await git(root, ['rev-parse', '--is-inside-work-tree'])
    const branch = (await git(root, ['branch', '--show-current'])).trim()
    if (!branch) throw new Error('Cannot push from a detached HEAD')
    const commitHash = (await git(root, ['rev-parse', 'HEAD'])).trim()
    if (expectedCommitHash && commitHash !== expectedCommitHash) {
      throw new Error('Workspace HEAD changed after the commit; refresh before pushing')
    }

    const upstream = await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])
      .then(value => value.trim()).catch(() => '')
    let remote = upstream
      ? await git(root, ['config', '--get', `branch.${branch}.remote`]).then(value => value.trim()).catch(() => '')
      : ''
    if (!remote && upstream) remote = upstream.split('/')[0] || ''
    if (upstream) {
      await git(root, ['push'], PUSH_TIMEOUT_MS)
    } else {
      const remotes = (await git(root, ['remote'])).split('\n').map(item => item.trim()).filter(Boolean)
      remote = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : ''
      if (!remote) throw new Error(remotes.length ? 'Multiple Git remotes are configured; set an upstream branch before pushing' : 'No Git remote is configured')
      await git(root, ['push', '--set-upstream', remote, branch], PUSH_TIMEOUT_MS)
    }
    const resolvedUpstream = (await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])).trim()
    return { commit_hash: commitHash, branch, remote, upstream: resolvedUpstream }
  }
}
