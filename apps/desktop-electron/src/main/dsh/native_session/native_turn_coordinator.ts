import { BrowserRevealGate } from './browser_reveal_gate'
import type { DshExecutionEvent, DshNativeEvent, DshPendingApproval } from '../../../shared/contracts'
import type { DesktopBindingClient } from '../desktop_binding_client'
import { DesktopCredentialLease } from '../desktop_credential_lease'
import { DesktopTurnProjection } from '../desktop_turn_projection'
import { NativeTurnProjection } from '../native_turn_projection'
import { resolvePresentedFile } from '../presented_file_access'
import type { DshRuntimeApiClient } from '../runtime_api_client'

export class NativeTurnCoordinator {
  private readonly projections = new Map<string, { stop: () => void; turn: DesktopTurnProjection; cursor: number }>()
  private readonly browserReveals = new BrowserRevealGate()
  private readonly liveTurnAfter = new Map<string, number>()
  private readonly leases = new Map<string, DesktopCredentialLease>()

  constructor(
    private readonly api: DshRuntimeApiClient,
    private readonly turnBindings?: DesktopBindingClient,
    private readonly onBrowserActivity?: (kernelSessionId: string, conversationId?: string) => void,
    private readonly onNativeEvent?: (kernelSessionId: string, native: DshNativeEvent, isLive: boolean) => void,
  ) {}

  clear(): void {
    this.browserReveals.clear()
    this.liveTurnAfter.clear()
    for (const lease of this.leases.values()) lease.stop()
    this.leases.clear()
    for (const item of this.projections.values()) item.stop()
    this.projections.clear()
  }

  startLease(sessionId: string, refresh: () => Promise<void>, intervalMs = 240_000): void {
    this.stopLease(sessionId)
    const lease = new DesktopCredentialLease(refresh, intervalMs)
    this.leases.set(sessionId, lease)
    lease.start()
  }

  stopLease(sessionId: string): void {
    this.leases.get(sessionId)?.stop()
    this.leases.delete(sessionId)
  }

  async beginProjectedTurn(params: {
    runtimeId: string
    sessionId: string
    conversationId?: string
    messageId: string
    text: string
    reasoningLevel?: string
    after: number
    onRoleRevoked: () => Promise<void>
  }): Promise<DesktopTurnProjection | null> {
    this.browserReveals.begin(params.sessionId, params.after)
    this.liveTurnAfter.set(params.sessionId, params.after)
    if (!this.turnBindings || !params.conversationId) return null
    await this.turnBindings.startTurn(params.sessionId, params.messageId, params.text, params.reasoningLevel)
    const projection = new DesktopTurnProjection(
      this.turnBindings,
      params.sessionId,
      params.messageId,
      params.onRoleRevoked,
    )
    const stop = this.openProjectionStream(
      params.runtimeId,
      params.sessionId,
      params.conversationId,
      params.after,
      projection,
    )
    this.projections.get(params.sessionId)?.stop()
    this.projections.set(params.sessionId, { stop, turn: projection, cursor: params.after })
    return projection
  }

  async failTurn(sessionId: string, projection: DesktopTurnProjection | null, reason: string, seq: number): Promise<void> {
    this.browserReveals.end(sessionId)
    this.liveTurnAfter.delete(sessionId)
    this.stopLease(sessionId)
    await projection?.fail(reason, seq)
    this.projections.get(sessionId)?.stop()
    this.projections.delete(sessionId)
  }

  async settleCancel(sessionId: string, conversationId: string | undefined, cause: string): Promise<void> {
    this.browserReveals.end(sessionId)
    this.liveTurnAfter.delete(sessionId)
    this.stopLease(sessionId)
    const active = this.projections.get(sessionId)
    if (active) {
      active.stop()
      await active.turn.cancel(cause, active.cursor + 1)
      this.projections.delete(sessionId)
    } else if (conversationId) {
      await this.turnBindings?.cancelTurn(sessionId, cause)
    }
  }

  subscribeRendererStream(
    runtimeId: string,
    sessionId: string,
    conversationId: string | undefined,
    after: number,
    listener: (event: DshExecutionEvent) => void,
  ): () => void {
    const controller = new AbortController()
    const projector = new NativeTurnProjection(sessionId)
    void this.api.streamNdjson(
      `/v1/runtimes/${runtimeId}/sessions/${encodeURIComponent(sessionId)}/event-stream?after=${after}`,
      (native: DshNativeEvent) => {
        this.dispatchNativeEvent(sessionId, native)
        this.detectBrowserActivity(sessionId, conversationId, native)
        for (const projected of projector.accept(native)) listener(projected)
      },
      controller.signal,
    ).catch(() => undefined)
    return () => controller.abort()
  }

