import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'

const runFile = promisify(execFile)

export interface TaskSnapshotContext {
  root: string
  topRoot: string
  workspacePrefix: string
  gitEnv: NodeJS.ProcessEnv
  temporaryGitDir?: string
  release?: () => Promise<void>
}

/** A private Git object store lets ordinary folders use the same safe tree diff as repositories. */
export async function taskSnapshotContext(root: string, forcePlainFolder = false): Promise<TaskSnapshotContext> {
  const normalizedRoot = await realpath(root)
  if (!forcePlainFolder) {
    try {
      const result = await runFile('git', ['rev-parse', '--show-toplevel'], { cwd: normalizedRoot, encoding: 'utf8' })
      const topRoot = await realpath(result.stdout.trim())
      return { root: normalizedRoot, topRoot, workspacePrefix: relative(topRoot, normalizedRoot).replaceAll('\\', '/'), gitEnv: {} }
    } catch { /* A non-Git project still needs a change summary. */ }
  }
  const temporaryGitDir = await mkdtemp(join(tmpdir(), 'movo-task-git-'))
  try {
    await runFile('git', ['init', '--bare', '-q', temporaryGitDir], { cwd: normalizedRoot })
  } catch (error) {
    await rm(temporaryGitDir, { recursive: true, force: true })
    throw error
  }
  return {
    root: normalizedRoot, topRoot: normalizedRoot, workspacePrefix: '', temporaryGitDir,
    gitEnv: { GIT_DIR: temporaryGitDir, GIT_WORK_TREE: normalizedRoot },
  }
}

export async function disposeTaskSnapshotContext(context: TaskSnapshotContext): Promise<void> {
  if (context.release) return context.release()
  if (context.temporaryGitDir) await rm(context.temporaryGitDir, { recursive: true, force: true })
}
