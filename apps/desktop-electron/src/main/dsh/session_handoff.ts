import { createHash, randomUUID } from 'node:crypto'
import { DesktopPreparationChangedError, type DesktopBindingClient } from './desktop_binding_client'
import type { DesktopRuntimeProfile } from './desktop_profile_client'
import type { DshRuntimeApiClient } from './runtime_api_client'
import type { DshCodeSession } from '../../shared/contracts'
import type { DshNativeSession } from '../../shared/native_session_contracts'

export async function handoff<T extends DshCodeSession | DshNativeSession>(
  previous: T, runtime: { runtimeId: string; profile: DesktopRuntimeProfile },
  isolation: string, api: DshRuntimeApiClient, bindings: DesktopBindingClient,
  check: () => void, workspaceId?: string,
): Promise<T> {
  const native = previous.preset_id === 'askai-desktop-native'
  const id = 'dsh-' + (native ? 'native-' : 'code-') + randomUUID()
  const url = '/v1/runtimes/' + runtime.runtimeId + '/sessions'
  check()
  const created = await api.request<{ sessionId: string; presetId: string; workspaceId?: string }>(url, {
    method: 'POST', timeoutMs: 120000, body: {
      sessionId: id, presetId: previous.preset_id, workspaceId,
      seedRuntimeId: 'journal:' + createHash('sha256').update(isolation).digest('hex'),
      seedSessionId: previous.kernel_session_id,
    },
  })
  try {
    check()
    if (created.sessionId !== id || created.presetId !== previous.preset_id ||
        (workspaceId && created.workspaceId !== workspaceId)) throw new Error('Unexpected successor identity')
    const target = {
      ...previous, runtime_id: runtime.runtimeId, kernel_session_id: id,
      profile_version: runtime.profile.profile_version, model_instance_id: runtime.profile.model_instance_id,
      ...(workspaceId ? { dsh_workspace_id: workspaceId } : {}),
    }
    const result = await bindings.replace(target, workspaceId)
    return { ...target, binding_id: result.binding_id }
  } catch (error) {
    // A lost response may follow a committed replacement. Keep its durable journal.
    await api.request(url + '/' + id, { method: 'DELETE' }).catch(() => {})
    throw error
  }
}

// One conversation may change its binding only once at a time. Distinct
// model choices must never receive one another's preparation result.
export class SessionPreparations<T> {
  private readonly pending = new Map<string, { model?: string; prepare: boolean; result: Promise<T> }>()

  clear() { this.pending.clear() }

  async run(id: string, model: string | undefined, prepare: boolean, start: () => Promise<T>): Promise<T> {
    const current = this.pending.get(id)
    if (current) {
      if (current.model !== model || current.prepare !== prepare) throw new Error('Conversation is busy')
      return current.result
    }
    const result: Promise<T> = start().catch(error => {
      // Only an explicit pre-commit policy conflict is safe to retry. Never replay a turn.
      if (!prepare || !(error instanceof DesktopPreparationChangedError) ||
          this.pending.get(id)?.result !== result) throw error
      return start()
    })
    this.pending.set(id, { model, prepare, result })
    try { return await result } finally {
      if (this.pending.get(id)?.result === result) this.pending.delete(id)
    }
  }
}
