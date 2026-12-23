import { uploadChatDocument, uploadChatImage, type UploadedImage } from '../api/chat'
import { relativePath } from '../components/chat/attachments/files'
import type { PendingRuntimeDocument, RuntimeDocumentInfo, RuntimeImageInfo } from './useChatRuntimeStore'

// Retry a failed batch without re-uploading earlier successes from that draft.
const imageCache = new WeakMap<File, { owner: string; result: UploadedImage }>()

export async function uploadAttachments(userId: string, files: File[], docs: PendingRuntimeDocument[],
  token: string | null | undefined, cancelled: () => boolean) {
  const images: RuntimeImageInfo[] = []
  const documents: RuntimeDocumentInfo[] = []
  for (const file of files) {
    if (cancelled()) break
    const cached = imageCache.get(file)
    const result = cached?.owner === userId ? cached.result : await uploadChatImage(userId, file, token)
    if (!result.object_path) throw new Error(file.name)
    imageCache.set(file, { owner: userId, result })
    images.push({ ...result, relative_path: relativePath(file) })
  }
  for (const item of docs) {
    if (cancelled()) break
    const result = item.uploaded || await (item.uploadPromise || uploadChatDocument(userId, item.file, token))
      .finally(() => { item.uploadPromise = undefined })
    if (!result.object_path) throw new Error(item.file.name)
    item.uploaded = result
    documents.push({
      type: item.kind, relative_path: relativePath(item.file),
      url: result.url || result.signed_url || '',
      filename: result.filename || item.file.name,
      title: result.filename || item.file.name,
      object_path: result.object_path,
      signed_url: result.signed_url,
      content_type: result.content_type,
      size: result.size,
    })
  }
  return { images, documents }
}
