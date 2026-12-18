import { disposeTaskSnapshotContext, taskSnapshotContext, type TaskSnapshotContext } from './task_snapshot_context'

type Entry = {
  context: TaskSnapshotContext
  users: number
  timer?: NodeJS.Timeout
}

// Only content-addressed Git objects are reusable. Each snapshot gets a fresh index,
// so edits, ignore rules and deletions made while the project was idle are respected.
export class TaskObjectCache {
  private current?: Entry
  private epoch = 0

  clear() {
    this.epoch++
    const old = this.current
    this.current = undefined
    if (!old) return
    clearTimeout(old.timer)
    if (!old.users) void disposeTaskSnapshotContext(old.context).catch(() => {})
  }

  async acquire(root: string): Promise<TaskSnapshotContext> {
    const epoch = this.epoch
    const context = await taskSnapshotContext(root)
    if (!context.temporaryGitDir || epoch !== this.epoch) return context
    if (this.current?.context.root !== context.root) {
      this.clear()
      this.current = { context, users: 0 }
    }
    const entry = this.current
    entry.users++
    clearTimeout(entry.timer)
    if (entry.context !== context) await disposeTaskSnapshotContext(context).catch(() => {})
    let released = false
    return { ...entry.context, release: async () => {
      if (released) return
      released = true
      if (--entry.users) return
      if (this.current !== entry) return disposeTaskSnapshotContext(entry.context)
      entry.timer = setTimeout(() => this.clear(), 120_000)
      entry.timer.unref()
    } }
  }
}
