/** Refresh short-lived gateway credentials only while a native turn is active. */
export class DesktopCredentialLease {
  private timer: NodeJS.Timeout | null = null
  private stopped = false
  private refreshing = false

  constructor(
    private readonly refresh: () => Promise<void>,
    private readonly intervalMs = 240_000,
  ) {}

  start(): void {
    if (!this.stopped && !this.timer) this.schedule()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule(): void {
    this.timer = setTimeout(() => { void this.tick() }, this.intervalMs)
    this.timer.unref?.()
  }

  private async tick(): Promise<void> {
    this.timer = null
    if (this.stopped || this.refreshing) return
    this.refreshing = true
    try {
      await this.refresh()
    } catch (error) {
      // A transient network failure should not interrupt a running Code turn.
      console.error('[desktop-code] gateway credential refresh failed', error)
    } finally {
      this.refreshing = false
      if (!this.stopped) this.schedule()
    }
  }
}
