import { createApiClient } from '../../api/client'
import { relativePath } from '../../components/chat/attachments/files'
import { uploadAttachments } from '../../composables/uploadAttachments'
import { desktopSteering } from '../../platform/steering'
import type { Change, Draft, Receipt, SteeringTarget } from './contract'

const client = createApiClient({ baseURL: '/askai-api/api', timeout: 30000 })
const path = (t: SteeringTarget) => '/chat/messages/' + encodeURIComponent(t.run) + '/steering'
const headers = (t: SteeringTarget) => ({ Authorization: 'Bearer ' + t.token })

export async function available(t: SteeringTarget) {
  if (t.desktop) return await desktopSteering(t.desktop.native)?.steeringEnabled?.(t.desktop.kernel, t.run)
    ? { files: true, approval: true } : false
  if (!t.token) return false
  const { data } = await client.get(path(t), { params: { session_id: t.session }, headers: headers(t) })
  if (data.enabled === false && !data.generation) return null
  return data.enabled === true && data.generation === t.run
    ? { files: data.files_enabled !== false, approval: data.approval_enabled !== false } : false
}

export async function lookup(t: SteeringTarget, request_id: string): Promise<Receipt> {
  if (t.desktop) return desktopSteering(t.desktop.native)!.steer(t.desktop.kernel, {
    method: 'GET', run_id: t.run, generation: t.run, request_id,
  })
  return (await client.get(path(t), { params: { session_id: t.session, request_id }, headers: headers(t) })).data
}

export async function submit(t: SteeringTarget, change: Change, draft: Draft, cancelled: () => boolean): Promise<Receipt> {
  const { method, steering_id, ...params } = change
  const common = {
    ...params, run_id: t.run, generation: t.run, text: draft.text,
    knowledge_references: JSON.parse(JSON.stringify(draft.references)),
  }
  let sent = false
  try {
    if (t.desktop) {
      const attachments = await Promise.all([...draft.images, ...draft.documents.map(d => d.file)].map(async f => ({
        name: f.name, relativePath: relativePath(f), data: new Uint8Array(await f.arrayBuffer()), mediaType: f.type,
      })))
      if (cancelled()) throw new Error('stale_turn')
      sent = true
      return await desktopSteering(t.desktop.native)!.steer(t.desktop.kernel, { ...common, method, steering_id, attachments })
    }
    const files = await uploadAttachments(t.user, draft.images, draft.documents, t.token, cancelled)
    if (cancelled()) throw new Error('stale_turn')
    sent = true
    const url = path(t) + (steering_id ? '/' + encodeURIComponent(steering_id) : '')
    return (await client.request({ url, method, headers: headers(t), data: { ...common, ...files, session_id: t.session } })).data
  } catch (error: any) {
    if (!sent || (error.response && error.response.status < 500)) throw error
    try { return await lookup(t, change.request_id) } catch {
      if (t.desktop && /claimed|rejected|invalid|conflict|queue_full|limit|turn_not_running/i.test(error.message)) throw error
      throw new Error('unknown')
    }
  }
}
