import type { DshTaskFileChange } from '../../platform/types'
import type { DocumentInfo } from '../chat/types'

const formats: Record<string, 'html' | 'markdown' | 'image'> = {
  html: 'html', htm: 'html', md: 'markdown', markdown: 'markdown',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image',
}

export function changePreviewKind(file: Pick<DshTaskFileChange, 'path' | 'binary' | 'status'>) {
  if (file.status === 'D') return
  const ext = /\.([a-z]+)$/i.exec(file.path)?.[1]?.toLowerCase()
  if (!ext || !Object.prototype.hasOwnProperty.call(formats, ext)) return
  const kind = formats[ext]
  if (!file.binary || kind === 'image') return kind
}

export function changePreviewDocument(sessionId: string, taskId: string, file: DshTaskFileChange): DocumentInfo | undefined {
  const kind = changePreviewKind(file)
  if (!kind) return
  return {
    type: kind === 'markdown' ? 'md' : kind === 'html' ? 'html' : 'generic',
    filename: file.path.split(/[\\/]/).pop(), title: file.path, url: '',
    workspacePreview: { sessionId, taskId, path: file.path, kind },
  }
}
