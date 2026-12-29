import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { copyFile } from 'node:fs/promises'
import { readPresentedFileText } from '../presented_file_text'
import { basename } from 'node:path'
import type { CodePermissionMode } from '../../../shared/contracts'
import type { CuaPermissionKind } from '../../../shared/native_session_contracts'
import type { CuaPermissionService } from './cua_permission_service'
import type { DesktopNativeRuntime } from './desktop_native_runtime'

const CHANNELS = [
  'desktop:dsh-native-session-create',
  'desktop:dsh-native-session-attach',
  'desktop:dsh-native-session-send',
  'desktop:dsh-native-session-recover',
  'desktop:dsh-native-session-cancel',
  'desktop:dsh-native-session-events-subscribe',
  'desktop:dsh-native-session-events-unsubscribe',
  'desktop:dsh-native-session-approvals',
  'desktop:dsh-native-session-approval-decide',
  'desktop:dsh-native-session-questions',
  'desktop:dsh-native-session-question-answer',
  'desktop:dsh-native-presented-file-open',
  'desktop:dsh-native-presented-file-save',
  'desktop:dsh-native-presented-file-text',
  'desktop:cua-status',
  'desktop:cua-request-permission',
  'desktop:cua-open-settings',
  'desktop:cua-revoke-app',
  'desktop:cua-retry-app',
  'desktop:cua-relaunch-app',
] as const

