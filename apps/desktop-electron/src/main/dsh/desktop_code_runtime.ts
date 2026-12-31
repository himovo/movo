import { DesktopSteeringControl, steeringBinding } from './steering/control'
import { historicalPresentedFile } from './presented_file_history'
import { recoverDesktopTurn, type RecoveryRequest } from './desktop_turn_recovery'
import { followDesktopEvents } from './desktop_event_stream'
import { cancelTrackedTurn, persistTerminal, settled } from './desktop_turn_control'
import { requireSelectedSkill } from './selected_skill'
import { shellAccessDenied } from './windows_file_repair'
import { sandboxFailure, type OfferProjectRepair } from './windows_project_repair'
import { PendingDesktopTurns } from './pending_desktop_turns'
import { handoff, SessionPreparations } from './session_handoff'
import type { ProjectCatalog } from './project_catalog'
import { prepareCodeAttachments, type CodeAttachment } from './code_attachments'
import { createHash, randomUUID } from 'node:crypto'
import type { CodePermissionMode, DshCodeSession, DshExecutionEvent, DshGitBranchSnapshot, DshNativeEvent, DshPendingApproval, DshTurnCancelResult, DshWorkspace, DshWorkspaceInspection } from '../../shared/contracts'
import { resolveCodePermissionMode } from './code_permission_config'
import type { DshRuntimeLauncher } from './runtime_launcher'
import { DshRuntimeApiClient, RUNTIME_CREATION_TIMEOUT_MS } from './runtime_api_client'
import type { DesktopRuntimeProfileClient, DesktopRuntimeProfile } from './desktop_profile_client'
import type { DeviceIdentityStore } from './device_identity'
import type { DesktopBindingClient } from './desktop_binding_client'
import type { WorktreeProvisioner } from './worktree_provisioner'
import { captureTemporalContext } from './temporal_context'
import { NativeTurnProjection } from './native_turn_projection'
import { resolvePresentedFile } from './presented_file_access'
import { inspectWorkspace, inspectWorkspaceBranch, inspectWorkspaceSummary } from './workspace_inspector'
import { inspectWorkspaceFileDiff } from './git_change_inspector'
import { GitCommitService } from './git_commit_service'
import type { TaskChangeTracker } from './task_change_tracker'
import { listWorkspaceDirectory, previewWorkspaceFile } from './workspace_explorer'
import { DesktopTurnProjection } from './desktop_turn_projection'
import { GitBranchService } from './git_branch_service'
import { recoverStuckDesktopTurns, type RecoverableProjection, type RecoverableSession } from './stuck_turn_recovery'
import type { WorkspaceSelectionTrace } from './workspace_selection_trace'
import { startWorkspaceRuntime } from './workspace_runtime_start'
import { explainRuntimeProfileError } from './runtime_profile_compatibility'
import { DesktopCredentialLease } from './desktop_credential_lease'

interface NativeWorkspace {
  workspaceId: string; title: string; path: string; status: 'ok' | 'missing-dir'
  sessionIds: string[]; createdAt: string; updatedAt: string
}
interface NativeRuntime { runtimeId: string; profileVersion: string }

function publicWorkspace(value: NativeWorkspace): DshWorkspace {
  return {
    workspace_id: value.workspaceId, title: value.title, path: value.path, status: value.status,
    session_ids: [...value.sessionIds], created_at: value.createdAt, updated_at: value.updatedAt,
  }
}

async function workspaceWithGit(value: NativeWorkspace): Promise<DshWorkspace> {
  const workspace = publicWorkspace(value)
  if (value.status !== 'ok') return workspace
  try {
    return { ...workspace, git_branch: await inspectWorkspaceBranch(value.path) }
  } catch {
    return workspace
  }
}

export class DesktopCodeRuntime {
  private readonly api: DshRuntimeApiClient
  private active = new Map<string, { verifiedAt: number; generation: number; runtimeId: string; profile: DesktopRuntimeProfile }>()
  private pendingRuntimes = new Map<string, Promise<{ generation: number; runtimeId: string; profile: DesktopRuntimeProfile }>>()
  private pendingProfiles = new Map<string, Promise<DesktopRuntimeProfile>>()
  private readonly preparations = new SessionPreparations<Awaited<ReturnType<DesktopCodeRuntime['ensureRuntime']>>>()
  private pendingAttachments = new SessionPreparations<DshCodeSession | null>()
  private readonly checkedProjects = new WeakSet<object>()
  private sessions = new Map<string, RecoverableSession>()
  private projections = new Map<string, RecoverableProjection>()
  private credentialLeases = new Map<string, DesktopCredentialLease>()
  private readonly reviewConversations = new Map<string, string>()
  private identityEpoch = 0
  readonly steering: DesktopSteeringControl
  private readonly gitCommits = new GitCommitService()
  private readonly gitBranches = new GitBranchService()

  constructor(
    private readonly launcher: DshRuntimeLauncher,
    private readonly profiles: DesktopRuntimeProfileClient,
    private readonly deviceIdentity: DeviceIdentityStore,
    api?: DshRuntimeApiClient,
    private readonly bindings?: DesktopBindingClient,
    private readonly worktrees?: WorktreeProvisioner,
    private readonly timezone: () => string = () => '',
    private readonly taskChanges?: TaskChangeTracker,
    private readonly credentialRefreshIntervalMs = 240_000,
    private readonly catalog?: ProjectCatalog,
    private readonly offerRepair?: OfferProjectRepair,
  ) {
    this.api = api ?? new DshRuntimeApiClient(() => launcher.connection())
    this.steering = new DesktopSteeringControl(this.api, this.bindings, session => ({
      epoch: this.identityEpoch, bound: this.sessions.get(session), active: this.projections.get(session),
    }))
  }

  private readonly pendingTurns = new PendingDesktopTurns()

