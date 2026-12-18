export interface ManagedDialogRequest {
  type: 'prompt' | 'beforeunload'
  message: string
  defaultValue: string
}

export class ManagedDialog {
  private pending: { request: ManagedDialogRequest; reply: (accepted: boolean, text: string) => void } | null = null
  private deadline: ReturnType<typeof setTimeout> | undefined
  constructor(private readonly emit: (method: string, params: Record<string, unknown>) => void, private readonly timeoutMs = 300_000) {}

  open(request: ManagedDialogRequest, url: string, reply: (accepted: boolean, text: string) => void): void {
    if (this.pending) { reply(false, ''); return }
    this.pending = { request, reply }
    this.deadline = setTimeout(() => this.cancel(), this.timeoutMs)
    this.deadline.unref?.()
    this.emit('Page.javascriptDialogOpening', {
      type: request.type, message: request.message, defaultPrompt: request.defaultValue,
      url, hasBrowserHandler: true,
    })
  }

  respond(accepted: boolean, text = ''): boolean {
    const pending = this.pending
    if (!pending) return false
    this.pending = null
    clearTimeout(this.deadline)
    this.deadline = undefined
    this.emit('Page.javascriptDialogClosed', { result: accepted, userInput: accepted ? text : '' })
    pending.reply(accepted, accepted ? text : '')
    return true
  }

  cancel(): void { this.respond(false) }
  get active(): boolean { return this.pending !== null }
}
