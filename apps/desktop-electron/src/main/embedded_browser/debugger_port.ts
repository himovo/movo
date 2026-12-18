import type { WebContents } from 'electron'
import type { DebuggerMessageHandler, TabDebuggerPort } from './types'

export function createElectronDebuggerPort(contents: WebContents): TabDebuggerPort {
  return {
    isAttached: () => !contents.isDestroyed() && contents.debugger.isAttached(),
    attach: (version = '1.3') => contents.debugger.attach(version),
    detach: () => contents.debugger.detach(),
    sendCommand: (method, params, sessionId) =>
      contents.debugger.sendCommand(method, params, sessionId),
    onMessage: (listener: DebuggerMessageHandler) => {
      const wrapped = (
        _event: unknown,
        method: string,
        params: Record<string, unknown>,
        sessionId: string,
      ) => listener(method, params ?? {}, sessionId || '')
      contents.debugger.on('message', wrapped)
      return () => {
        if (!contents.isDestroyed()) contents.debugger.off('message', wrapped)
      }
    },
    onDetach: (listener: () => void) => {
      const wrapped = () => listener()
      contents.debugger.on('detach', wrapped)
      return () => {
        if (!contents.isDestroyed()) contents.debugger.off('detach', wrapped)
      }
    },
  }
}
