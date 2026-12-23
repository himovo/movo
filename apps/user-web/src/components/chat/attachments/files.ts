import type { ChatDocumentKind } from '../types'

const documents: Record<string, ChatDocumentKind> = {
  pdf: 'pdf', doc: 'docx', docx: 'docx', ppt: 'pptx', pptx: 'pptx',
  md: 'md', txt: 'md', html: 'html', htm: 'html',
  xlsx: 'xlsx', xlsm: 'xlsx', xls: 'xlsx', csv: 'xlsx', tsv: 'xlsx',
}
const imageExtensions = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'], ['webp', 'image/webp'],
])
const images = [...new Set(imageExtensions.values())]
export const fileAccept = [...images, ...Object.keys(documents).map(ext => '.' + ext)].join(',')
const paths = new WeakMap<File, string>()

// Keep File identity across Vue, previews, rejected drafts and desktop IPC preparation.
export function relativePath(file: File) {
  return paths.get(file) || file.webkitRelativePath || undefined
}

export function validPath(path: string, name: string) {
  const parts = path.split('/')
  return path.length <= 1024 && parts.length >= 2 && parts.length <= 64 &&
    parts.at(-1) === name && parts.every(part => part && !part.startsWith('.') && !/[\\:\x00-\x1f\x7f]/.test(part))
}

export function rememberPath(file: File, path: string) {
  paths.set(file, path)
  return file
}

// Some folder pickers return empty MIME types, including Firefox on macOS.
export function normalizeImage(file: File) {
  if (file.type && file.type !== 'application/octet-stream') return file
  const type = imageExtensions.get(file.name.split('.').pop()?.toLowerCase() || '')
  if (!type || !file.name.includes('.')) return file
  const typed = new File([file], file.name, { type, lastModified: file.lastModified })
  const path = relativePath(file)
  return path ? rememberPath(typed, path) : typed
}

export function fileKind(file: File) {
  const path = relativePath(file)
  if (path && !validPath(path, file.name)) return null
  if (!path && !validPath('root/' + file.name, file.name)) return null
  if (images.includes(file.type)) return 'image'
  const dot = file.name.lastIndexOf('.')
  const ext = file.name.slice(dot + 1).toLowerCase()
  return dot >= 0 && Object.hasOwn(documents, ext) ? documents[ext] : null
}

export function attachmentLimit(files: File[], code: boolean) {
  if (files.length > 20) return 'composer.countLimit'
  const mb = 1024 * 1024
  if (files.some(file => !file.size && fileKind(file) === 'image')) return 'composer.emptyImage'
  if (code && files.reduce((n, f) => n + f.size, 0) > 50 * mb) return 'composer.codeLimit'
  if (!code && (files.some(f => f.size > 50 * mb) || files.reduce((n, f) => n + f.size, 0) > 256 * mb)) return 'composer.sizeLimit'
}

export class ScanLimit extends Error {}
export const maxEntries = 5000
