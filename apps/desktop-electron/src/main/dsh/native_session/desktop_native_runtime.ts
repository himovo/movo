import { DesktopSteeringControl, steeringBinding } from '../steering/control'
import { historicalPresentedFile } from '../presented_file_history'
import type { RecoveryRequest } from '../desktop_turn_recovery'
import { cancelTrackedTurn } from '../desktop_turn_control'
import { requireSelectedSkill } from '../selected_skill'
import { PendingDesktopTurns } from '../pending_desktop_turns'
import { handoff, SessionPreparations } from '../session_handoff'
import { randomUUID } from 'node:crypto'
import type { CodePermissionMode, DshExecutionEvent, DshPendingApproval, DshTurnCancelResult } from '../../../shared/contracts'
import type { DshNativeSession } from '../../../shared/native_session_contracts'
import { resolveCodePermissionMode } from '../code_permission_config'
import type { DesktopBindingClient } from '../desktop_binding_client'
import type { DesktopRuntimeProfileClient } from '../desktop_profile_client'
import type { DshRuntimeApiClient } from '../runtime_api_client'
import { captureTemporalContext } from '../temporal_context'
import type { NativeBindingAdapter } from './native_binding_adapter'
import type { NativeRuntimePool } from './native_runtime_pool'
import { NativeTurnCoordinator } from './native_turn_coordinator'
import type { SessionSandboxRegistry } from './session_sandbox_dir'
import { prepareManagedWorkspace } from '../windows_managed_workspace'

interface BoundSessionRecord {
  rightsChecked?: boolean
  runtimeId: string; profileVersion: string; modelId?: string; conversationId?: string; sandboxDir: string
}

export class DesktopNativeRuntime {
  private readonly sessions = new Map<string, BoundSessionRecord>()
  private readonly pendingAttachments = new SessionPreparations<DshNativeSession | null>()
  private readonly turns: NativeTurnCoordinator
  private identityEpoch = 0
  readonly steering: DesktopSteeringControl

  constructor(
    private readonly pool: NativeRuntimePool,
    private readonly profiles: DesktopRuntimeProfileClient,
    private readonly api: DshRuntimeApiClient,
    private readonly sandboxes: SessionSandboxRegistry,
    private readonly nativeBindings?: NativeBindingAdapter,
    private readonly turnBindings?: DesktopBindingClient,
    private readonly timezone: () => string = () => '',
    onBrowserActivity?: (kernelSessionId: string, conversationId?: string) => boolean,
    private readonly onSessionBound?: (conversationId: string, kernelSessionId: string) => void,
    onNativeEvent?: (kernelSessionId: string, native: import('../../../shared/contracts').DshNativeEvent, isLive: boolean) => void,
  ) {
    this.turns = new NativeTurnCoordinator(this.api, this.turnBindings, onBrowserActivity, onNativeEvent)
    this.steering = new DesktopSteeringControl(this.api, this.turnBindings, session => ({
      epoch: this.identityEpoch, bound: this.sessions.get(session), active: this.turns.active(session),
    }))
  }

  private readonly pendingTurns = new PendingDesktopTurns()

  accountStateVersion(): number { return this.identityEpoch }

  clearAccountState(): void {
    this.pendingTurns.clear()
    this.identityEpoch += 1
    this.turns.clear()
    this.sessions.clear()
    this.sandboxes.clear()
    this.pendingAttachments.clear()
    this.pool.clear()
  }

  async ensureRuntimeId(modelId?: string): Promise<string> {
    const runtime = await this.pool.ensureRuntime(modelId)
    return runtime.runtimeId
  }

