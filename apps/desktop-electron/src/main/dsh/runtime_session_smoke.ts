import { randomUUID } from 'node:crypto'
import type { DshRuntimeLauncher } from './runtime_launcher'
import { DshRuntimeApiClient, RUNTIME_CREATION_TIMEOUT_MS } from './runtime_api_client'

interface NativeRuntime { runtimeId: string }
interface NativeWorkspace { workspaceId: string }
interface NativeSession { presetId: string; workspaceId: string | null; capabilityTools: string[] }

// Exercise the preset loader and durable resume path, not just Host startup.
// Everything lives under the caller's disposable smoke-test storage directory.
export async function smokeDshSessions(launcher: DshRuntimeLauncher, workspacePath: string): Promise<void> {
  const api = new DshRuntimeApiClient(() => launcher.connection())
  const isolationKey = `desktop-smoke-${randomUUID()}`
  const profileVersion = 'desktop-smoke'
  const createRuntime = () => api.request<NativeRuntime>('/v1/runtimes', {
    timeoutMs: RUNTIME_CREATION_TIMEOUT_MS,
    method: 'POST', body: { isolationKey, profileVersion },
  })
  const first = await createRuntime()
  const workspace = await api.request<NativeWorkspace>(`/v1/runtimes/${first.runtimeId}/workspaces`, {
    method: 'POST', body: { path: workspacePath, title: 'Smoke project' },
  })
  const codeId = `desktop-smoke-code-${randomUUID()}`
  const chatId = `desktop-smoke-chat-${randomUUID()}`
  const code = await api.request<NativeSession>(`/v1/runtimes/${first.runtimeId}/sessions`, {
    method: 'POST', body: {
      sessionId: codeId, workspaceId: workspace.workspaceId, presetId: 'code',
      permissionPreset: 'workspace-write',
    },
  })
  const chat = await api.request<NativeSession>(`/v1/runtimes/${first.runtimeId}/sessions`, {
    method: 'POST', body: { sessionId: chatId, presetId: 'askai-enterprise' },
  })
  assertSession(code, 'code', workspace.workspaceId)
  assertSession(chat, 'askai-enterprise', null)
  const shellTool = process.platform === 'win32' ? 'pwsh' : 'bash'
  if (!code.capabilityTools.includes(shellTool)) throw new Error(`Code preset has no ${shellTool} tool`)
  await api.request(`/v1/runtimes/${first.runtimeId}`, { method: 'DELETE' })

  const second = await createRuntime()
  const resumedCode = await api.request<NativeSession>(
    `/v1/runtimes/${second.runtimeId}/sessions/${encodeURIComponent(codeId)}/resume`,
    { method: 'POST', body: {} },
  )
  const resumedChat = await api.request<NativeSession>(
    `/v1/runtimes/${second.runtimeId}/sessions/${encodeURIComponent(chatId)}/resume`,
    { method: 'POST', body: {} },
  )
  assertSession(resumedCode, 'code', workspace.workspaceId)
  assertSession(resumedChat, 'askai-enterprise', null)
  if (!resumedCode.capabilityTools.includes(shellTool)) throw new Error(`Resumed Code preset has no ${shellTool} tool`)
  await api.request(`/v1/runtimes/${second.runtimeId}`, { method: 'DELETE' })
}

function assertSession(session: NativeSession, presetId: string, workspaceId: string | null): void {
  if (session.presetId !== presetId || session.workspaceId !== workspaceId) {
    throw new Error(`DSH Session identity changed: ${JSON.stringify({ presetId: session.presetId, workspaceId: session.workspaceId })}`)
  }
}