  clearAccountState(): void {
    this.pendingTurns.clear()
    this.catalog?.clear()
    this.taskChanges?.clearObjectCache()
    this.identityEpoch += 1
    for (const lease of this.credentialLeases.values()) lease.stop()
    this.credentialLeases.clear()
    for (const projection of this.projections.values()) projection.stop()
    this.projections.clear()
    this.reviewConversations.clear()
    this.sessions.clear()
    this.pendingAttachments.clear()
    this.pendingProfiles.clear()
    this.pendingRuntimes.clear()
    this.preparations.clear()
    this.active.clear()
  }

  accountStateVersion(): number { return this.identityEpoch }

  private assertCurrentIdentity(epoch: number): void {
    if (epoch !== this.identityEpoch) throw new Error('Desktop account changed during the project operation')
  }

  async codeHistory(id: string, taskIds: string[]) {
    const epoch = this.identityEpoch
    const binding = await this.bindings?.resolve(id)
    this.assertCurrentIdentity(epoch)
    if (!binding || binding.preset_id !== 'code' || binding.conversation_id !== id) return null
    const sessionId = binding.kernel_session_id
    const changes = await this.taskChanges?.history(sessionId, taskIds) ?? []
    this.assertCurrentIdentity(epoch)
    if (changes.length) this.reviewConversations.set(sessionId, id)
    return { sessionId, changes }
  }

  async historyPreset(id: string) {
    const epoch = this.identityEpoch
    const binding = await this.bindings?.resolve(id)
    this.assertCurrentIdentity(epoch)
    return binding?.preset_id ?? null
  }

  async assertSessionAccess(sessionId: string): Promise<void> {
    const epoch = this.identityEpoch
    const bound = this.requireSession(sessionId)
    if (this.bindings) {
      if (!bound.conversationId) throw new Error('Project session has no owner binding')
      await this.bindings.assertSessionOwner(bound.conversationId, sessionId)
    }
    this.assertCurrentIdentity(epoch)
  }

  async prewarm(workspaceId: string, modelId: string): Promise<void> {
    if (!this.catalog || !modelId || this.findReusableRuntime(modelId)) return
    const epoch = this.identityEpoch
    await this.catalog.require(workspaceId)
    this.assertCurrentIdentity(epoch)
    await this.prepareProject(modelId)
  }

  // Join in-flight prewarming even after its profile request has finished.
  // Actual sends still obtain fresh credentials and validate the immutable profile.
  private prepareProject(modelId?: string) {
    if (!this.catalog || !modelId) return this.ensureRuntime(modelId)
    return this.preparations.run(modelId, modelId, false, async () =>
      this.findReusableRuntime(modelId) ?? await this.ensureRuntime(modelId))
  }

  async listWorkspaces(modelId?: string): Promise<DshWorkspace[]> {
    if (this.catalog) return this.catalog.list()
    const runtime = this.findReusableRuntime(modelId) ?? await this.ensureRuntime(modelId)
    const result = await this.api.request<{ workspaces: NativeWorkspace[] }>(`/v1/runtimes/${runtime.runtimeId}/workspaces`)
    const managed = this.worktrees
      ? await Promise.all(result.workspaces.map(item => this.worktrees!.managesPath(item.path)))
      : result.workspaces.map(() => false)
    const userWorkspaces = result.workspaces.filter((_item, index) => !managed[index])
    return await Promise.all(userWorkspaces.map(workspaceWithGit))
  }

  async registerWorkspace(path: string, title?: string, modelId?: string, trace?: WorkspaceSelectionTrace): Promise<DshWorkspace> {
    const epoch = this.identityEpoch
    const runtime = await this.ensureRuntime(modelId, trace)
    this.assertCurrentIdentity(epoch)
    trace?.('workspace-registering')
    const result = await this.api.request<NativeWorkspace>(`/v1/runtimes/${runtime.runtimeId}/workspaces`, {
      method: 'POST', body: { path, title },
    })
    this.assertCurrentIdentity(epoch)
    trace?.('workspace-registered')
    return await workspaceWithGit(result)
  }

  async renameWorkspace(workspaceId: string, title: string, modelId?: string): Promise<DshWorkspace> {
    const runtime = await this.ensureRuntime(modelId)
    const result = await this.api.request<NativeWorkspace>(
      `/v1/runtimes/${runtime.runtimeId}/workspaces/${encodeURIComponent(workspaceId)}`,
      { method: 'PATCH', body: { title } },
    )
    return await workspaceWithGit(result)
  }

  async deleteWorkspace(workspaceId: string, modelId?: string): Promise<boolean> {
    const runtime = await this.ensureRuntime(modelId)
    const result = await this.api.request<{ deleted: boolean }>(
      `/v1/runtimes/${runtime.runtimeId}/workspaces/${encodeURIComponent(workspaceId)}`,
      { method: 'DELETE' },
    )
    return result.deleted
  }

  async listWorkspaceBranches(workspaceId: string, modelId?: string): Promise<DshGitBranchSnapshot> {
    const workspace = await this.sourceWorkspace(workspaceId, modelId)
    return this.publicBranchSnapshot(await this.gitBranches.inspect(workspace.path))
  }

  async switchWorkspaceBranch(workspaceId: string, fullRef: string, modelId?: string): Promise<DshGitBranchSnapshot> {
    const workspace = await this.sourceWorkspace(workspaceId, modelId)
    return this.publicBranchSnapshot(await this.gitBranches.switchTo(workspace.path, fullRef))
  }

  async createWorkspaceBranch(
    workspaceId: string, name: string, sourceRef = 'HEAD', modelId?: string,
  ): Promise<DshGitBranchSnapshot> {
    const workspace = await this.sourceWorkspace(workspaceId, modelId)
    return this.publicBranchSnapshot(await this.gitBranches.create(workspace.path, name, sourceRef))
  }

