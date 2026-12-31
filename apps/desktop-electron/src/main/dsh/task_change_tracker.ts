import { TaskScope } from './task_scope'
import { TaskObjectCache } from './task_object_cache'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { DshTaskChangeSet, DshTaskFileChange, DshTaskFileDiff } from '../../shared/contracts'
import {
  SOURCE_CHANGE_PATHSPECS,
  isRuntimeArtifactPath,
  sourceChangePathsFromStatus,
  sourceStageBatches,
} from './workspace_artifacts'
import { disposeTaskSnapshotContext, taskSnapshotContext, type TaskSnapshotContext } from './task_snapshot_context'

const runFile = promisify(execFile)
const MAX_PATCH_BYTES = 50_000_000

interface Snapshot { tree: string; topRoot: string; workspacePrefix: string }
interface ActiveTask { scope: TaskScope; taskId: string; sessionId: string; root: string; before: Snapshot; context: TaskSnapshotContext }
interface StoredTask extends DshTaskChangeSet {
  before_tree: string
  after_tree: string
  patch_file: string
  workspace_prefix: string
  file_diffs: Record<string, string>
  isolated?: boolean
  non_git?: boolean
}

function safeError(error: any): Error {
  return new Error(String(error?.stderr || error?.stdout || error?.message || error).trim() || 'Git task change operation failed')
}

async function git(cwd: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}, maxBuffer = MAX_PATCH_BYTES): Promise<string> {
  try {
    // A private Git store for a plain folder must preserve the user's exact
    // working-tree bytes, regardless of the machine's global autocrlf setting.
    const result = await runFile('git', ['--no-pager', ...(extraEnv.GIT_DIR ? ['-c', 'core.autocrlf=false'] : []), ...args], {
      cwd, timeout: 60_000, maxBuffer, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, ...extraEnv, GIT_TERMINAL_PROMPT: '0' },
    })
    return result.stdout
  } catch (error) { throw safeError(error) }
}

function sessionKey(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex')
}

function displayPath(repoPath: string, prefix: string): string {
  if (!prefix) return repoPath
  return repoPath.startsWith(`${prefix}/`) ? repoPath.slice(prefix.length + 1) : repoPath
}

function parseTaskChanges(nameStatus: string, numstat: string, prefix: string): DshTaskFileChange[] {
  const counts = new Map<string, { additions: number | null; deletions: number | null; binary: boolean }>()
  for (const record of numstat.split('\0').filter(Boolean)) {
    const first = record.indexOf('\t'); const second = record.indexOf('\t', first + 1)
    if (first < 0 || second < 0) continue
    const added = record.slice(0, first); const removed = record.slice(first + 1, second); const path = record.slice(second + 1)
    const binary = added === '-' || removed === '-'
    counts.set(path, { additions: binary ? null : Number(added), deletions: binary ? null : Number(removed), binary })
  }
  const records = nameStatus.split('\0').filter(Boolean)
  const output: DshTaskFileChange[] = []
  for (let index = 0; index < records.length; index += 2) {
    const status = records[index]
    const repoPath = records[index + 1]
    if (!repoPath) continue
    const path = displayPath(repoPath, prefix)
    if (isRuntimeArtifactPath(path)) continue
    output.push({ path, status, ...(counts.get(repoPath) || { additions: 0, deletions: 0, binary: false }) })
  }
  return output
}

async function applyReversePatch(cwd: string, patch: string, check: boolean, nonGit: boolean): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const args = ['--no-pager', ...(nonGit ? ['-c', 'core.autocrlf=false'] : []), 'apply', '--reverse', '--binary', '--whitespace=nowarn', ...(check ? ['--check'] : []), '-']
    const child = spawn('git', args, { cwd, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['pipe', 'pipe', 'pipe'] })
    let stderr = ''; child.stderr.setEncoding('utf8'); child.stderr.on('data', value => { stderr += value })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(new Error(stderr.trim() || `git apply exited with ${code}`)))
    child.stdin.end(patch)
  })
}

/** Tracks the exact working-tree delta produced by one DSH Code turn. */
export class TaskChangeTracker {
  private readonly scopes = new Set<TaskScope>()

  recordResult(sessionId: string, data: Record<string, unknown>) {
    this.active.get(sessionId)?.scope.record(data)
  }

  private readonly objects = new TaskObjectCache()
  private readonly active = new Map<string, ActiveTask>()

  constructor(private readonly storageRoot: string) {}

  clearObjectCache() {
    this.scopes.clear()
    this.objects.clear()
    for (const task of this.active.values()) this.discard(task.sessionId, task.taskId)
  }

