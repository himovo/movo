import { authenticatedHeaders } from '../../../api/authHeaders'
import type { Job, Operation, VideoModel } from './videos'

export function editingModels(models: VideoModel[], source: Job) {
  const eligible = models.filter(m => m.video?.operations?.length)
  return eligible.sort((a,b) => Number(b.id === source.model_id) - Number(a.id === source.model_id))
}

export async function submitEdit(source: Job, model: VideoModel, operation: Operation, prompt: string, requestId: string) {
  if (!model.video.operations?.includes(operation)) throw new Error('failed')
  const response = await fetch('/askai-api/api/videos/' + encodeURIComponent(source.id) + '/edit', {
    method: 'POST',
    headers: { ...authenticatedHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model_id: model.id, operation, prompt: prompt.trim(), request_id: requestId }),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    if (error.detail === 'input_duration') throw new Error('inputDuration')
    throw new Error(response.status >= 500 ? 'probe' : 'failed')
  }
  return (await response.json()).id as string
}