  async createSession(
    workspaceId: string, modelId?: string, draftId?: string, title = 'Code task', useWorktree = false,
    sourceRef = 'HEAD',
    permissionMode: CodePermissionMode = 'ask',
  ): Promise<DshCodeSession> {
    const permissionPolicy = await resolveCodePermissionMode(permissionMode)
    const identityEpoch = this.identityEpoch
    // Reuse an initialized environment only for preparation. send() reauthorizes the turn.
    const runtime = await this.prepareProject(modelId)
    const stableDraft = String(draftId || randomUUID()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120)
    if (!stableDraft) throw new Error('draftId is required')
    this.assertCurrentIdentity(identityEpoch)
    const mapped = this.catalog ? await this.resolveProject(runtime.runtimeId, workspaceId) : undefined
    this.assertCurrentIdentity(identityEpoch)
    let sessionWorkspaceId = mapped?.workspaceId ?? workspaceId
    let git: { branch?: string; baseCommit: string; sourceRef: string; detached: boolean } | undefined
    if (useWorktree) {
      if (!this.worktrees) throw new Error('Worktree provisioning is unavailable')
      const listed = await this.api.request<{ workspaces: NativeWorkspace[] }>(`/v1/runtimes/${runtime.runtimeId}/workspaces`)
      const source = mapped ?? listed.workspaces.find(item => item.workspaceId === workspaceId)
      if (!source || source.status !== 'ok') throw new Error('source Workspace is unavailable')
      const prepared = await this.worktrees.prepare(source.path, stableDraft, sourceRef)
      const registered = await this.api.request<NativeWorkspace>(`/v1/runtimes/${runtime.runtimeId}/workspaces`, {
        method: 'POST', body: { path: prepared.path, title: `${source.title} · ${stableDraft}` },
      })
      sessionWorkspaceId = registered.workspaceId
      git = { baseCommit: prepared.baseCommit, sourceRef: prepared.sourceRef, detached: true }
    } else {
      try {
        const source = mapped ?? await this.findSourceWorkspace(runtime.runtimeId, workspaceId)
        const snapshot = await this.gitBranches.inspect(source.path)
        git = {
          branch: snapshot.currentBranch || undefined,
          baseCommit: snapshot.headCommit,
          sourceRef: snapshot.currentBranch ? `refs/heads/${snapshot.currentBranch}` : 'HEAD',
          detached: snapshot.detached,
        }
      } catch {
        // Non-Git folders remain valid local Code projects.
      }
    }
    const sessionId = `dsh-code-${stableDraft}`
    let session: { sessionId: string; workspaceId: string; presetId: string }
    try {
      session = await this.api.request(
        `/v1/runtimes/${runtime.runtimeId}/sessions`,
        { method: 'POST', body: {
          sessionId, workspaceId: sessionWorkspaceId, presetId: 'code', ...permissionPolicy,
        } },
      )
    } catch (error) {
      if (!String(error).includes('session already live')) throw error
      session = await this.api.request(`/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(sessionId)}`)
    }
    if (session.sessionId !== sessionId || session.workspaceId !== sessionWorkspaceId || session.presetId !== 'code') {
      throw new Error('DSH Runtime changed immutable Code Session identity')
    }
    if (identityEpoch !== this.identityEpoch) throw new Error('Desktop account changed while creating the project session')
    this.sessions.set(sessionId, { runtimeId: runtime.runtimeId, profileVersion: runtime.profile.profile_version, modelId, workspaceId: sessionWorkspaceId })
    const local = {
      runtime_id: runtime.runtimeId,
      kernel_session_id: sessionId,
      dsh_workspace_id: sessionWorkspaceId,
      preset_id: 'code' as const,
      profile_version: runtime.profile.profile_version,
      model_instance_id: runtime.profile.model_instance_id,
      source_workspace_id: workspaceId,
      git_branch: git?.branch,
      source_ref: git?.sourceRef,
      base_commit: git?.baseCommit,
      detached_head: git?.detached,
      execution_mode: useWorktree ? 'worktree' as const : 'local' as const,
      worktree: useWorktree,
    }
    if (!this.bindings) return { ...local, conversation_id: '', binding_id: '' }
    this.assertCurrentIdentity(identityEpoch)
    const committed = await this.bindings.commit(local, title)
    if (identityEpoch !== this.identityEpoch) throw new Error('Desktop account changed while creating the project session')
    this.sessions.get(sessionId)!.conversationId = committed.conversation_id
    return { ...local, ...committed }
  }

  async attachConversation(conversationId: string, modelId?: string, prepare = false): Promise<DshCodeSession | null> {
    let retry = false
    return this.pendingAttachments.run(conversationId, modelId, prepare, () => {
      const pending = this.attachConversationOnce(conversationId, modelId, prepare, retry)
      retry = true
      return pending
    })
  }