export function registerNativeSessionIpc(
  window: BrowserWindow,
  runtime: DesktopNativeRuntime,
  cuaPermissions: CuaPermissionService,
): () => void {
  const subscriptions = new Map<string, () => void>()

  const assertSender = (event: IpcMainInvokeEvent): void => {
    if (event.sender !== window.webContents) {
      throw new Error('Unauthorized desktop native IPC caller')
    }
  }

  ipcMain.handle(
    'desktop:dsh-native-session-create',
    async (
      event,
      payload: { draft_id?: string; title?: string; model_id?: string; permission_mode?: CodePermissionMode },
    ) => {
      assertSender(event)
      return await runtime.createSession(
        payload?.draft_id,
        payload?.title,
        payload?.model_id,
        payload?.permission_mode ?? 'ask',
      )
    },
  )

  ipcMain.handle(
    'desktop:dsh-native-session-attach',
    async (event, payload: { conversation_id: string; model?: string; prepare?: boolean }) => {
      assertSender(event)
      return await runtime.attachConversation(payload.conversation_id, payload.model, payload.prepare)
    },
  )

  ipcMain.handle(
    'desktop:dsh-native-session-send',
    async (
      event,
      payload: { session_id: string; text: string; permission_mode?: CodePermissionMode; selected_skill_id?: string; reasoning_level?: string },
    ) => {
      assertSender(event)
      return await runtime.send(
        payload.session_id,
        payload.text,
        payload.permission_mode ?? 'ask',
        payload.selected_skill_id,
        payload.reasoning_level,
      )
    },
  )

  ipcMain.handle('desktop:dsh-native-session-recover', (event, input: { conversationId: string; messageId: string; stop: boolean }) => {
    assertSender(event)
    return runtime.recover(input)
  })
  ipcMain.handle('desktop:dsh-native-session-cancel', async (event, payload: { session_id: string; expected?: string }) => {
    assertSender(event)
    return await runtime.cancel(payload.session_id, undefined, payload.expected)
  })

  ipcMain.handle(
    'desktop:dsh-native-session-events-subscribe',
    (event, payload: { session_id: string; after?: number }) => {
      assertSender(event)
      subscriptions.get(payload.session_id)?.()
      const stop = runtime.subscribe(payload.session_id, payload.after ?? -1, (projected) => {
        if (!window.isDestroyed()) {
          window.webContents.send('desktop:dsh-native-session-event', payload.session_id, projected)
        }
      })
      subscriptions.set(payload.session_id, stop)
      return { subscribed: true }
    },
  )

  ipcMain.handle('desktop:dsh-native-session-events-unsubscribe', (event, payload: { session_id: string }) => {
    assertSender(event)
    subscriptions.get(payload.session_id)?.()
    subscriptions.delete(payload.session_id)
    return { unsubscribed: true }
  })

  ipcMain.handle('desktop:dsh-native-session-approvals', async (event, payload: { session_id: string }) => {
    assertSender(event)
    return await runtime.pendingApprovals(payload.session_id)
  })

  ipcMain.handle(
    'desktop:dsh-native-session-approval-decide',
    async (
      event,
      payload: { session_id: string; approval_id: string; decision: 'approved' | 'rejected'; grant_scope: 'once' | 'session' },
    ) => {
      assertSender(event)
      return await runtime.decideApproval(payload.session_id, payload.approval_id, payload.decision, payload.grant_scope)
    },
  )

  ipcMain.handle('desktop:dsh-native-session-questions', async (event, payload: { session_id: string }) => {
    assertSender(event)
    return await runtime.pendingQuestions(payload.session_id)
  })

  ipcMain.handle(
    'desktop:dsh-native-session-question-answer',
    async (
      event,
      payload: { session_id: string; question_id: string; answers: Array<{ id: string; selected: string[]; custom?: string }> },
    ) => {
      assertSender(event)
      return await runtime.answerQuestion(payload.session_id, payload.question_id, payload.answers)
    },
  )

  ipcMain.handle('desktop:dsh-native-presented-file-open', async (event, payload: { session_id: string; artifact_id: string }) => {
    assertSender(event)
    const filePath = await runtime.presentedFile(payload.session_id, payload.artifact_id)
    const errorMsg = await shell.openPath(filePath)
    if (errorMsg) throw new Error(errorMsg)
    return { opened: true }
  })

  ipcMain.handle('desktop:dsh-native-presented-file-save', async (event, payload: { session_id: string; artifact_id: string }) => {
    assertSender(event)
    const filePath = await runtime.presentedFile(payload.session_id, payload.artifact_id)
    const dest = dialog.showSaveDialogSync(window, { defaultPath: basename(filePath) })
    if (!dest) return { saved: false }
    await copyFile(filePath, dest)
    return { saved: true, path: dest }
  })

  ipcMain.handle('desktop:dsh-native-presented-file-text', async (event, payload: { session_id: string; artifact_id: string }) => {
    assertSender(event)
    const filePath = await runtime.presentedFile(payload.session_id, payload.artifact_id)
    return readPresentedFileText(filePath)
  })

  ipcMain.handle('desktop:cua-status', async (event, payload?: { model_id?: string }) => {
    assertSender(event)
    return await cuaPermissions.getStatus(payload?.model_id)
  })

  ipcMain.handle(
    'desktop:cua-request-permission',
    async (event, payload: { permission: CuaPermissionKind; locale?: string; model_id?: string }) => {
      assertSender(event)
      return await cuaPermissions.requestPermission(payload.permission, payload.locale, payload.model_id)
    },
  )

  ipcMain.handle(
    'desktop:cua-open-settings',
    async (event, payload: { permission: CuaPermissionKind; locale?: string; model_id?: string }) => {
      assertSender(event)
      return await cuaPermissions.openSettings(payload.permission, payload.locale, payload.model_id)
    },
  )

  ipcMain.handle('desktop:cua-revoke-app', async (event, payload: { id: string; model_id?: string }) => {
    assertSender(event)
    return await cuaPermissions.revokeApplication(payload.id, payload.model_id)
  })

  ipcMain.handle('desktop:cua-retry-app', async (event, payload: { id: string; model_id?: string }) => {
    assertSender(event)
    return await cuaPermissions.retryApplicationApproval(payload.id, payload.model_id)
  })

  ipcMain.handle('desktop:cua-relaunch-app', (event) => {
    assertSender(event)
    app.relaunch()
    setTimeout(() => app.exit(0), 120)
    return { relaunching: true }
  })

  return () => {
    for (const stop of subscriptions.values()) stop()
    subscriptions.clear()
    for (const channel of CHANNELS) ipcMain.removeHandler(channel)
  }
}