  async begin(sessionId: string, taskId: string, root: string, admitted?: () => Promise<boolean>): Promise<void> {
    const scope = new TaskScope(root, this.scopes)
    this.scopes.add(scope)
    const context = await this.objects.acquire(root).catch(error => { this.scopes.delete(scope); throw error })
    try {
      const before = await this.snapshot(context)
      if (admitted && !await admitted()) {
        this.scopes.delete(scope)
        await disposeTaskSnapshotContext(context)
        return
      }
      const previous = this.active.get(sessionId)
      if (previous) this.scopes.delete(previous.scope)
      if (previous) void disposeTaskSnapshotContext(previous.context)
      this.active.set(sessionId, { sessionId, taskId, root, before, context, scope })
    } catch (error) {
      this.scopes.delete(scope)
      await disposeTaskSnapshotContext(context)
      throw error
    }
  }

  discard(sessionId: string, taskId: string): void {
    const active = this.active.get(sessionId)
    if (active?.taskId === taskId) {
      this.scopes.delete(active.scope)
      this.active.delete(sessionId)
      void disposeTaskSnapshotContext(active.context)
    }
  }

  async latest(sessionId: string, root: string): Promise<DshTaskChangeSet | null> {
    const active = this.active.get(sessionId)
    if (active) return await this.finalize(active, root)
    return null
  }

  async history(sessionId: string, ids: string[]): Promise<DshTaskChangeSet[]> {
    const tasks = [...new Set(ids.filter(id => typeof id === 'string' && id.length > 0))]
    const results: DshTaskChangeSet[] = []
    for (let i = 0; i < tasks.length; i += 16) {
      const rows = await Promise.all(tasks.slice(i, i + 16).map(async id => {
        const stored = await this.loadStoredTask(sessionId, id).catch(() => null)
        if (stored?.session_id === sessionId && stored.task_id === id && Array.isArray(stored.files) && stored.files.length) {
          return this.publicResult(stored)
        }
      }))
      for (const row of rows) if (row) results.push(row)
    }
    return results
  }

  async undo(sessionId: string, taskId: string, root: string): Promise<DshTaskChangeSet> {
    const stored = await this.loadStoredTask(sessionId, taskId)
    if (stored.undone) return this.publicResult(stored)
    if (!stored.isolated || !stored.undo_available || [...this.scopes].some(scope => scope.overlaps(root))) {
      throw new Error('Review overlapping workspace changes before undoing')
    }
    const context = await taskSnapshotContext(root, stored.non_git === true)
    let current: Snapshot
    try { current = await this.snapshot(context) }
    finally { await disposeTaskSnapshotContext(context) }
    if (current.tree !== stored.after_tree) throw new Error('Workspace changed after this task; review the latest changes before undoing')
    const patch = await readFile(join(this.sessionDir(sessionId), stored.patch_file), 'utf8')
    await applyReversePatch(current.topRoot, patch, true, stored.non_git === true)
    await applyReversePatch(current.topRoot, patch, false, stored.non_git === true)
    stored.undone = true; stored.undo_available = false
    await writeFile(this.taskMetadataPath(sessionId, taskId), JSON.stringify(stored, null, 2), 'utf8')
    return this.publicResult(stored)
  }

  async fileDiff(sessionId: string, taskId: string, path: string, root: string): Promise<DshTaskFileDiff> {
    const stored = await this.loadStoredTask(sessionId, taskId)
    if (!stored.files.some(item => item.path === path)) throw new Error('File is not part of this task change set')
    const diffFile = stored.file_diffs?.[path]
    if (!diffFile) throw new Error('Task file diff is unavailable')
    const diff = await readFile(join(this.sessionDir(sessionId), diffFile), 'utf8')
    return { path, diff, binary: /GIT binary patch|Binary files .* differ/.test(diff) }
  }

