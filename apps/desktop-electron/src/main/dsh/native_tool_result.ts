export interface NativeToolImagePreview {
  media_type: string
  data_url?: string
  attachment_id?: string
  name?: string
}

type NativeResult = {
  text: string
  error: boolean
  artifacts: Record<string, unknown>[]
  images: NativeToolImagePreview[]
}

const MAX_INLINE_IMAGE_CHARS = 2_000_000

function textParts(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  return parts.filter(part => part?.type === 'text').map(part => String(part.text || '')).join('\n')
}

function imageParts(parts: unknown): NativeToolImagePreview[] {
  if (!Array.isArray(parts)) return []
  const previews: NativeToolImagePreview[] = []
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue
    if (part.type !== 'image') continue
    const mediaType = String(part.mediaType || part.mimeType || 'image/png')
    const rawData = typeof part.data === 'string' ? part.data : ''
    const attachmentId = typeof part.attachmentId === 'string'
      ? part.attachmentId
      : typeof part.id === 'string'
        ? part.id
        : undefined
    const dataUrl = rawData && rawData.length <= MAX_INLINE_IMAGE_CHARS
      ? (rawData.startsWith('data:') ? rawData : `data:${mediaType};base64,${rawData}`)
      : undefined
    if (dataUrl || attachmentId) {
      previews.push({
        media_type: mediaType,
        ...(dataUrl ? { data_url: dataUrl } : {}),
        ...(attachmentId ? { attachment_id: attachmentId } : {}),
        ...(typeof part.name === 'string' && part.name ? { name: part.name } : {}),
      })
    }
  }
  return previews
}

function resultValue(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch { return null }
}

function visibleArtifacts(value: Record<string, unknown> | null): Record<string, unknown>[] {
  if (!value) return []
  const candidates = [value.artifact, ...(Array.isArray(value.documents) ? value.documents : [])]
  const seen = new Set<string>()
  return candidates.filter((item): item is Record<string, unknown> => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false
    if (String(item.lifecycle || '').toLowerCase() === 'intermediate' || String(item.visibility || '').toLowerCase() === 'internal') return false
    const identity = String(item.object_path || item.url || item.filename || '')
    if (!identity || seen.has(identity)) return false
    seen.add(identity)
    return true
  })
}

export function readNativeToolResult(data: Record<string, any>): NativeResult {
  const content = data.codeDispatch ? data.content : data.message?.content
  const nested = Array.isArray(content) ? content.find(part => part?.type === 'tool-result') : undefined
  const activeParts = nested?.content ?? content
  const text = textParts(activeParts)
  const images = imageParts(activeParts)
  const error = Boolean(data.isError || data.message?.isError || data.message?.error || nested?.isError)
  return {
    text,
    error,
    artifacts: error ? [] : visibleArtifacts(resultValue(text)),
    images: error ? [] : images,
  }
}
