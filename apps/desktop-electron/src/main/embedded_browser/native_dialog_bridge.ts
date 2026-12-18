import type { EventEmitter } from 'node:events'

type DialogReply = (accepted: boolean, text: string) => void
type DialogInfo = { dialogType: string }

// Electron 43 exposes native alert/confirm callbacks through these internal
// events. Keep the version-specific integration isolated from CDP transport.
export class NativeDialogBridge {
  private pending: { info: DialogInfo; reply: DialogReply } | null = null
  private readonly originals: Array<(...args: any[]) => void>
  private readonly capture = (info: DialogInfo, reply: DialogReply) => {
    let settled = false
    const once: DialogReply = (accepted, text) => {
      if (settled) return
      settled = true
      if (this.pending?.reply === once) this.pending = null
      reply(accepted, text)
    }
    if (this.isAutomated() && (info.dialogType === 'alert' || info.dialogType === 'confirm')) {
      this.pending = { info, reply: once }
    }
    for (const original of this.originals) original.call(this.contents, info, once)
  }
  private readonly cancel = () => { this.pending = null }

  constructor(private readonly contents: EventEmitter, private readonly isAutomated = () => true) {
    this.originals = contents.listeners('-run-dialog') as Array<(...args: any[]) => void>
    for (const original of this.originals) contents.removeListener('-run-dialog', original)
    contents.on('-run-dialog', this.capture)
    contents.on('-cancel-dialogs', this.cancel)
  }

  closed(): void { this.pending = null }

  respond(accepted: boolean): boolean {
    const pending = this.pending
    if (!pending) return false
    this.pending = null
    // Abort the native message box before replying so its asynchronous result
    // cannot race or issue a second callback after the CDP response.
    this.contents.emit('-cancel-dialogs', { resetState: false })
    pending.reply(accepted, '')
    return true
  }

  dispose(): void {
    this.pending = null
    this.contents.removeListener('-run-dialog', this.capture)
    for (const original of this.originals) this.contents.on('-run-dialog', original)
    this.contents.removeListener('-cancel-dialogs', this.cancel)
  }
}
