/** Serialize canvas ownership after asynchronous page preparation and cancellation. */
export type CanvasRenderTask = { promise: Promise<unknown>; cancel: () => void }

export function createLatestCanvasRenderer<Key>() {
  const revisions = new Map<Key, symbol>()
  const tasks = new Map<Key, CanvasRenderTask>()

  async function render(key: Key, prepare: () => Promise<(() => CanvasRenderTask | undefined) | undefined>) {
    const revision = Symbol()
    revisions.set(key, revision)
    let start: (() => CanvasRenderTask | undefined) | undefined
    try {
      start = await prepare()
    } catch (error) {
      if (revisions.get(key) === revision) throw error
      return
    }
    if (!start || revisions.get(key) !== revision) return
    const previous = tasks.get(key)
    if (previous) {
      previous.cancel()
      await previous.promise.catch(() => undefined)
    }
    if (revisions.get(key) !== revision) return
    const task = start()
    if (!task) return
    tasks.set(key, task)
    try {
      await task.promise
    } catch (error) {
      if ((error as { name?: string })?.name !== 'RenderingCancelledException') throw error
    } finally {
      if (tasks.get(key) === task) tasks.delete(key)
    }
  }

  async function cancelAll() {
    revisions.clear()
    const active = [...tasks.values()]
    tasks.clear()
    for (const task of active) task.cancel()
    await Promise.allSettled(active.map(task => task.promise))
  }

  return { render, cancelAll }
}
