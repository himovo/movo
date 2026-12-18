import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, normalize } from 'node:path'
import type { DshWorkspace } from '../../shared/contracts'

type Binding = { workspace_id: string; title: string; removed?: boolean; created_at: string; updated_at: string }
type Context = { backend_url: string; user_id: string; auth_token: string }
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const directory = async (path: string) => stat(path).then(info => info.isDirectory(), () => false)

// Old desktop versions partitioned the registry by runtime profile. Read only
// exact authorized IDs, never infer ownership from a folder name.
async function recover(root: string, ids: Set<string>) {
  const matches = new Map<string, Set<string>>()
  for (const parent of [join(root, 'plugin-validation-homes'), root]) {
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => [])
    const folders = entries.filter(entry => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name))
    for (let i = 0; i < folders.length; i += 24) {
      await Promise.all(folders.slice(i, i + 24).map(async entry => {
        const file = join(parent, entry.name, 'host-storage', 'workspace.json')
        try {
          const records = JSON.parse(await readFile(file, 'utf8')).tables.workspaces
          for (const id of ids) {
            const path = records[id]?.path
            if (typeof path !== 'string' || !isAbsolute(path)) continue
            const paths = matches.get(id) ?? new Set<string>()
            paths.add(normalize(path))
            matches.set(id, paths)
          }
        } catch { /* An absent or unreadable legacy registry is not a binding. */ }
      }))
    }
  }
  return matches
}

export class ProjectCatalog {
  private scope = ''
  private epoch = 0
  private identity = ''
  private sequence = 0
  private published = 0
  private confirmations = new Map<string, Promise<unknown>>()
  private bindings: Binding[] = []
  private rows = new Map<string, DshWorkspace>()
  private missing = new Set<string>()
  constructor(private root: string, private settings: () => Context, private device: () => Promise<string>,
    private managed: (path: string) => Promise<boolean>, private request = fetch) {}

  clear() {
    this.epoch++
    this.identity = ''
    this.confirmations.clear()
    this.bindings = []
    this.scope = ''
    this.rows.clear()
    this.missing.clear()
  }
  list() { return [...this.rows.values()] }
  async worktree(isolation: string, id: string) {
    const key = hash(isolation)
    const paths = new Set<string>()
    for (const base of ['plugin-validation-homes', '']) {
      const file = join(this.root, 'storage', base, key, 'host-storage', 'workspace.json')
      const data = await readFile(file, 'utf8').catch(() => '')
      const path = data && JSON.parse(data).tables.workspaces[id]?.path
      if (path && await this.managed(path) && await directory(path)) paths.add(path)
    }
    if (paths.size !== 1) throw new Error('Worktree unavailable')
    return [...paths][0]
  }

