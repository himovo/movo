import { createHash } from 'node:crypto'
import { readJsonResponse } from './json_response'
import type { DshCodeSession, DshExecutionEvent } from '../../shared/contracts'
import type { SettingsStore } from '../settings/store'
import type { DeviceIdentityStore } from './device_identity'
import { apiErrorMessage } from './http_error'

export class DesktopDeviceMismatchError extends Error {}

export class DesktopPreparationChangedError extends Error {}

export class DesktopPolicyDeniedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DesktopPolicyDeniedError'
  }
}

type DesktopSessionCommitInput = Pick<DshCodeSession,
  'runtime_id' | 'kernel_session_id' | 'dsh_workspace_id' | 'profile_version' |
  'model_instance_id' | 'source_workspace_id' | 'git_branch' | 'source_ref' | 'base_commit' |
  'detached_head' | 'execution_mode' | 'worktree'
>

export class DesktopBindingClient {
  constructor(
    private readonly settings: SettingsStore,
    private readonly deviceIdentity: DeviceIdentityStore,
    private readonly fetcher: typeof fetch = fetch,
    private readonly requestTimeoutMs = 30_000,
  ) {}

  async commit(session: DesktopSessionCommitInput, title: string) {
    const settings = this.settings.get()
    const base = settings.backend_url.trim().replace(/\/$/, '')
    if (!base || !settings.auth_token.trim()) throw new Error('authenticated MOVO backend is required')
    const response = await this.fetcher(`${base}/api/desktop/dsh/sessions/commit`, {
      signal: AbortSignal.timeout(this.requestTimeoutMs),
      method: 'POST',
      headers: { authorization: `Bearer ${settings.auth_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        runtime_id: session.runtime_id,
        kernel_session_id: session.kernel_session_id,
        dsh_workspace_id: session.dsh_workspace_id,
        profile_version: session.profile_version,
        model_instance_id: session.model_instance_id,
        device_id: await this.deviceIdentity.get(),
        source_workspace_id: session.source_workspace_id,
        git_branch: session.git_branch,
        source_ref: session.source_ref,
        base_commit: session.base_commit,
        detached_head: session.detached_head,
        execution_mode: session.execution_mode,
        worktree: session.worktree,
        title,
      }),
    })
    const payload = await readJsonResponse(response, 'Desktop binding request')
    if (!response.ok || payload?.code !== 0) {
      throw new Error(apiErrorMessage(payload, `Session binding failed (${response.status})`))
    }
    return payload.data as { conversation_id: string; binding_id: string }
  }

  async startTurn(kernelSessionId: string, messageId: string, text: string, reasoningLevel?: string, localFiles?: { name: string; size: number }[], afterCursor?: number): Promise<void> {
    await this.request(`/api/desktop/dsh/sessions/${encodeURIComponent(kernelSessionId)}/turns/start`, {
      device_id: await this.deviceIdentity.get(), message_id: messageId, text, reasoning_level: reasoningLevel,
      local_files: localFiles?.length ? localFiles : undefined,
    }, afterCursor === undefined ? {} : { 'X-Desktop-After-Cursor': String(afterCursor) })
  }

  async admitSteering(session: string, input: Pick<import('../../shared/steering').DesktopSteering,
    'method' | 'run_id' | 'text' | 'knowledge_references' | 'approval_action_id'> & { has_files?: boolean }): Promise<{ prompt_suffix: string; references: string[]; claim_references?: unknown[] }> {
    return this.request('/api/desktop/dsh/sessions/' + encodeURIComponent(session) + '/turns/steering-admission', {
      device_id: await this.deviceIdentity.get(), message_id: input.run_id, method: input.method,
      text: input.text ?? '', knowledge_references: input.knowledge_references ?? [],
      has_files: input.has_files, approval_action_id: input.approval_action_id,
    })
  }

  async assertCodeAccess(): Promise<void> {
    await this.request('/api/desktop/dsh/capability-check', {})
  }

  private readonly pendingReads = new Map<string, Promise<DshCodeSession | null>>()

  async resolve(conversationId: string): Promise<(DshCodeSession & {
    active_message_id?: string; active_status?: string; turn_after?: number; event_cursor?: number
  }) | null> {
    const { backend_url, auth_token, user_id } = this.settings.get()
    const key = JSON.stringify([backend_url, user_id, auth_token, conversationId])
    const existing = this.pendingReads.get(key)
    const read = existing ?? this.readBinding(conversationId)
    if (!existing) this.pendingReads.set(key, read)
    try {
      const binding = await read
      return binding && { ...binding }
    } finally {
      if (this.pendingReads.get(key) === read) this.pendingReads.delete(key)
    }
  }

  private async readBinding(conversationId: string): Promise<DshCodeSession | null> {
    const settings = this.settings.get()
    const base = settings.backend_url.trim().replace(/\/$/, '')
    if (!base || !settings.auth_token.trim()) throw new Error('authenticated MOVO backend is required')
    const deviceId = await this.deviceIdentity.get()
    const response = await this.fetcher(
      `${base}/api/desktop/dsh/conversations/${encodeURIComponent(conversationId)}/binding?device_id=${encodeURIComponent(deviceId)}`,
      { headers: { authorization: `Bearer ${settings.auth_token}` }, signal: AbortSignal.timeout(this.requestTimeoutMs) },
    )
    const payload = await readJsonResponse(response, 'Desktop binding request')
    if (!response.ok || payload?.code !== 0) {
      if (response.status === 409 && payload?.detail === 'Code Session belongs to another desktop device') {
        throw new DesktopDeviceMismatchError(payload.detail)
      }
      throw new Error(apiErrorMessage(payload, `Session binding lookup failed (${response.status})`))
    }
    return payload.data as DshCodeSession | null
  }

  async artifactBinding(id: string) {
    const { backend_url, auth_token, user_id } = this.settings.get()
    if (!backend_url || !auth_token || !user_id) throw new Error('ARTIFACT_DENIED')
    const device = await this.deviceIdentity.get()
    const url = backend_url.replace(/\/$/, '') + '/api/desktop/dsh/sessions/' + encodeURIComponent(id)
    const response = await this.fetcher(url + '/artifact-binding?device_id=' + encodeURIComponent(device), {
      headers: { authorization: 'Bearer ' + auth_token }, signal: AbortSignal.timeout(this.requestTimeoutMs),
    })
    const payload = await readJsonResponse(response, 'Artifact binding')
    if (response.status === 409 && payload?.detail?.code === 'device_mismatch') throw new Error('ARTIFACT_DEVICE')
    if ([401, 403].includes(response.status)) throw new Error('ARTIFACT_DENIED')
    if (!response.ok || payload?.code !== 0 || payload.data?.kernel_session_id !== id) throw new Error('ARTIFACT_BINDING')
    const binding = payload.data as Omit<DshCodeSession, 'preset_id'> & { preset_id: string }
    const namespace = binding.preset_id === 'code' ? 'desktop' : 'desktop-native'
    const isolation = namespace + ':' + createHash('sha256').update(device + ':' + binding.profile_version).digest('hex')
    return { binding, isolation }
  }

  async assertSessionOwner(conversationId: string, kernelSessionId: string): Promise<void> {
    const binding = await this.resolve(conversationId)
    if (!binding || binding.kernel_session_id !== kernelSessionId) {
      throw new Error('This project session is not available to the current desktop user')
    }
  }

  async projectEvents(kernelSessionId: string, messageId: string, events: DshExecutionEvent[]): Promise<void> {
    if (!events.length) return
    await this.request(`/api/desktop/dsh/sessions/${encodeURIComponent(kernelSessionId)}/turns/events`, {
      device_id: await this.deviceIdentity.get(), message_id: messageId, events,
    })
  }

  async recordQuestionAnswer(
    kernelSessionId: string, messageId: string, questionId: string,
    questions: Array<Record<string, unknown>>,
    answers: Array<{ id: string; selected: string[]; custom?: string }>,
  ): Promise<void> {
    await this.request(`/api/desktop/dsh/sessions/${encodeURIComponent(kernelSessionId)}/question-answers`, {
      device_id: await this.deviceIdentity.get(), message_id: messageId,
      question_id: questionId, questions, answers,
    })
  }

  async cancelTurn(kernelSessionId: string, reason: string, expectedMessageId?: string): Promise<void> {
    await this.request(`/api/desktop/dsh/sessions/${encodeURIComponent(kernelSessionId)}/turns/cancel`, {
      device_id: await this.deviceIdentity.get(), reason, expected_message_id: expectedMessageId,
    })
  }

  async replace(target: Pick<DshCodeSession, 'conversation_id' | 'binding_id' | 'runtime_id' | 'kernel_session_id' | 'profile_version' | 'model_instance_id'>, workspaceId?: string): Promise<{ binding_id: string }> {
    return this.request('/api/desktop/dsh/conversations/' + encodeURIComponent(target.conversation_id) + '/runtime', {
      device_id: await this.deviceIdentity.get(), runtime_id: target.runtime_id, profile_version: target.profile_version,
      successor: { previous_binding_id: target.binding_id, kernel_session_id: target.kernel_session_id,
        workspace_id: workspaceId, model_instance_id: target.model_instance_id },
    })
  }

  async rebindRuntime(conversationId: string, runtimeId: string, profileVersion: string): Promise<void> {
    await this.request(`/api/desktop/dsh/conversations/${encodeURIComponent(conversationId)}/runtime`, {
      device_id: await this.deviceIdentity.get(), runtime_id: runtimeId, profile_version: profileVersion,
    })
  }

  async updateGitState(kernelSessionId: string, gitBranch: string, headCommit: string): Promise<void> {
    await this.request(`/api/desktop/dsh/sessions/${encodeURIComponent(kernelSessionId)}/git-state`, {
      device_id: await this.deviceIdentity.get(), git_branch: gitBranch, head_commit: headCommit,
    })
  }

  private async request(path: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<any> {
    const settings = this.settings.get()
    const base = settings.backend_url.trim().replace(/\/$/, '')
    if (!base || !settings.auth_token.trim()) throw new Error('authenticated MOVO backend is required')
    const response = await this.fetcher(`${base}${path}`, {
      signal: AbortSignal.timeout(this.requestTimeoutMs),
      method: 'POST', headers: { ...headers, authorization: `Bearer ${settings.auth_token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const payload = await readJsonResponse(response, 'Desktop binding request')
    if (response.ok && path.endsWith('/question-answers') && payload?.recorded === true && payload.code === undefined) return payload
    if (!response.ok || payload?.code !== 0) {
      if (response.status === 403 && payload?.detail?.code === 'position_role_denied') {
        throw new DesktopPolicyDeniedError(apiErrorMessage(payload, 'Code capability is no longer available'))
      }
      if (response.status === 409 && body.successor && payload?.detail === 'Desktop policy changed during preparation') {
        throw new DesktopPreparationChangedError(payload.detail)
      }
      throw new Error(apiErrorMessage(payload, `Desktop projection failed (${response.status})`))
    }
    return payload.data
  }
}
