import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { SOURCE_CHANGE_PATHSPECS } from './workspace_artifacts'

const execFileAsync = promisify(execFile)

export type DshGitBranchKind = 'local' | 'remote'

export interface GitBranchRef {
  name: string
  fullRef: string
  kind: DshGitBranchKind
  commit: string
  current: boolean
}

export interface GitBranchSnapshot {
  currentBranch: string
  headCommit: string
  detached: boolean
  dirty: boolean
  branches: GitBranchRef[]
}

export type BranchGitRunner = (root: string, args: string[]) => Promise<string>

const defaultRunner: BranchGitRunner = async (root, args) => {
  const result = await execFileAsync('git', ['--no-pager', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
    timeout: 30_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    windowsHide: true,
  })
  return result.stdout
}

function validateFullRef(value: string): string {
  const ref = value.trim()
  if (ref === 'HEAD' || /^refs\/(heads|remotes)\/.+/.test(ref)) return ref
  throw new Error('Unsupported Git branch reference')
}

function remoteLocalName(fullRef: string): string {
  const relative = fullRef.replace(/^refs\/remotes\//, '')
  const slash = relative.indexOf('/')
  if (slash < 1 || slash === relative.length - 1) throw new Error('Remote branch reference is invalid')
  return relative.slice(slash + 1)
}

/** Owns branch discovery and explicit user-driven branch mutations. */
export class GitBranchService {
  constructor(private readonly runner: BranchGitRunner = defaultRunner) {}

  async inspect(root: string): Promise<GitBranchSnapshot> {
    const headCommit = await this.resolveCommit(root, 'HEAD')
    const currentBranch = (await this.runner(root, ['branch', '--show-current'])).trim()
    const dirty = Boolean((await this.runner(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...SOURCE_CHANGE_PATHSPECS])).length)
    const raw = await this.runner(root, [
      'for-each-ref',
      '--format=%(refname)%09%(refname:short)%09%(objectname)%09%(HEAD)',
      'refs/heads', 'refs/remotes',
    ])
    const branches = raw.split('\n').map(line => line.trimEnd()).filter(Boolean).flatMap<GitBranchRef>(line => {
      const [fullRef = '', name = '', commit = '', marker = ''] = line.split('\t')
      if (!fullRef || !name || !commit || fullRef.endsWith('/HEAD')) return []
      return [{
        name,
        fullRef,
        kind: fullRef.startsWith('refs/heads/') ? 'local' : 'remote',
        commit,
        current: marker.trim() === '*',
      }]
    })
    return { currentBranch, headCommit, detached: !currentBranch, dirty, branches }
  }

  async resolveCommit(root: string, sourceRef = 'HEAD'): Promise<string> {
    const ref = validateFullRef(sourceRef || 'HEAD')
    const commit = (await this.runner(root, ['rev-parse', '--verify', `${ref}^{commit}`])).trim()
    if (!/^[0-9a-f]{40,64}$/i.test(commit)) throw new Error('Git returned an invalid commit')
    return commit
  }

  async switchTo(root: string, fullRef: string): Promise<GitBranchSnapshot> {
    const ref = validateFullRef(fullRef)
    if (ref === 'HEAD') return await this.inspect(root)
    await this.assertClean(root, 'switch branches')
    if (ref.startsWith('refs/heads/')) {
      await this.runner(root, ['switch', ref.slice('refs/heads/'.length)])
    } else {
      const localName = remoteLocalName(ref)
      const snapshot = await this.inspect(root)
      const local = snapshot.branches.find(item => item.fullRef === `refs/heads/${localName}`)
      if (local) await this.runner(root, ['switch', localName])
      else await this.runner(root, ['switch', '--track', '-c', localName, ref])
    }
    return await this.inspect(root)
  }

  async create(root: string, rawName: string, sourceRef = 'HEAD'): Promise<GitBranchSnapshot> {
    const name = rawName.trim()
    if (!name) throw new Error('Branch name is required')
    await this.runner(root, ['check-ref-format', '--branch', name])
    await this.assertClean(root, 'create a branch')
    const startPoint = validateFullRef(sourceRef || 'HEAD')
    await this.runner(root, ['switch', '-c', name, startPoint])
    return await this.inspect(root)
  }

  async createAtHead(root: string, rawName: string): Promise<GitBranchSnapshot> {
    const name = rawName.trim()
    if (!name) throw new Error('Branch name is required')
    await this.runner(root, ['check-ref-format', '--branch', name])
    await this.runner(root, ['switch', '-c', name])
    return await this.inspect(root)
  }

  private async assertClean(root: string, action: string): Promise<void> {
    const status = await this.runner(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...SOURCE_CHANGE_PATHSPECS])
    if (status.length) throw new Error(`Commit or stash local changes before you ${action}`)
  }
}