  async createSession(
    draftId?: string,
    title = 'Desktop task',
    modelId?: string,
    permissionMode: CodePermissionMode = 'ask',
  ): Promise<DshNativeSession> {
    const epoch = this.identityEpoch
    const permissionPolicy = await resolveCodePermissionMode(permissionMode)
    const runtime = await this.pool.ensureRuntime(modelId)
    const stableDraft = String(draftId || randomUUID()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120)
    if (!stableDraft) throw new Error('draftId is required')
    const sessionId = `dsh-native-${stableDraft}`
    let nativeSession: { workingDirectory?: string | null } = {}

    try {
      nativeSession = await this.api.request(`/v1/runtimes/${runtime.runtimeId}/sessions`, {
        method: 'POST',
        body: { sessionId, presetId: 'askai-desktop-native', ...permissionPolicy },
      })
    } catch (error) {
      if (!String(error).includes('session already live')) throw error
      nativeSession = await this.api.request(`/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(sessionId)}`)
    }
    this.assertEpoch(epoch)
    this.sandboxes.bindWorkingDirectory(sessionId, nativeSession.workingDirectory)
    const sandboxDir = this.sandboxes.sandboxDir(sessionId)

    const local = {
      runtime_id: runtime.runtimeId, kernel_session_id: sessionId, preset_id: 'askai-desktop-native' as const,
      profile_version: runtime.profile.profile_version, model_instance_id: runtime.profile.model_instance_id, sandbox_dir: sandboxDir,
    }
    this.sessions.set(sessionId, { runtimeId: runtime.runtimeId, profileVersion: runtime.profile.profile_version, modelId, sandboxDir })

    if (!this.nativeBindings) return { ...local, conversation_id: '', binding_id: '' }
    const committed = await this.nativeBindings.commit(local, title)
    this.assertEpoch(epoch)
    this.sessions.get(sessionId)!.conversationId = committed.conversation_id
    this.sandboxes.bindConversation(sessionId, committed.conversation_id)
    this.onSessionBound?.(committed.conversation_id, sessionId)
    return { ...local, ...committed }
  }

  async attachConversation(conversationId: string, modelId?: string, prepare = false): Promise<DshNativeSession | null> {
    return this.pendingAttachments.run(conversationId, modelId, prepare,
      () => this.attachConversationOnce(conversationId, modelId, prepare))
  }

  async send(
    sessionId: string,
    text: string,
    permissionMode: CodePermissionMode = 'ask',
    selectedSkillId?: string,
    reasoningLevel?: string,
  ): Promise<{ accepted: boolean; messageId: string }> {
    return this.pendingTurns.run(sessionId, (signal, dispatch) =>
      this.prepareSend(signal, dispatch, sessionId, text, permissionMode, selectedSkillId, reasoningLevel))
  }