  private async finalize(active: ActiveTask, root: string): Promise<DshTaskChangeSet> {
    if (active.root !== root) throw new Error('Code Session Workspace changed during the task')
    const after = await this.snapshot(active.context)
    this.scopes.delete(active.scope)
    const [nameStatus, numstat, patch] = await Promise.all([
      git(after.topRoot, ['diff', '--name-status', '-z', '--no-renames', active.before.tree, after.tree], active.context.gitEnv),
      git(after.topRoot, ['diff', '--numstat', '-z', '--no-renames', active.before.tree, after.tree], active.context.gitEnv),
      active.scope.shared ? '' : git(after.topRoot, ['diff', '--binary', '--full-index', '--no-renames', active.before.tree, after.tree], active.context.gitEnv),
    ])
    const files = parseTaskChanges(nameStatus, numstat, after.workspacePrefix)
      .filter(file => active.scope.includes(resolve(root, file.path)))
    const directory = this.sessionDir(active.sessionId)
    await mkdir(directory, { recursive: true })
    const patchFile = `${active.taskId.replace(/[^a-zA-Z0-9_-]/g, '_')}.patch`
    await writeFile(join(directory, patchFile), patch, 'utf8')
    const fileDiffs: Record<string, string> = {}
    for (const file of files) {
      const repoPath = after.workspacePrefix ? `${after.workspacePrefix}/${file.path}` : file.path
      const content = await git(after.topRoot, [
        'diff', '--binary', '--unified=3', '--no-renames', active.before.tree, after.tree, '--', `:(top,literal)${repoPath}`,
      ], active.context.gitEnv)
      const filename = `${active.taskId.replace(/[^a-zA-Z0-9_-]/g, '_')}-${createHash('sha256').update(file.path).digest('hex')}.diff`
      await writeFile(join(directory, filename), content, 'utf8')
      fileDiffs[file.path] = filename
    }
    const stored: StoredTask = {
      task_id: active.taskId, session_id: active.sessionId, created_at: Date.now(), files,
      additions: files.reduce((sum, item) => sum + (item.additions || 0), 0),
      deletions: files.reduce((sum, item) => sum + (item.deletions || 0), 0),
      undo_available: !active.scope.shared && files.length > 0, undone: false,
      before_tree: active.before.tree, after_tree: after.tree, patch_file: patchFile,
      workspace_prefix: after.workspacePrefix, file_diffs: fileDiffs,
      isolated: !active.scope.shared, non_git: Boolean(active.context.temporaryGitDir),
    }
    const metadata = JSON.stringify(stored, null, 2)
    await Promise.all([
      writeFile(this.taskMetadataPath(active.sessionId, active.taskId), metadata, 'utf8'),
      writeFile(this.metadataPath(active.sessionId), metadata, 'utf8'),
    ])
    if (this.active.get(active.sessionId) === active) this.active.delete(active.sessionId)
    await disposeTaskSnapshotContext(active.context)
    return this.publicResult(stored)
  }

  private async snapshot(context: TaskSnapshotContext): Promise<Snapshot> {
    const { root: normalizedRoot, topRoot, workspacePrefix } = context
    const temporary = await mkdtemp(join(tmpdir(), 'askai-task-tree-'))
    const indexFile = join(temporary, 'index')
    const env = { ...context.gitEnv, GIT_INDEX_FILE: indexFile }
    try {
      if (context.temporaryGitDir) {
        // A private index starts empty. Stage once, including only non-ignored sources.
        await git(topRoot, ['-c', 'core.compression=0', '-c', 'core.fsync=-all',
          'add', '--all', '--', ...SOURCE_CHANGE_PATHSPECS], env)
        return { tree: (await git(topRoot, ['write-tree'], env)).trim(), topRoot, workspacePrefix }
      }
      await git(normalizedRoot, ['read-tree', 'HEAD'], env).catch(() => git(normalizedRoot, ['read-tree', '--empty'], env))
      // A selected Workspace may be a repository subdirectory. Limit the synthetic
      // snapshot to that boundary so unrelated repository changes never enter the card.
      // Do not pass an explicitly excluded ignored directory to `git add`: Git treats
      // that combination as an error. Instead, enumerate, filter, and stage source paths.
      const scope = workspacePrefix ? `:(top,literal)${workspacePrefix}` : '.'
      const status = await git(topRoot, [
        'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', scope,
      ], env)
      const sourcePaths = sourceChangePathsFromStatus(status, workspacePrefix)
      for (const batch of sourceStageBatches(sourcePaths)) {
        await git(topRoot, ['add', '--all', '--', ...batch], env)
      }
      const tree = (await git(normalizedRoot, ['write-tree'], env)).trim()
      return { tree, topRoot, workspacePrefix }
    } finally { await rm(temporary, { recursive: true, force: true }) }
  }

  private sessionDir(sessionId: string): string { return join(this.storageRoot, sessionKey(sessionId)) }
  private metadataPath(sessionId: string): string { return join(this.sessionDir(sessionId), 'latest.json') }
  private taskMetadataPath(sessionId: string, taskId: string): string {
    return join(this.sessionDir(sessionId), `task-${createHash('sha256').update(taskId).digest('hex')}.json`)
  }
  private async loadStoredTask(sessionId: string, taskId: string): Promise<StoredTask> {
    try {
      const stored = JSON.parse(await readFile(this.taskMetadataPath(sessionId, taskId), 'utf8')) as StoredTask
      if (stored.session_id !== sessionId || stored.task_id !== taskId) throw new Error('Task change snapshot is unavailable')
      return stored
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const legacy = JSON.parse(await readFile(this.metadataPath(sessionId), 'utf8')) as StoredTask
      if (legacy.session_id !== sessionId || legacy.task_id !== taskId) throw new Error('Task change snapshot is unavailable')
      return legacy
    }
  }
  private publicResult(value: StoredTask): DshTaskChangeSet {
    const {
      before_tree: _before, after_tree: _after, patch_file: _patch,
      workspace_prefix: _prefix, file_diffs: _diffs, non_git: _nonGit, isolated, ...result
    } = value
    return { ...result, undo_available: isolated === true && result.undo_available }
  }
}
