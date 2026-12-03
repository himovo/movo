export interface EditableImageRecord {
  image_model_id?: string
  object_path?: string
  url?: string
  signed_url?: string
  content_type?: string
  filename?: string
}

function urlIdentity(value: string): string | null {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? `${url.origin}${url.pathname}` : null
  } catch { return null }
}

/** Editing is tied to a persisted generated raster image, never a message alone. */
export function canEditGeneratedImage(records: readonly EditableImageRecord[], src: string, objectPath?: string): boolean {
  if (/^data:|^blob:/i.test(src) || /\.svg(?:[?#]|$)/i.test(src)) return false
  const identity = urlIdentity(src)
  return records.some(record => {
    if (!record.image_model_id || !record.object_path) return false
    const names = [record.object_path, record.filename || '']
    if (record.content_type?.split(';')[0].trim().toLowerCase() === 'image/svg+xml' || names.some(name => /\.svg$/i.test(name))) return false
    const raster = /^image\/(?:png|jpeg|webp|gif|avif)$/i.test(record.content_type || '')
      || names.some(name => /\.(?:png|jpe?g|webp|gif|avif)$/i.test(name))
    if (!raster) return false
    if (objectPath) return record.object_path === objectPath
    return Boolean(identity && [record.url, record.signed_url].some(url => url && urlIdentity(url) === identity))
  })
}