  private async prepareSend(signal: AbortSignal, dispatch: () => void,
    sessionId: string,
    text: string,
    permissionMode: CodePermissionMode = 'ask',
    selectedSkillId?: string,
    reasoningLevel?: string,
  ): Promise<{ accepted: boolean; messageId: string }> {
    const epoch = this.identityEpoch
    if (!text.trim()) throw new Error('Turn text is required')
    const bound = this.requireSession(sessionId)
    const runtime = await this.pool.ensureRuntime(bound.modelId, bound.profileVersion)
    requireSelectedSkill(runtime.profile, selectedSkillId)
    if (process.platform === 'win32' && this.pool.storageRoot && !bound.rightsChecked && !signal.aborted) {
      bound.rightsChecked = await prepareManagedWorkspace(this.pool.storageRoot, bound.sandboxDir)
        .catch(() => { console.warn('[desktop-native] workspace permission check unavailable'); return false })
      this.assertEpoch(epoch)
      if (signal.aborted) return { accepted: false, messageId: '' }
    }
    await this.pool.refreshCredentials(runtime.runtimeId, runtime.profile)
    const previous = await this.events(sessionId)
    const policy = await resolveCodePermissionMode(permissionMode)
    if (signal.aborted) return { accepted: false, messageId: '' }
    const after = previous.reduce<number>((c, item: any) => Math.max(c, Number(item?.cursor ?? -1)), -1)

    const messageId = `desktop-msg-${randomUUID()}`
    let projection = null
    try {
      projection = await this.turns.beginProjectedTurn({
        runtimeId: runtime.runtimeId,
        sessionId,
        conversationId: bound.conversationId,
        messageId,
        reasoningLevel,
        text,
        after,
        current: () => epoch === this.identityEpoch,
        onRoleRevoked: async () => { await this.cancel(sessionId, 'position_role_revoked', messageId) },
      })
      if (epoch !== this.identityEpoch) throw new Error('Desktop account changed during preparation')
      this.turns.startLease(sessionId, async () => {
        const refreshed = await this.profiles.prepare(bound.modelId, bound.profileVersion)
        if (epoch !== this.identityEpoch) return
        await this.pool.refreshCredentials(runtime.runtimeId, refreshed)
      })

      if (signal.aborted) {
        await this.turns.settleCancel(sessionId, bound.conversationId, 'user_cancelled')
        return { accepted: false, messageId }
      }
      dispatch()
      const accepted = await this.api.request<{ accepted: boolean }>(
        `/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(sessionId)}/send`,
        {
          method: 'POST',
          body: {
            mode: 'prompt',
            ...(projection ? steeringBinding(messageId) : {}),
            content: [{ type: 'text', data: { text } }],
            ...(selectedSkillId ? { turnContext: { selected_skill_id: selectedSkillId } } : {}),
            temporalContext: captureTemporalContext(this.timezone()),
            ...policy,
          },
        },
      )
      if (!accepted.accepted) throw new Error('Desktop task was not accepted')
      return { accepted: accepted.accepted, messageId }
    } catch (error) {
      await this.turns.failTurn(sessionId, projection, String(error), after + 1)
      throw error
    }
  }

  recover(input: RecoveryRequest) {
    const epoch = this.identityEpoch
    return this.turns.recover(input, id => epoch === this.identityEpoch && !this.pendingTurns.preparing(id))
  }

  async cancel(sessionId: string, cause = 'user_cancelled', expected?: string): Promise<DshTurnCancelResult> {
    if (!expected && await this.pendingTurns.cancel(sessionId)) {
      return { accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: false }
    }
    const bound = this.requireSession(sessionId)
    const epoch = this.identityEpoch
    const active = this.turns.active(sessionId)
    if (expected && active?.turn.messageId !== expected) {
      const conversationId = this.sessions.get(sessionId)?.conversationId
      if (active || !conversationId || !await this.recover({ conversationId, messageId: expected, stop: true })) {
        throw new Error('Desktop turn changed before cancellation')
      }
      return { accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: false }
    }
    const current = () => epoch === this.identityEpoch && this.turns.active(sessionId) === active
    const result = await cancelTrackedTurn(this.api, bound.runtimeId, sessionId, cause, current, active?.turn,
      () => this.turns.settleCancel(sessionId, bound.conversationId, cause))
    if (!active && current() && result.accepted && !result.jobs_pending && !result.turn_pending) {
      await this.turns.settleCancel(sessionId, bound.conversationId, cause)
    }
    return result
  }

  async events(sessionId: string, after = -1): Promise<unknown[]> {
    const bound = this.requireSession(sessionId)
    const result = await this.api.request<{ events: unknown[] }>(
      `/v1/runtimes/${bound.runtimeId}/sessions/${encodeURIComponent(sessionId)}/events?after=${after}`,
    )
    return result.events
  }

  subscribe(sessionId: string, after: number, listener: (event: DshExecutionEvent) => void): () => void {
    const bound = this.requireSession(sessionId)
    return this.turns.subscribeRendererStream(bound.runtimeId, sessionId, bound.conversationId, after, listener)
  }

  async pendingApprovals(sessionId: string): Promise<DshPendingApproval[]> {
    return await this.turns.fetchApprovals(this.requireSession(sessionId).runtimeId, sessionId)
  }

