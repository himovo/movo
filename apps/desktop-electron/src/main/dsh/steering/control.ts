import type { DesktopSteering, SteeringReceipt } from '../../../shared/steering'
import type { DesktopBindingClient } from '../desktop_binding_client'
import type { ActiveProjection } from '../desktop_turn_control'
import type { DshRuntimeApiClient } from '../runtime_api_client'
import { validateCodeAttachments } from '../code_attachments'

type Binding = {
  runtimeId: string
  conversationId?: string
  workspaceId?: string
  sandboxDir?: string
}
type State = { epoch: number; bound?: Binding; active?: ActiveProjection }
type Admission = Pick<DesktopBindingClient, 'admitSteering'>

function enabled() {
  return process.env.MOVO_DSH_STEERING === '1' && process.env.MOVO_DSH_STEERING_DESKTOP !== '0'
}

export function steeringBinding(messageId: string, bytes = 0) {
  return enabled() ? { steering: { run_id: messageId, generation: messageId, initial_bytes: bytes } } : {}
}

const id = (value: unknown): value is string =>
  typeof value === 'string' && value !== '.' && value !== '..' && /^[A-Za-z0-9_.:-]{1,200}$/.test(value)

function encodeFiles(attachments: DesktopSteering['attachments'] = []) {
  validateCodeAttachments(attachments)
  return attachments.map(({name, mediaType, relativePath, data}) => {
    if (!data.byteLength || typeof mediaType !== 'string' || /[\\/:\x00-\x1f]/.test(name)
      || name === '.' || name === '..' || name.length > 255) throw new Error('Invalid file name or content')
    if (relativePath && (typeof relativePath !== 'string' || /[\\:\x00-\x1f]/.test(relativePath)
      || relativePath.split('/').some(p => !p || p === '.' || p === '..')
      || relativePath.split('/').at(-1) !== name)) throw new Error('Invalid relative path')
    return { filename: name, content_type: mediaType || 'application/octet-stream',
      data: Buffer.from(data).toString('base64'), ...(relativePath ? { relative_path: relativePath } : {}) }
  })
}

// A steering operation only uses the existing bound runtime. Never prepare a
// profile, attach a session, or create another event consumer from this path.
export class DesktopSteeringControl {
  constructor(
    private readonly api: Pick<DshRuntimeApiClient, 'request'>,
    private readonly bindings: Admission | undefined,
    private readonly state: (session: string) => State,
  ) {}

  private target(session: string, run: string, settling = false) {
    const { epoch, bound, active } = this.state(session)
    if ((!enabled() && !settling) || !this.bindings || !id(session) || !id(run) || !bound?.conversationId ||
        !bound.runtimeId || !(bound.workspaceId || bound.sandboxDir) || !active ||
        active.turn.messageId !== run) throw new Error('turn_not_steerable')
    const workspace = bound.workspaceId ?? bound.sandboxDir
    const runtime = bound.runtimeId
    const conversation = bound.conversationId
    const check = () => {
      const now = this.state(session)
      if ((!enabled() && !settling) || now.epoch !== epoch || now.bound !== bound || now.active !== active ||
          bound.runtimeId !== runtime || bound.conversationId !== conversation ||
          (bound.workspaceId ?? bound.sandboxDir) !== workspace ||
          active.turn.messageId !== run || active.turn.ended || active.turn.held ||
          active.turn.revoked || active.disconnected) throw new Error('turn_not_steerable')
    }
    check()
    return { check, bindings: this.bindings,
      path: '/v1/runtimes/' + encodeURIComponent(runtime) + '/sessions/' + encodeURIComponent(session) + '/steering' }
  }

  async available(session?: string, run?: string) {
    if (!session && !run) return enabled() && !!this.bindings
    if (!session || !run) return false
    try {
      const { check, path, bindings } = this.target(session, run)
      await bindings.admitSteering(session, { run_id: run, method: 'GET' })
      check()
      const result = await this.api.request<{ enabled: boolean }>(path + '?run_id=' + encodeURIComponent(run))
      check()
      return result.enabled === true
    } catch { return false }
  }

  async execute(session: string, input: DesktopSteering): Promise<SteeringReceipt> {
    const { method, run_id, generation, request_id, steering_id, expected_revision, approval_action_id } = input
    const edit = method === 'DELETE' || method === 'PATCH'
    const mutation = method === 'POST' || method === 'PATCH'
    if ((!edit && !mutation && method !== 'GET') || !id(request_id) || generation !== run_id ||
        (edit && (!id(steering_id) || !Number.isSafeInteger(expected_revision) || Number(expected_revision) < 1)) ||
        (approval_action_id !== undefined && (!mutation || !id(approval_action_id))) ||
        (input.replaces && (!Array.isArray(input.replaces) || !input.replaces.every(id))) ||
        (input.text !== undefined && typeof input.text !== 'string')) throw new Error('invalid_steering_request')
    const { check, bindings, path } = this.target(session, run_id, !mutation)
    const has_files = mutation && !!input.attachments?.length
    if ((has_files && process.env.MOVO_DSH_STEERING_FILES === '0') ||
        (approval_action_id && process.env.MOVO_DSH_STEERING_APPROVAL === '0'))
      throw new Error('steering_capability_disabled')
    const files = mutation ? encodeFiles(input.attachments) : []
    const text = mutation ? input.text || '' : ''
    const knowledge_references = mutation ? input.knowledge_references : undefined
    const { prompt_suffix, references, claim_references } = await bindings.admitSteering(session, {
      method, run_id, text, knowledge_references, has_files, approval_action_id,
    })
    check()
    if (knowledge_references?.length && (!Array.isArray(claim_references) ||
        knowledge_references.length !== claim_references.length)) throw new Error('invalid_reference_admission')
    const result = method === 'GET'
      ? await this.api.request<SteeringReceipt>(path + '?' + new URLSearchParams({ run_id, request_id }))
      : await this.api.request<SteeringReceipt>(path + (edit ? '/' + encodeURIComponent(steering_id!) : ''), {
        method, body: {
          request_id, run_id, generation,
          ...(edit ? { expected_revision } : {}),
          ...(mutation ? { text, files, prompt_suffix, references, claim_references, replaces: input.replaces, approval_action_id } : {}),
        },
      })
    // A successful operation can cause immediate turn completion.
    return result
  }
}
