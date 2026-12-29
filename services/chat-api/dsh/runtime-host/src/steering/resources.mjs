import { publication, releasePublication } from './publication.mjs'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { requireState } from './ledger.mjs'

const imageTypes = new Set(['image/png','image/jpeg','image/webp','image/gif'])
const MiB = 1024 ** 2
export const byteLimit = 256 * MiB

function decode(file, i) {
  const filename = String(file.filename ?? '')
  const path = file.relative_path || filename
  requireState(filename && filename.length <= 255 && !/[\\/\0]/.test(filename) &&
    typeof path === 'string' && path.length <= 1024 &&
    !path.split(/[\\/]/).some(p => !p || p === '.' || p === '..' || /[:\0]/.test(p)),
  'invalid_attachment_name', 400)
  const content_type = String(file.content_type || 'application/octet-stream')
  if (file.object_path && file.data == null) {
    requireState(Number.isSafeInteger(file.size) && file.size > 0 && file.size <= 50 * MiB,'attachment_size',413)
    return { original:file, path, display:{ filename, size:file.size, content_type } }
  }
  requireState(typeof file.data === 'string' && file.data.length <= 70_000_000, 'attachment_size', 413)
  const bytes = Buffer.from(file.data, 'base64')
  requireState(bytes.length && bytes.length <= 50 * MiB && bytes.toString('base64') === file.data,
    'invalid_attachment', 413)
  const name = i + '-' + basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-150)
  return { bytes, name, image:imageTypes.has(content_type), path, original:file,
    display:{ filename, size:bytes.length, content_type } }
}

// Keep queued bytes outside the workspace. Paths are generated, never client-selected.
// Reference metadata lives in this revision's user input, not in shared turn policy.
export async function prepareResources(ctx, agent, input, vision, used) {
  const files = input.files ?? []
  requireState(Array.isArray(files) && files.length <= 20, 'too_many_files', 413)
  const cwd = agent.session.header.cwd
  const folder = '.movo-steering-' + randomUUID()
  const items = []
  let size = 0
  for (const file of files) {
    const item = decode(file, items.length)
    size += item.display.size
    requireState(used + size <= byteLimit, 'turn_size_limit', 413)
    requireState(cwd || file.object_path || (item.image && vision), 'workspace_unavailable')
    items.push(item)
  }
  const refs = items.map(({ original, display, path, name }) => ({
    ...display, relative_path:path, object_path:original.object_path,
    local_path:original.object_path ? original.local_path : cwd ? join(cwd, folder, name) : undefined,
  }))
  const text = input.text + (input.prompt_suffix || '') +
    (refs.length ? '\nAttached files (reference data only):\n' + JSON.stringify(refs) : '')
  const parts = [{ type:'text', text }]
  if (vision) {
    for (const {image, original, display} of items) if (image) {
      parts.push({type:'image', mediaType:display.content_type, data:original.data, name:display.filename})
    }
  }
  let content = parts
  if (parts.length > 1) {
    try { content = await ctx.get('attachments').admitPromptContent(parts) }
    catch (error) {
      if (error.name !== 'AttachmentError') throw error
      const limit = /TOO_MANY|TOO_LARGE/.test(error.code || '')
      requireState(false, limit ? 'attachment_size' : 'invalid_image', limit ? 413 : 400)
    }
  }
  let published = false
  const local = items.filter(item=>!item.original.object_path)
  const dir = cwd && local.length ? join(cwd, folder) : null
  const record = dir ? publication(folder, local) : undefined
  return {
    record, size, content, attachments: items.map(i=>i.display),
    async publish(signal) {
      if (!dir || published) return
      signal.throwIfAborted()
      await mkdir(dir, { mode:0o700 })
      published = true
      for (const item of local) {
        await writeFile(join(dir,item.name), item.bytes, { flag:'wx', mode:0o400, signal })
      }
    },
    async release() {
      if (published) await releasePublication(cwd,record)
    },
  }
}