  async decideApproval(sessionId: string, approvalId: string, decision: 'approved' | 'rejected', grantScope: 'once' | 'session'): Promise<unknown> {
    return await this.turns.submitApproval(this.requireSession(sessionId).runtimeId, sessionId, approvalId, decision, grantScope)
  }

  async pendingQuestions(sessionId: string): Promise<unknown> {
    return await this.turns.fetchQuestions(this.requireSession(sessionId).runtimeId, sessionId)
  }

  async answerQuestion(sessionId: string, questionId: string, answers: Array<{ id: string; selected: string[]; custom?: string }>): Promise<unknown> {
    return await this.turns.submitQuestionAnswer(this.requireSession(sessionId).runtimeId, sessionId, questionId, answers)
  }

  async presentedFile(sessionId: string, artifactId: string, filename?: string): Promise<string> {
    const epoch = this.identityEpoch
    const bound = this.sessions.get(sessionId)
    const events = bound ? await this.events(sessionId).catch(() => null) : null
    const file = bound && events?.length
      ? await this.turns.resolveSessionArtifact(bound.sandboxDir, events, artifactId, filename)
      : await historicalPresentedFile(
          this.pool.storageRoot, this.turnBindings, sessionId, artifactId, filename, 'askai-desktop-native',
        )
    if (epoch !== this.identityEpoch) throw new Error('ARTIFACT_DENIED')
    return file
  }

  private async attachConversationOnce(conversationId: string, modelId?: string, prepare = false): Promise<DshNativeSession | null> {
    if (!this.nativeBindings) return null
    const epoch = this.identityEpoch
    let binding = await this.nativeBindings.resolve(conversationId)
    this.assertEpoch(epoch)
    if (!binding) return null
    await this.pool.restoreLegacySession?.(binding.kernel_session_id, binding.profile_version)
    const runtime = await this.pool.ensureRuntime(modelId || binding.model_instance_id, prepare ? undefined : binding.profile_version)
    this.assertEpoch(epoch)
    if (runtime.profile.profile_version !== binding.profile_version) {
      if (!prepare || !this.turnBindings) throw new Error('Native session profile changed')
      binding = await handoff(binding, runtime, await this.pool.isolationKey(binding.profile_version),
        this.api, this.turnBindings, () => this.assertEpoch(epoch))
      this.assertEpoch(epoch)
    }
    let nativeSession: { workingDirectory?: string | null }
    try {
      nativeSession = await this.api.request(`/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(binding.kernel_session_id)}`)
    } catch {
      nativeSession = await this.api.request(`/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(binding.kernel_session_id)}/resume`, { method: 'POST', body: {} })
    }
    this.assertEpoch(epoch)
    if (runtime.runtimeId !== binding.runtime_id && this.turnBindings) {
      await this.turnBindings.rebindRuntime(conversationId, runtime.runtimeId, binding.profile_version)
      binding.runtime_id = runtime.runtimeId
    }
    this.assertEpoch(epoch)
    this.sandboxes.bindWorkingDirectory(binding.kernel_session_id, nativeSession.workingDirectory)
    const sandboxDir = this.sandboxes.sandboxDir(binding.kernel_session_id)
    this.sandboxes.bindConversation(binding.kernel_session_id, conversationId)
    this.onSessionBound?.(conversationId, binding.kernel_session_id)
    this.sessions.set(binding.kernel_session_id, {
      runtimeId: runtime.runtimeId,
      profileVersion: binding.profile_version,
      modelId: binding.model_instance_id,
      conversationId,
      sandboxDir,
    })
    return { ...binding, sandbox_dir: sandboxDir }
  }

  private requireSession(sessionId: string): BoundSessionRecord {
    const found = this.sessions.get(sessionId)
    if (!found) throw new Error(`Desktop Native Session is not attached: ${sessionId}`)
    return found
  }

  private assertEpoch(epoch: number): void {
    if (epoch !== this.identityEpoch) throw new Error('Desktop account changed during session operation')
  }
}
