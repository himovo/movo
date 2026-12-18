import type { WebContents } from 'electron'
import { ManagedDialog, type ManagedDialogRequest } from './managed_dialog'
import { showManagedDialog } from './managed_dialog_window'
import { NativeDialogBridge } from './native_dialog_bridge'
import type { TabDebuggerPort } from './types'

export type DialogEventListener = (method: string, params: Record<string, unknown>) => void

export class TabDialogController {
  private readonly nativeDialogs: NativeDialogBridge
  private readonly listeners = new Set<DialogEventListener>()
  private readonly managedDialog = new ManagedDialog((method, params) => {
    for (const listener of this.listeners) listener(method, params)
  })
  private closeDialogWindow: (() => void) | null = null

  constructor(private readonly contents: WebContents, port: TabDebuggerPort) {
    this.nativeDialogs = new NativeDialogBridge(contents, () => port.isAttached())
    port.onMessage((method) => {
      if (method === 'Page.javascriptDialogClosed') this.nativeDialogs.closed()
    })
    this.installIpcHandlers()
  }

  respond(accepted: boolean, promptText = ''): boolean {
    if (this.managedDialog.respond(accepted, promptText)) return true
    return this.nativeDialogs.respond(accepted)
  }

  cancelPending(): void {
    this.managedDialog.cancel()
    this.closeDialogWindow?.()
    this.closeDialogWindow = null
    this.nativeDialogs.closed()
  }

  onDialogEvent(listener: DialogEventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  dispose(): void {
    this.cancelPending()
    this.listeners.clear()
    this.nativeDialogs.dispose()
  }

  private installIpcHandlers(): void {
    this.contents.on('ipc-message-sync', (event, channel, value) => {
      if (channel === 'movo:browser-print') {
        event.returnValue = { suppressed: true }
        return
      }
      if (channel !== 'movo:browser-dialog') return
      if (
        !event.senderFrame
        || !value
        || !['prompt', 'beforeunload'].includes(value.type)
        || typeof value.message !== 'string'
        || typeof value.defaultValue !== 'string'
        || this.managedDialog.active
      ) {
        event.returnValue = { accepted: false, text: '' }
        return
      }
      const request = value as ManagedDialogRequest
      const frameUrl = safeFrameUrl(event.senderFrame)
      this.managedDialog.open(request, frameUrl, (accepted, text) => {
        event.returnValue = { accepted, text }
        this.closeDialogWindow?.()
        this.closeDialogWindow = null
      })
      this.closeDialogWindow = showManagedDialog(request, (accepted, text) =>
        this.managedDialog.respond(accepted, text),
      )
    })
  }
}

function safeFrameUrl(frame: { url?: string } | null | undefined): string {
  try {
    return frame?.url || 'about:blank'
  } catch {
    return 'about:blank'
  }
}
