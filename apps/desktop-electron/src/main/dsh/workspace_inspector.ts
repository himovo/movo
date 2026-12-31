import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { isRuntimeArtifactDirectory, isRuntimeArtifactPath, SOURCE_CHANGE_PATHSPECS } from './workspace_artifacts'

const runFile = promisify(execFile)
const MAX_DIFF_BYTES = 2_000_000
const MAX_TREE_ENTRIES = 5_000
const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', 'dist', 'build', '__pycache__'])

export interface WorkspaceFileEntry { path: string; kind: 'file' | 'directory'; depth: number }
export interface WorkspaceChange {
  path: string; status: string; additions: number | null; deletions: number | null; binary: boolean
}
export interface WorkspaceInspection {
  generated_at: number
  branch: string
  files: WorkspaceFileEntry[]
  changes: WorkspaceChange[]
  diff: string
  diff_truncated: boolean
  git_available: boolean
  head_commit: string
  upstream: string
  ahead: number | null
  behind: number | null
  remote_names: string[]
}

export type WorkspaceInspectionSummary = Omit<WorkspaceInspection, 'files' | 'diff' | 'diff_truncated'>

async function git(cwd: string, args: string[], maxBuffer = MAX_DIFF_BYTES + 64_000): Promise<string> {
  const result = await runFile('git', ['--no-pager', ...args], {
    cwd, timeout: 15_000, maxBuffer, encoding: 'utf8', windowsHide: true,
  })
  return result.stdout
}

async function trackingState(root: string) {
  const [head, upstream, remotes] = await Promise.all([
    git(root, ['rev-parse', 'HEAD']).then(value => value.trim()).catch(() => ''),
    git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']).then(value => value.trim()).catch(() => ''),
    git(root, ['remote']).then(value => value.split('\n').map(item => item.trim()).filter(Boolean)).catch(() => [] as string[]),
  ])
  let ahead: number | null = null
  let behind: number | null = null
  if (upstream) {
    const counts = await git(root, ['rev-list', '--left-right', '--count', `${upstream}...HEAD`]).catch(() => '')
    const [remoteOnly, localOnly] = counts.trim().split(/\s+/).map(Number)
    if (Number.isFinite(localOnly) && Number.isFinite(remoteOnly)) { ahead = localOnly; behind = remoteOnly }
  }
  return { head_commit: head, upstream, ahead, behind, remote_names: remotes }
}

/** Lightweight branch lookup for Workspace selection UI; avoids scanning changes. */
export async function inspectWorkspaceBranch(root: string): Promise<string> {
  const info = await stat(root)
  if (!info.isDirectory()) throw new Error('Workspace directory is unavailable')
  try { return (await git(root, ['branch', '--show-current'])).trim() }
  catch { return '' }
}

async function fileTree(root: string): Promise<WorkspaceFileEntry[]> {
  const output: WorkspaceFileEntry[] = []
  async function visit(relative: string, depth: number) {
    if (output.length >= MAX_TREE_ENTRIES || depth > 12) return
    const absolute = relative ? `${root}/${relative}` : root
    const entries = await readdir(absolute, { withFileTypes: true })
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (output.length >= MAX_TREE_ENTRIES) return
      if (entry.name === '.DS_Store' || (entry.isDirectory() && (SKIP_DIRS.has(entry.name) || isRuntimeArtifactDirectory(entry.name)))) continue
      const path = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) continue
      output.push({ path, kind: entry.isDirectory() ? 'directory' : 'file', depth })
      if (entry.isDirectory()) await visit(path, depth + 1)
    }
  }
  await visit('', 0)
  return output
}

function parseChanges(status: string, numstat: string): WorkspaceChange[] {
  const counts = new Map<string, { additions: number | null; deletions: number | null; binary: boolean }>()
  for (const line of numstat.split('\n')) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line)
    if (!match) continue
    const binary = match[1] === '-' || match[2] === '-'
    counts.set(match[3], {
      additions: binary ? null : Number(match[1]), deletions: binary ? null : Number(match[2]), binary,
    })
  }
  return status.split('\0').filter(Boolean).map(record => {
    const code = record.slice(0, 2).trim() || '??'
    const raw = record.slice(3)
    const path = raw.includes(' -> ') ? raw.split(' -> ').at(-1)! : raw
    const count = counts.get(path) || { additions: 0, deletions: 0, binary: false }
    return { path, status: code, ...count }
  }).filter(change => !isRuntimeArtifactPath(change.path))
}

export async function inspectWorkspaceSummary(root: string): Promise<WorkspaceInspectionSummary> {
  const info = await stat(root)
  if (!info.isDirectory()) throw new Error('Workspace directory is unavailable')
  try {
    const [branch, status, numstat] = await Promise.all([
      git(root, ['branch', '--show-current']),
      git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', ...SOURCE_CHANGE_PATHSPECS]),
      git(root, ['diff', '--numstat', 'HEAD', '--', ...SOURCE_CHANGE_PATHSPECS]),
    ])
    return { generated_at: Date.now(), branch: branch.trim(), changes: parseChanges(status, numstat), git_available: true, ...await trackingState(root) }
  } catch {
    return { generated_at: Date.now(), branch: '', changes: [], git_available: false, head_commit: '', upstream: '', ahead: null, behind: null, remote_names: [] }
  }
}

export async function inspectWorkspace(root: string): Promise<WorkspaceInspection> {
  const info = await stat(root)
  if (!info.isDirectory()) throw new Error('Workspace directory is unavailable')
  const files = await fileTree(root)
  try {
    const [branch, status, numstat] = await Promise.all([
      git(root, ['branch', '--show-current']),
      git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', ...SOURCE_CHANGE_PATHSPECS]),
      git(root, ['diff', '--numstat', 'HEAD', '--', ...SOURCE_CHANGE_PATHSPECS]),
    ])
    let diff = ''
    let truncated = false
    try { diff = await git(root, ['diff', '--no-ext-diff', '--unified=3', 'HEAD', '--', ...SOURCE_CHANGE_PATHSPECS]) }
    catch (error: any) {
      const stdout = String(error?.stdout || '')
      diff = stdout.slice(0, MAX_DIFF_BYTES)
      truncated = stdout.length > diff.length || error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    }
    return {
      generated_at: Date.now(), branch: branch.trim(), files,
      changes: parseChanges(status, numstat), diff, diff_truncated: truncated, git_available: true,
      ...await trackingState(root),
    }
  } catch {
    return { generated_at: Date.now(), branch: '', files, changes: [], diff: '', diff_truncated: false, git_available: false, head_commit: '', upstream: '', ahead: null, behind: null, remote_names: [] }
  }
}
