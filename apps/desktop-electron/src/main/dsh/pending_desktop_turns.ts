// Cancellation must target preparation until the native send is issued.
// After dispatch, let DSH handle cancellation as usual.
export class PendingDesktopTurns {
  private readonly pending = new Map<string, { controller: AbortController; done: Promise<void> }>()

  async run<T>(id: string, prepare: (signal: AbortSignal, dispatch: () => void) => Promise<T>): Promise<T> {
    if (this.pending.has(id)) throw new Error('Desktop turn preparation already in progress')
    const controller = new AbortController()
    let finish!: () => void
    const done = new Promise<void>(resolve => { finish = resolve })
    this.pending.set(id, { controller, done })
    const remove = () => {
      if (this.pending.get(id)?.controller === controller) this.pending.delete(id)
    }
    try {
      return await prepare(controller.signal, remove)
    } finally {
      remove()
      finish()
    }
  }

  preparing(id: string): boolean { return this.pending.has(id) }

  async cancel(id: string) {
    const entry = this.pending.get(id)
    if (!entry) return false
    entry.controller.abort()
    await entry.done
    return true
  }

  clear() {
    for (const { controller } of this.pending.values()) controller.abort()
    this.pending.clear()
  }
}
