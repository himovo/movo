import { isAbsolute, relative, resolve, sep } from 'node:path'

function contains(root: string, path: string) {
  const child = relative(root, path)
  return child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child)
}

// Snapshots alone cannot attribute edits when two turns share a working tree.
export class TaskScope {
  shared = false
  private readonly paths = new Set<string>()
  private readonly peers = new Set<Set<string>>()

  constructor(private root: string, others: Set<TaskScope>) {
    for (const other of others) {
      if (!other.overlaps(root)) continue
      this.shared = other.shared = true
      this.peers.add(other.paths)
      other.peers.add(this.paths)
    }
  }

  overlaps(root: string) {
    return contains(root, this.root) || contains(this.root, root)
  }

  record(data: Record<string, unknown>) {
    const result = data as { message?: { isError?: boolean }; meta?: { path?: string; operation?: string; diffs?: { path?: string }[] } }
    const meta = result.meta
    if (result.message?.isError || !meta) return
    const add = (path?: string) => {
      if (typeof path === 'string' && path) this.paths.add(this.key(resolve(this.root, path)))
    }
    if (Array.isArray(meta.diffs)) for (const diff of meta.diffs) add(diff?.path)
    if (meta.operation && ['create', 'update', 'edit', 'write', 'delete', 'overwrite'].includes(meta.operation)) add(meta.path)
  }

  private key(path: string) {
    return process.platform === 'win32' ? path.toLowerCase() : path
  }

  includes(path: string) {
    const key = this.key(path)
    return !this.shared || (this.paths.has(key) && ![...this.peers].some(paths => paths.has(key)))
  }
}