  async fetchApprovals(runtimeId: string, sessionId: string): Promise<DshPendingApproval[]> {
    const result = await this.api.request<{ approvals: Array<Record<string, any>> }>(
      `/v1/runtimes/${runtimeId}/sessions/${encodeURIComponent(sessionId)}/approvals`,
    )
    return result.approvals.map((item) => ({
      approval_id: String(item.approvalId),
      session_id: String(item.sessionId),
      tool_name: String(item.toolName),
      call_id: String(item.callId),
      reason: String(item.reason || ''),
      created_at: Number(item.createdAt || 0),
    }))
  }

  async submitApproval(
    runtimeId: string,
    sessionId: string,
    approvalId: string,
    decision: 'approved' | 'rejected',
    grantScope: 'once' | 'session',
  ): Promise<unknown> {
    const outcome = decision === 'approved' ? 'allowed-once' : 'rejected'
    return await this.api.request(
      `/v1/runtimes/${runtimeId}/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(approvalId)}/decision`,
      { method: 'POST', body: { outcome, grantScope } },
    )
  }

  async fetchQuestions(runtimeId: string, sessionId: string): Promise<unknown[]> {
    const result = await this.api.request<{ questions?: unknown[] }>(
      `/v1/runtimes/${runtimeId}/sessions/${encodeURIComponent(sessionId)}/questions`,
    )
    return Array.isArray(result?.questions) ? result.questions : []
  }

  async submitQuestionAnswer(
    runtimeId: string,
    sessionId: string,
    questionId: string,
    answers: Array<{ id: string; selected: string[]; custom?: string }>,
  ): Promise<unknown> {
    return await this.api.request(
      `/v1/runtimes/${runtimeId}/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}/answer`,
      { method: 'POST', body: { answers } },
    )
  }

  async resolveSessionArtifact(sandboxDir: string, events: unknown[], artifactId: string): Promise<string> {
    return await resolvePresentedFile(sandboxDir, events as DshNativeEvent[], artifactId)
  }

  private openProjectionStream(
    runtimeId: string,
    sessionId: string,
    conversationId: string | undefined,
    after: number,
    projection: DesktopTurnProjection,
  ): () => void {
    const controller = new AbortController()
    const projector = new NativeTurnProjection(sessionId)
    void this.api.streamNdjson(
      `/v1/runtimes/${runtimeId}/sessions/${encodeURIComponent(sessionId)}/event-stream?after=${after}`,
      (native: DshNativeEvent) => {
        this.dispatchNativeEvent(sessionId, native)
        this.detectBrowserActivity(sessionId, conversationId, native)
        const active = this.projections.get(sessionId)
        if (active?.turn === projection) active.cursor = Math.max(active.cursor, native.cursor)
        for (const event of projector.accept(native)) {
          projection.accept(event)
          if (['run.completed', 'run.failed', 'run.cancelled'].includes(event.type)) {
            this.stopLease(sessionId)
            void projection.flush(true).finally(() => {
              controller.abort()
              if (this.projections.get(sessionId)?.turn === projection) {
                this.projections.delete(sessionId)
              }
            })
          }
        }
      },
      controller.signal,
    ).catch(() => undefined)
    return () => controller.abort()
  }

  private dispatchNativeEvent(kernelSessionId: string, native: DshNativeEvent): void {
    const after = this.liveTurnAfter.get(kernelSessionId)
    const isLive = after !== undefined && native.cursor > after
    this.onNativeEvent?.(kernelSessionId, native, isLive)
    if (isLive && native.nativeType === 'turn/end') {
      this.liveTurnAfter.delete(kernelSessionId)
    }
  }

  private detectBrowserActivity(
    kernelSessionId: string,
    conversationId: string | undefined,
    native: DshNativeEvent,
  ): void {
    const toolName = String((native.data as Record<string, unknown>)?.name || '')
    if (this.browserReveals.consume(kernelSessionId, native.cursor, native.nativeType, toolName)) {
      this.onBrowserActivity?.(kernelSessionId, conversationId)
    }
  }
}
