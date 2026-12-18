// Reclaim idle plugin containers while preserving their durable session storage.
export class RuntimeIdleReaper {
  #entries = new Set()
  #timer

  constructor({ idleMs, onIdle, canRetire = async () => true, readIdleMs, intervalMs = 60_000 }) {
    this.setIdleMs(idleMs)
    this.readIdleMs = readIdleMs
    this.canRetire = canRetire
    this.onIdle = onIdle
    this.#timer = setInterval(() => { this.sweep().catch(() => {}) }, intervalMs)
    this.#timer.unref?.()
  }

  setIdleMs(idleMs) {
    if (!Number.isFinite(idleMs) || idleMs < 0) throw new TypeError('idleMs must be nonnegative')
    this.idleMs = idleMs
  }

  async refreshPolicy() {
    if (this.readIdleMs) {
      try { this.setIdleMs(await this.readIdleMs()) }
      catch { /* retain the last confirmed policy */ }
    }
  }

  add(entry) {
    entry.lastUsedAt = Date.now()
    entry.inFlight = 0
    entry.retiring = false
    this.#entries.add(entry)
  }

  touch(entry) { entry.lastUsedAt = Date.now() }

  async forward(entry, request, action) {
    // An open event stream is a passive listener. Agent state protects actual work.
    if (request.method === 'GET' && /\/event-stream(?:\?|$)/.test(request.url)) {
      if (entry.retiring) throw new Error('Plugin Runtime is retiring; retry the request')
      return action()
    }
    return this.use(entry, action, request.method !== 'GET')
  }

  async use(entry, action, activity = true) {
    if (entry.retiring) throw new Error('Plugin Runtime is retiring; retry the request')
    entry.inFlight += 1
    if (activity) this.touch(entry)
    try { return await action() }
    finally {
      entry.inFlight -= 1
      if (activity) this.touch(entry)
    }
  }

  delete(entry) { this.#entries.delete(entry) }

  async #retire(entry, now, threshold) {
    const eligible = () => this.idleMs > 0 && this.#entries.has(entry) && !entry.retiring &&
      !entry.inFlight && now - entry.lastUsedAt >= threshold
    if (!eligible() || entry.probing) return false
    entry.probing = true
    try {
      if (!await this.canRetire(entry)) {
        this.touch(entry)
        return false
      }
      if (!eligible()) return false
      entry.retiring = true
      await this.onIdle(entry)
      return true
    } catch {
      entry.retiring = false
      this.touch(entry)
      return false
    } finally {
      entry.probing = false
    }
  }

  async sweep(now = Date.now()) {
    await this.refreshPolicy()
    for (const entry of [...this.#entries]) await this.#retire(entry, now, this.idleMs)
  }

  async reclaimOne(now = Date.now(), minimumIdleMs = 60_000) {
    await this.refreshPolicy()
    for (const entry of [...this.#entries].sort((a, b) => a.lastUsedAt - b.lastUsedAt)) {
      if (await this.#retire(entry, now, minimumIdleMs)) return true
    }
    return false
  }

  stop() { clearInterval(this.#timer) }
}