  private async attachConversationOnce(conversationId: string, modelId?: string, prepare = false, forceRefresh = false): Promise<DshCodeSession | null> {
    const identityEpoch = this.identityEpoch
    if (!this.bindings) return null
    let binding = await this.bindings.resolve(conversationId)
    this.assertCurrentIdentity(identityEpoch)
    if (!binding) return null
    const targetModel = modelId || binding.model_instance_id
    const runtime = prepare && !forceRefresh
      ? await this.prepareProject(targetModel)
      : await this.ensureRuntime(targetModel, undefined, prepare ? undefined : binding.profile_version)
    this.assertCurrentIdentity(identityEpoch)
    if (prepare && runtime.profile.profile_version !== binding.profile_version && this.catalog) {
      if (binding.preset_id !== 'code') throw new Error('Unexpected desktop preset')
      const device = await this.deviceIdentity.get()
      const isolation = 'desktop:' + createHash('sha256').update(device + ':' + binding.profile_version).digest('hex')
      const source = await this.resolveProject(runtime.runtimeId, binding.source_workspace_id)
      const workspaceId = binding.worktree
        ? await this.restoreWorktree(runtime.runtimeId, isolation, binding.dsh_workspace_id)
        : source.workspaceId
      binding = await handoff(binding, runtime, isolation, this.api, this.bindings,
        () => this.assertCurrentIdentity(identityEpoch), workspaceId)
      this.assertCurrentIdentity(identityEpoch)
    }
    if (runtime.profile.profile_version !== binding.profile_version) {
      throw new Error('Code Session Runtime Profile is no longer compatible')
    }
    let native: { sessionId: string; workspaceId: string; presetId: string }
    const runtimeChanged = runtime.runtimeId !== binding.runtime_id
    try {
      native = await this.api.request(
        `/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(binding.kernel_session_id)}`,
      )
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('session is not live:')) throw error
      native = await this.api.request(
        `/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(binding.kernel_session_id)}/resume`,
        { method: 'POST', body: {} },
      )
    }
    if (native.workspaceId !== binding.dsh_workspace_id || native.presetId !== 'code') {
      throw new Error('stored Code Session identity does not match DSH')
    }
    const listed = await this.api.request<{ workspaces: NativeWorkspace[] }>(
      `/v1/runtimes/${runtime.runtimeId}/workspaces`,
    )
    const workspace = listed.workspaces.find(item => item.workspaceId === binding.dsh_workspace_id)
    if (!workspace || workspace.status !== 'ok') {
      throw new Error('Code Session Workspace is unavailable or missing')
    }
    if (runtimeChanged) {
      this.assertCurrentIdentity(identityEpoch)
      await this.bindings.rebindRuntime(conversationId, runtime.runtimeId, binding.profile_version)
      binding.runtime_id = runtime.runtimeId
    }
    if (identityEpoch !== this.identityEpoch) throw new Error('Desktop account changed while opening the project session')
    this.sessions.set(binding.kernel_session_id, {
      runtimeId: runtime.runtimeId, profileVersion: binding.profile_version,
      modelId: binding.model_instance_id, workspaceId: binding.dsh_workspace_id,
      conversationId: binding.conversation_id,
    })
    return binding
  }

  async send(sessionId: string, text: string, permissionMode: CodePermissionMode = 'ask', selectedSkillId?: string, attachments: CodeAttachment[] = [], reasoningLevel?: string): Promise<{ accepted: boolean; messageId: string }> {
    return this.pendingTurns.run(sessionId, (signal, dispatch) =>
      this.prepareSend(signal, dispatch, sessionId, text, permissionMode, selectedSkillId, attachments, reasoningLevel))
  }

  private async prepareSend(signal: AbortSignal, dispatch: () => void, sessionId: string, text: string, permissionMode: CodePermissionMode = 'ask', selectedSkillId?: string, attachments: CodeAttachment[] = [], reasoningLevel?: string): Promise<{ accepted: boolean; messageId: string }> {
    const epoch = this.identityEpoch
    await this.assertSessionAccess(sessionId)
    this.assertCurrentIdentity(epoch)
    if (!text.trim() && !attachments.length) throw new Error('Code turn text is required')
    let bound = this.sessions.get(sessionId)
    if (!bound) throw new Error('Code Session is not attached to this desktop Runtime')
    const runtime = await this.ensureRuntime(bound.modelId, undefined, bound.profileVersion)
    if (runtime.profile.profile_version !== bound.profileVersion) {
      throw new Error('Code Session Runtime Profile changed; restore or create a new task')
    }
    if (runtime.runtimeId !== bound.runtimeId) {
      if (!bound.conversationId) throw new Error('Code Session has no conversation binding to restore')
      await this.attachConversation(bound.conversationId)
      bound = this.sessions.get(sessionId)
      if (!bound || bound.runtimeId !== runtime.runtimeId) {
        throw new Error('Code Session could not be restored after the local Runtime restarted')
      }
    }
    requireSelectedSkill(runtime.profile, selectedSkillId)
    if (this.offerRepair && !signal.aborted && !this.checkedProjects.has(bound)) {
      await this.offerRepair(async () => {
        this.assertCurrentIdentity(epoch)
        if (signal.aborted || this.sessions.get(sessionId) !== bound) throw new Error('Session changed')
        return this.workspaceRoot(sessionId)
      }).catch(() => console.warn('[desktop-code] workspace permission check unavailable'))
      this.assertCurrentIdentity(epoch)
      if (signal.aborted) return { accepted: false, messageId: '' }
      if (this.sessions.get(sessionId) !== bound) throw new Error('Session changed')
      this.checkedProjects.add(bound)
    }
    const prepared = await prepareCodeAttachments(attachments.length ? await this.workspaceRoot(sessionId) : '', text, attachments)
    // Keep workspace paths and file bytes inside the local execution request.
    const localFiles = attachments.map(file => ({ name: file.name, size: file.data.byteLength }))
    await this.refreshCredentials(runtime.runtimeId, runtime.profile)
    const previous = await this.events(sessionId)
    const policy = await resolveCodePermissionMode(permissionMode)
    if (signal.aborted) return { accepted: false, messageId: '' }
    const after = previous.reduce<number>((cursor, value: any) => Math.max(cursor, Number(value?.cursor ?? -1)), -1)
    const messageId = `desktop-msg-${randomUUID()}`
    let projection: DesktopTurnProjection | null = null
    let taskTrackingStarted = false
    try {
      const admission = this.bindings?.startTurn(sessionId, messageId, text, reasoningLevel, localFiles, after) ?? Promise.resolve()
      const admitted = admission.then(() => true, () => false)
      if (this.taskChanges) {
        try {
          await this.taskChanges.begin(sessionId, messageId, await this.workspaceRoot(sessionId),
            async () => await admitted && epoch === this.identityEpoch)
          taskTrackingStarted = true
        } catch (error) {
          console.warn('[desktop-code] task change tracking unavailable for this turn', error)
        }
      }
      await admission
      this.assertCurrentIdentity(epoch)
      this.stopCredentialLease(sessionId)
      const lease = new DesktopCredentialLease(async () => {
        const profile = await this.profiles.prepare(bound?.modelId, bound?.profileVersion, true)
        this.assertCurrentIdentity(epoch)
        if (profile.profile_version !== bound?.profileVersion) return
        if (this.sessions.get(sessionId)?.runtimeId !== runtime.runtimeId) return
        await this.refreshCredentials(runtime.runtimeId, profile)
      }, this.credentialRefreshIntervalMs)
      this.credentialLeases.set(sessionId, lease)
      lease.start()
      if (this.bindings) {
        projection = new DesktopTurnProjection(
          this.bindings,
          sessionId,
          messageId,
          async () => { await this.cancel(sessionId, 'position_role_revoked', messageId) },
        )
        const stop = this.openProjectedStream(bound.runtimeId, sessionId, after, projection)
        this.projections.get(sessionId)?.stop()
        this.projections.set(sessionId, { stop, turn: projection, cursor: after })
      }
      if (epoch !== this.identityEpoch) throw new Error('Desktop account changed during preparation')
      if (signal.aborted) {
        this.stopCredentialLease(sessionId)
        if (taskTrackingStarted) this.taskChanges?.discard(sessionId, messageId)
        await this.settleCancelledTurn(sessionId, 'user_cancelled')
        return { accepted: false, messageId }
      }
      dispatch()
      const accepted = await this.api.request<{ accepted: boolean; messageId: string }>(`/v1/runtimes/${runtime.runtimeId}/sessions/${encodeURIComponent(sessionId)}/send`, {
        method: 'POST',
        body: {
          mode: 'prompt',
          ...(projection ? steeringBinding(messageId, localFiles.reduce((total, file) => total + file.size, 0)) : {}),
          content: [{ type: 'text', data: { text: prepared.text } }, ...prepared.images],
          ...(selectedSkillId ? { turnContext: { selected_skill_id: selectedSkillId } } : {}),
          temporalContext: captureTemporalContext(this.timezone()),
          ...policy,
        },
      })
      this.assertCurrentIdentity(epoch)
      if (!accepted.accepted) throw new Error('Code task was not accepted')
      return { accepted: accepted.accepted, messageId }
    } catch (error) {
      if (taskTrackingStarted) this.taskChanges?.discard(sessionId, messageId)
      if (epoch === this.identityEpoch && projection && this.projections.get(sessionId)?.turn === projection) {
        this.stopCredentialLease(sessionId)
        void projection.fail(String(error), after + 1).catch(() => undefined)
        await persistTerminal(this.projections, sessionId, projection, () => {})
      } else if (!this.bindings && epoch === this.identityEpoch) this.stopCredentialLease(sessionId)
      throw error
    }
  }

  recover(input: RecoveryRequest) {
    const epoch = this.identityEpoch
    return recoverDesktopTurn(input, {
      api: this.api, bindings: this.bindings, native: false, projections: this.projections,
      valid: id => epoch === this.identityEpoch && !this.pendingTurns.preparing(id),
      release: id => this.stopCredentialLease(id),
      subscribe: (...args) => this.openProjectedStream(...args),
    })
  }

  async cancel(sessionId: string, cause = 'user_cancelled', expected?: string): Promise<DshTurnCancelResult> {
    if (!expected && await this.pendingTurns.cancel(sessionId)) {
      return { accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: false }
    }
    const epoch = this.identityEpoch
    const active = this.projections.get(sessionId)
    if (expected && active?.turn.messageId !== expected) {
      const conversationId = this.sessions.get(sessionId)?.conversationId
      if (active || !conversationId || !await this.recover({ conversationId, messageId: expected, stop: true })) {
        throw new Error('Desktop turn changed before cancellation')
      }
      return { accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: false }
    }
    const current = () => epoch === this.identityEpoch && this.projections.get(sessionId) === active
    await this.assertSessionAccess(sessionId)
    const bound = this.requireSession(sessionId)
    const result = await cancelTrackedTurn(this.api, bound.runtimeId, sessionId, cause, current, active?.turn,
      () => this.settleCancelledTurn(sessionId, cause))
    if (!current() || !result.accepted) return result
    if (result.turn_pending || result.jobs_pending) {
      // Only standalone, unbound runtimes can use the legacy single-session restart.
      if (!this.bindings && result.turn_pending && this.sessions.size === 1) {
        await this.recoverStuckTurns()
        return { ...settled(), runtime_recovered: true }
      }
      return result
    }
    if (!active) await this.settleCancelledTurn(sessionId, cause)
    return result
  }

  async events(sessionId: string, after = -1): Promise<unknown[]> {
    await this.assertSessionAccess(sessionId)
    const bound = this.requireSession(sessionId)
    const result = await this.api.request<{ events: unknown[] }>(
      `/v1/runtimes/${bound.runtimeId}/sessions/${encodeURIComponent(sessionId)}/events?after=${after}`,
    )
    return result.events
  }

  async presentedFile(sessionId: string, artifactId: string, filename?: string): Promise<string> {
    const epoch = this.identityEpoch
    const bound = this.sessions.get(sessionId)
    const live = bound
      ? await Promise.all([this.workspaceRoot(sessionId), this.events(sessionId)]).catch(() => null)
      : null
    const file = live?.[1].length
      ? await resolvePresentedFile(live[0], live[1] as DshNativeEvent[], artifactId, filename)
      : await historicalPresentedFile(
          this.launcher.storageRoot, this.bindings, sessionId, artifactId, filename, 'code', this.catalog,
        )
    if (epoch !== this.identityEpoch) throw new Error('ARTIFACT_DENIED')
    return file
  }

  subscribe(sessionId: string, after: number, listener: (event: DshExecutionEvent) => void): () => void {
    const bound = this.requireSession(sessionId)
    const controller = new AbortController()
    const projector = new NativeTurnProjection(sessionId)
    void followDesktopEvents(this.api, bound.runtimeId, sessionId, after,
      (native: DshNativeEvent) => {
        for (const projected of projector.accept(native)) listener(projected)
      },
      controller.signal, { rendererRetryMs: 30_000 },
    ).catch(error => {
      if (!controller.signal.aborted) console.error('[desktop] DSH event stream failed', { sessionId, error })
    })
    return () => controller.abort()
  }

  async pendingApprovals(sessionId: string): Promise<DshPendingApproval[]> {
    await this.assertSessionAccess(sessionId)
    const bound = this.requireSession(sessionId)
    const result = await this.api.request<{ approvals: Array<{
      approvalId: string; sessionId: string; toolName: string; callId: string; reason: string; createdAt: number
    }> }>(`/v1/runtimes/${bound.runtimeId}/sessions/${encodeURIComponent(sessionId)}/approvals`)
    return result.approvals.map(item => ({
      approval_id: item.approvalId, session_id: item.sessionId, tool_name: item.toolName,
      call_id: item.callId, reason: item.reason, created_at: item.createdAt,
    }))
  }

  async inspect(sessionId: string): Promise<DshWorkspaceInspection> {
    return await inspectWorkspace(await this.workspaceRoot(sessionId))
  }

  async inspectSummary(sessionId: string) {
    return await inspectWorkspaceSummary(await this.workspaceRoot(sessionId))
  }

  async listDirectory(sessionId: string, path = '') {
    return await listWorkspaceDirectory(await this.workspaceRoot(sessionId), path)
  }

  async previewFile(sessionId: string, path: string) {
    return await previewWorkspaceFile(await this.workspaceRoot(sessionId), path)
  }

  async fileDiff(sessionId: string, path: string) {
    return await inspectWorkspaceFileDiff(await this.workspaceRoot(sessionId), path)
  }

  async commitChanges(sessionId: string, message: string, push = false, branchName?: string, paths?: string[]) {
    await this.bindings?.assertCodeAccess()
    const root = await this.workspaceRoot(sessionId)
    const result = await this.gitCommits.commitAll(root, message, push, branchName, paths)
    await this.bindings?.updateGitState(sessionId, result.branch, result.commit_hash)
    return result
  }

  async pushChanges(sessionId: string, expectedCommitHash?: string) {
    await this.bindings?.assertCodeAccess()
    return await this.gitCommits.push(await this.workspaceRoot(sessionId), expectedCommitHash)
  }

  async latestTaskChanges(sessionId: string) {
    if (!this.taskChanges) return null
    return await this.taskChanges.latest(sessionId, await this.workspaceRoot(sessionId))
  }

  private async reviewRoot(sessionId: string) {
    if (this.sessions.has(sessionId)) return this.workspaceRoot(sessionId)
    const epoch = this.identityEpoch
    const id = this.reviewConversations.get(sessionId)
    const binding = id && await this.bindings?.resolve(id)
    this.assertCurrentIdentity(epoch)
    if (!binding || binding.preset_id !== 'code' || binding.kernel_session_id !== sessionId ||
        binding.conversation_id !== id || !this.catalog) throw new Error('Project session unavailable')
    const root = binding.worktree
      ? await this.catalog.worktree('desktop:' + createHash('sha256').update(
        await this.deviceIdentity.get() + ':' + binding.profile_version).digest('hex'), binding.dsh_workspace_id)
      : (await this.catalog.require(binding.source_workspace_id)).path
    this.assertCurrentIdentity(epoch)
    return root
  }

  async undoTaskChanges(sessionId: string, taskId: string) {
    if (!this.taskChanges) throw new Error('Task change tracking is unavailable')
    await this.bindings?.assertCodeAccess()
    return await this.taskChanges.undo(sessionId, taskId, await this.reviewRoot(sessionId))
  }

  async taskFileDiff(sessionId: string, taskId: string, path: string) {
    if (!this.taskChanges) throw new Error('Task change tracking is unavailable')
    return await this.taskChanges.fileDiff(sessionId, taskId, path, await this.reviewRoot(sessionId))
  }

  async workspaceRoot(sessionId: string): Promise<string> {
    const epoch = this.identityEpoch
    await this.assertSessionAccess(sessionId)
    const bound = this.requireSession(sessionId)
    const result = await this.api.request<{ workspaces: NativeWorkspace[] }>(`/v1/runtimes/${bound.runtimeId}/workspaces`)
    this.assertCurrentIdentity(epoch)
    const workspace = result.workspaces.find(item => item.workspaceId === bound.workspaceId)
    if (!workspace || workspace.status !== 'ok') throw new Error('Code Session Workspace is unavailable')
    return workspace.path
  }

  private async restoreWorktree(runtimeId: string, isolation: string, id: string) {
    const path = await this.catalog!.worktree(isolation, id)
    const url = '/v1/runtimes/' + runtimeId + '/workspaces'
    const { workspaces } = await this.api.request<{ workspaces: NativeWorkspace[] }>(url)
    const row = workspaces.find(item => item.path === path) ??
      await this.api.request<NativeWorkspace>(url, { method: 'POST', body: { path } })
    if (row.path !== path || row.status !== 'ok') throw new Error('Worktree unavailable')
    return row.workspaceId
  }

  private async resolveProject(runtimeId: string, id: string): Promise<NativeWorkspace> {
    const row = await this.catalog!.require(id)
    const url = '/v1/runtimes/' + runtimeId + '/workspaces'
    const { workspaces } = await this.api.request<{ workspaces: NativeWorkspace[] }>(url)
    const source = workspaces.find(item => item.path === row.path && item.status === 'ok')
      ?? await this.api.request<NativeWorkspace>(url, { method: 'POST', body: { path: row.path, title: row.title } })
    if (source.status !== 'ok' || source.path !== row.path) throw new Error('Project folder unavailable')
    return source
  }

  private async sourceWorkspace(workspaceId: string, modelId?: string): Promise<NativeWorkspace> {
    if (this.catalog) {
      const row = await this.catalog.require(workspaceId)
      return { workspaceId, path: row.path, title: row.title, status: 'ok', sessionIds: [],
        createdAt: row.created_at, updatedAt: row.updated_at }
    }
    const runtime = await this.ensureRuntime(modelId)
    return await this.findSourceWorkspace(runtime.runtimeId, workspaceId)
  }

  private async findSourceWorkspace(runtimeId: string, workspaceId: string): Promise<NativeWorkspace> {
    const result = await this.api.request<{ workspaces: NativeWorkspace[] }>(`/v1/runtimes/${runtimeId}/workspaces`)
    const workspace = result.workspaces.find(item => item.workspaceId === workspaceId)
    if (!workspace || workspace.status !== 'ok') throw new Error('source Workspace is unavailable')
    if (this.worktrees && await this.worktrees.managesPath(workspace.path)) {
      throw new Error('managed Worktrees cannot be selected as source projects')
    }
    return workspace
  }

  private publicBranchSnapshot(snapshot: Awaited<ReturnType<GitBranchService['inspect']>>): DshGitBranchSnapshot {
    return {
      current_branch: snapshot.currentBranch,
      head_commit: snapshot.headCommit,
      detached: snapshot.detached,
      dirty: snapshot.dirty,
      branches: snapshot.branches.map(item => ({
        name: item.name, full_ref: item.fullRef, kind: item.kind, commit: item.commit, current: item.current,
      })),
    }
  }

  async decideApproval(
    sessionId: string, approvalId: string, decision: 'approved' | 'rejected', grantScope: 'once' | 'session',
  ): Promise<{ decided: boolean }> {
    await this.assertSessionAccess(sessionId)
    const bound = this.requireSession(sessionId)
    return await this.api.request(
      `/v1/runtimes/${bound.runtimeId}/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(approvalId)}/decision`,
      { method: 'POST', body: { outcome: decision === 'approved' ? 'allowed-once' : 'rejected', grantScope } },
    )
  }

  async pendingQuestions(sessionId: string): Promise<Array<{ id: string; sessionId: string; questions: unknown[]; createdAt: number }>> {
    await this.assertSessionAccess(sessionId)
    const bound = this.requireSession(sessionId)
    const result = await this.api.request<{ questions: Array<{ id: string; sessionId: string; questions: unknown[]; createdAt: number }> }>(
      `/v1/runtimes/${bound.runtimeId}/sessions/${encodeURIComponent(sessionId)}/questions`,
    )
    return result.questions
  }

  async answerQuestion(sessionId: string, questionId: string, answers: Array<{ id: string; selected: string[]; custom?: string }>): Promise<{ answered: boolean }> {
    await this.assertSessionAccess(sessionId)
    const bound = this.requireSession(sessionId)
    const messageId = this.projections.get(sessionId)?.turn.messageId
    if (this.bindings && !messageId) throw new Error('Code question has no active turn identity')
    const pending = await this.pendingQuestions(sessionId)
    const question = pending.find(item => item.id === questionId)
    const receipt = await this.api.request<{ answered: boolean; questions: Array<Record<string, unknown>>; answers: typeof answers }>(
      `/v1/runtimes/${bound.runtimeId}/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}/answer`,
      { method: 'POST', body: { answers } },
    )
    if (!receipt.answered) throw new Error('Code question was not accepted')
    const questions = Array.isArray(receipt.questions) ? receipt.questions : question?.questions as Array<Record<string, unknown>> | undefined
    if (!questions?.length) throw new Error('Code question snapshot is unavailable')
    if (this.bindings) {
      await this.bindings.recordQuestionAnswer(sessionId, messageId!, questionId, questions, receipt.answers || answers)
    }
    return { answered: true }
  }

  private requireSession(sessionId: string) {
    const bound = this.sessions.get(sessionId)
    if (!bound) throw new Error('Code Session is not attached to this desktop Runtime')
    return bound
  }

  private openProjectedStream(
    runtimeId: string, sessionId: string, after: number, projection: DesktopTurnProjection,
  ): () => void {
    const epoch = this.identityEpoch
    let failure = ''
    let fileCheckOffered = false
    const boundSession = this.sessions.get(sessionId)
    const controller = new AbortController()
    const projector = new NativeTurnProjection(sessionId)
    void followDesktopEvents(this.api, runtimeId, sessionId, after,
      (native: DshNativeEvent) => {
        const active = this.projections.get(sessionId)
        if (active?.turn === projection) active.cursor = Math.max(active.cursor, native.cursor)
        if (native.nativeType === 'tool/result' && active?.turn === projection) this.taskChanges?.recordResult(sessionId, native.data)
        if (this.offerRepair) failure = sandboxFailure(native) || failure
        if (!failure && !fileCheckOffered && boundSession && this.offerRepair?.fileDenied && active?.turn === projection && shellAccessDenied(native)) {
          fileCheckOffered = true
          void this.offerRepair.fileDenied(async () => {
            this.assertCurrentIdentity(epoch)
            if (this.sessions.get(sessionId) !== boundSession) throw new Error('Session changed')
            return this.workspaceRoot(sessionId)
          }).catch(() => console.warn('[desktop-code] file access check unavailable'))
        }
        for (const event of projector.accept(native)) {
          projection.accept(event)
          if (['run.completed', 'run.failed', 'run.cancelled'].includes(event.type)) {
            if (failure && this.offerRepair && active?.turn === projection && event.type !== 'run.cancelled') {
              void this.offerRepair(async () => {
                this.assertCurrentIdentity(epoch)
                return this.workspaceRoot(sessionId)
              }, failure).catch(() => console.warn('[desktop-code] workspace permission check unavailable'))
              failure = ''
            }
            void persistTerminal(this.projections, sessionId, projection, () => this.stopCredentialLease(sessionId))
          }
        }
      },
      controller.signal,
    ).catch(error => {
      const active = this.projections.get(sessionId)
      if (active?.turn === projection) active.disconnected = true
      console.warn('[desktop] history stream interrupted', { sessionId, error })
    })
    return () => controller.abort()
  }

  private async recoverStuckTurns(): Promise<void> {
    for (const sessionId of this.credentialLeases.keys()) this.stopCredentialLease(sessionId)
    this.preparations.clear()
    this.active.clear()
    await recoverStuckDesktopTurns({
      sessions: this.sessions,
      projections: this.projections,
      restartRuntime: () => this.launcher.restart(),
      resolveRuntime: (modelId, profileVersion) => this.ensureRuntime(modelId, undefined, profileVersion),
      resume: (runtimeId, sessionId) => this.api.request(
        `/v1/runtimes/${runtimeId}/sessions/${encodeURIComponent(sessionId)}/resume`,
        { method: 'POST', body: {} },
      ),
      rebind: this.bindings === undefined
        ? undefined
        : (conversationId, runtimeId, profileVersion) => this.bindings!.rebindRuntime(conversationId, runtimeId, profileVersion),
      finishCancelled: this.bindings === undefined
        ? undefined
        : sessionId => this.bindings!.cancelTurn(sessionId, 'runtime_recovered_after_stuck_cancel'),
    })
  }

  private async settleCancelledTurn(sessionId: string, reason: string): Promise<void> {
    this.stopCredentialLease(sessionId)
    const projection = this.projections.get(sessionId)
    if (!projection) {
      if (this.bindings) throw new Error('Desktop turn identity is unavailable')
      return
    }
    await projection.turn.cancel(reason, projection.cursor + 1)
    if (this.projections.get(sessionId) === projection) {
      projection.stop()
      this.projections.delete(sessionId)
    }
  }

  private async refreshCredentials(runtimeId: string, profile: DesktopRuntimeProfile): Promise<void> {
    const model = profile.model_profile
    if (!model.gatewayUrl || !model.accessToken) throw new Error('desktop Runtime Profile has no model credential')
    await this.api.request(`/v1/runtimes/${runtimeId}/model-credential`, {
      method: 'PUT', body: { gatewayUrl: model.gatewayUrl, accessToken: model.accessToken },
    })
    if (model.toolProfile?.accessToken) {
      await this.api.request(`/v1/runtimes/${runtimeId}/tool-credential`, {
        method: 'PUT', body: { accessToken: model.toolProfile.accessToken },
      })
    }
    const active = this.active.get(profile.profile_version)
    if (active?.runtimeId === runtimeId) active.verifiedAt = Date.now()
  }

  private stopCredentialLease(sessionId: string): void {
    this.credentialLeases.get(sessionId)?.stop()
    this.credentialLeases.delete(sessionId)
  }

  private async ensureRuntime(modelId?: string, trace?: WorkspaceSelectionTrace, profileVersion?: string) {
    const epoch = this.identityEpoch
    trace?.('runtime-starting')
    await startWorkspaceRuntime(this.launcher, trace)
    trace?.('runtime-ready')
    const connection = this.launcher.connection()
    if (!connection) throw new Error('local DSH Runtime did not become ready')
    trace?.('profile-requesting')
    const profile = await this.prepareProfileCoalesced(epoch, modelId, profileVersion)
    this.assertCurrentIdentity(epoch)
    trace?.('profile-ready')
    const cached = this.active.get(profile.profile_version)
    if (cached?.generation === connection.generation && Date.now() - cached.verifiedAt < 60_000) {
      const refreshed = { ...cached, profile }
      this.active.set(profile.profile_version, refreshed)
      return refreshed
    }
    const pendingKey = `${connection.generation}:${profile.profile_version}`
    const pending = this.pendingRuntimes.get(pendingKey)
    if (pending) {
      const runtime = await pending
      this.assertCurrentIdentity(epoch)
      return { ...runtime, profile }
    }
    trace?.('runtime-profile-binding')
    const operation = this.createRuntimeForProfile(connection.generation, profile)
    this.pendingRuntimes.set(pendingKey, operation)
    try {
      const runtime = await operation
      this.assertCurrentIdentity(epoch)
      trace?.('runtime-profile-bound')
      return runtime
    } finally {
      if (this.pendingRuntimes.get(pendingKey) === operation) this.pendingRuntimes.delete(pendingKey)
    }
  }

  private async createRuntimeForProfile(generation: number, profile: DesktopRuntimeProfile) {
    const epoch = this.identityEpoch
    const deviceId = await this.deviceIdentity.get()
    const isolationKey = `desktop:${createHash('sha256').update(`${deviceId}:${profile.profile_version}`).digest('hex')}`
    const found = await this.api.request<{ runtime: NativeRuntime | null }>(
      `/v1/runtimes?isolationKey=${encodeURIComponent(isolationKey)}`,
    )
    let native = found.runtime
    if (!native) {
      try {
        native = await this.api.request<NativeRuntime>('/v1/runtimes', {
          timeoutMs: RUNTIME_CREATION_TIMEOUT_MS,
          method: 'POST', body: { isolationKey, desktopTenantId: profile.tenant_id, profileVersion: profile.profile_version, modelProfile: profile.model_profile },
        })
      } catch (error) {
        throw explainRuntimeProfileError(error)
      }
    }
    this.assertCurrentIdentity(epoch)
    if (native.profileVersion !== profile.profile_version) throw new Error('local Runtime is bound to another immutable profile')
    const result = { generation, runtimeId: native.runtimeId, profile, verifiedAt: Date.now() }
    this.active.set(profile.profile_version, result)
    return result
  }

  private findReusableRuntime(modelId?: string) {
    const connection = this.launcher.connection()
    if (!connection) return null
    for (const entry of [...this.active.values()].reverse()) {
      if (entry.generation !== connection.generation || Date.now() - entry.verifiedAt >= 60_000) continue
      if (!modelId || entry.profile.model_instance_id === modelId) return entry
    }
    return null
  }

  private async prepareProfileCoalesced(
    epoch: number,
    modelId?: string,
    profileVersion?: string,
  ): Promise<DesktopRuntimeProfile> {
    const key = `${epoch}:${modelId || ''}:${profileVersion || ''}`
    const existing = this.pendingProfiles.get(key)
    if (existing) return await existing
    const op = this.profiles.prepare(modelId, profileVersion, true)
    this.pendingProfiles.set(key, op)
    try {
      return await op
    } finally {
      if (this.pendingProfiles.get(key) === op) this.pendingProfiles.delete(key)
    }
  }
}