  async require(id: string) {
    const scope = this.scope
    const epoch = this.epoch
    const current = () => scope === this.scope && epoch === this.epoch
    // A picker selection is durable before POST /projects completes. Only a
    // fresh authorized listing may promote a saved path into the live catalog.
    if (scope && !this.rows.has(id) && await this.savedPath(scope, id)) {
      if (!current()) throw new Error('Desktop account changed')
      if (!this.rows.has(id)) await this.confirm(id)
    }
    const row = this.rows.get(id)
    if (!row || !await directory(row.path) || !current() || this.rows.get(id)?.path !== row.path) {
      throw new Error('Project folder unavailable')
    }
    return row
  }
  private async confirm(id: string) {
    const pending = this.confirmations.get(id)
    if (pending) return pending
    const request = this.snapshot(this.identity, this.settings().auth_token)
    this.confirmations.set(id, request)
    try { await request } finally {
      if (this.confirmations.get(id) === request) this.confirmations.delete(id)
    }
  }
  private async savedPath(scope: string, id: string): Promise<string | undefined> {
    try {
      const saved = JSON.parse(await readFile(join(scope, hash(id)), 'utf8'))
      if (saved.id === id && isAbsolute(saved.path)) return saved.path
    } catch { /* An unreadable binding cannot grant access. */ }
    return undefined
  }
  private async save(scope: string, id: string, path: string) {
    await mkdir(scope, { recursive: true, mode: 0o700 })
    const file = join(scope, hash(id))
    const tmp = file + '.' + randomUUID()
    await writeFile(tmp, JSON.stringify({ id, path }), { mode: 0o600 })
    await rename(tmp, file)
  }
  async select(path: string, replace?: string) {
    const scope = this.scope
    const epoch = this.epoch
    if (!scope) throw new Error('[PROJECT_CATALOG_NOT_READY]')
    if (!await directory(path) || await this.managed(path)) throw new Error('Project folder unavailable')
    const previous = replace ? this.rows.get(replace) : undefined
    if (replace && (!previous || await directory(previous.path))) throw new Error('Project is not missing')
    const existing = this.list().find(row => row.path === path)
    if (existing && replace && existing.workspace_id !== replace) throw new Error('Folder already bound')
    const id = replace || existing?.workspace_id || randomUUID()
    const now = new Date().toISOString()
    const row: DshWorkspace = { workspace_id: id, path, title: previous?.title || basename(path),
      created_at: previous?.created_at || now, updated_at: now, session_ids: [], status: 'ok' }
    await this.save(scope, id, path)
    if (epoch !== this.epoch || scope !== this.scope) throw new Error('Desktop account changed')
    if (previous && this.rows.has(id)) {
      this.published = ++this.sequence
      this.rows.set(id, row)
    }
    this.missing.delete(id)
    return row
  }
  async snapshot(identity: string, token: string) {
    const { backend_url, user_id, auth_token } = this.settings()
    if (!token || token !== auth_token || !user_id || !identity.endsWith(':' + user_id)) throw new Error('Desktop account changed')
    const epoch = this.epoch
    const sequence = ++this.sequence
    const base = backend_url.replace(/\/$/, '')
    const scope = join(this.root, 'projects-v1', hash(JSON.stringify([base, identity, await this.device()])))
    const response = await this.request(base + '/api/projects', {
      headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(14000),
    })
    if (!response.ok) throw new Error('Project list unavailable')
    const payload = await response.json() as { code: number; data: Binding[] }
    if (payload.code !== 0 || !Array.isArray(payload.data)) throw new Error('Invalid project list')
    const current = () => epoch === this.epoch && this.settings().auth_token === token && this.settings().backend_url === backend_url
    if (!current()) throw new Error('Desktop account changed')
    const latest = () => {
      if (this.scope !== scope) throw new Error('Desktop account changed')
      return { bindings: this.bindings, workspaces: this.list() }
    }
    if (sequence < this.published) return latest()
    const active = payload.data.filter(item => !item.removed)
    const paths = new Map<string, string>()
    await Promise.all(active.map(async ({ workspace_id: id }) => {
      const path = await this.savedPath(scope, id)
      if (path) paths.set(id, path)
    }))
    const unknown = new Set(active.map(item => item.workspace_id).filter(id => !paths.has(id) && (scope !== this.scope || !this.missing.has(id))))
    if (unknown.size) {
      const legacy = await recover(join(this.root, 'storage'), unknown)
      for (const [id, candidates] of legacy) {
        if (candidates.size !== 1) continue
        const path = [...candidates][0]
        if (await this.managed(path)) continue
        await this.save(scope, id, path)
        paths.set(id, path)
      }
    }
    const rows = new Map<string, DshWorkspace>()
    await Promise.all(active.map(async item => {
      const path = paths.get(item.workspace_id)
      if (!path) return
      rows.set(item.workspace_id, { ...item, path, session_ids: [], status: await directory(path) ? 'ok' : 'missing-dir' })
    }))
    if (!current()) throw new Error('Desktop account changed')
    if (sequence < this.published) return latest()
    if (this.scope !== scope) {
      this.confirmations.clear()
      this.missing.clear()
      this.identity = identity
      this.scope = scope
    }
    this.bindings = payload.data
    this.published = sequence
    for (const id of unknown) if (!paths.has(id)) this.missing.add(id)
    this.rows = rows
    return latest()
  }
}
