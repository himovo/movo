import { closeSync, openSync } from 'node:fs'
import { extname, join } from 'node:path'

const MAX_FILENAME_CHARS = 180
const UNSAFE_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g

export function sanitizeDownloadFilename(
  rawFilename: string,
  contentDisposition = '',
  mimeType = '',
): string {
  const candidate = extractUtf8DispositionName(contentDisposition) || rawFilename || ''
  const cleaned = candidate
    .replace(UNSAFE_FILENAME_CHARS, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  const base = cleaned || 'download'
  const rawExt = extname(base)
  const inferredExt = !rawExt && mimeType.toLowerCase().split(';')[0]?.trim() === 'application/pdf'
    ? '.pdf'
    : rawExt
  const safeExt = inferredExt.length <= 24 ? inferredExt : ''
  const stem = rawExt ? base.slice(0, base.length - rawExt.length) : base
  const maxStemLength = Math.max(1, MAX_FILENAME_CHARS - safeExt.length)
  const truncatedStem = (stem.slice(0, maxStemLength).replace(/[.\s]+$/g, '') || 'download')
  return `${truncatedStem}${safeExt}`
}

function extractUtf8DispositionName(header: string): string | null {
  const match = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header || '')
  if (!match?.[1]) return null
  try {
    const decoded = decodeURIComponent(match[1].trim().replace(/^"(.*)"$/, '$1'))
    return decoded.trim() || null
  } catch {
    return null
  }
}

export function reserveDownloadPath(directory: string, filename: string): string {
  const extension = extname(filename)
  const stem = filename.slice(0, filename.length - extension.length)
  for (let index = 0; index < 10000; index++) {
    const candidate = join(directory, index ? `${stem} (${index})${extension}` : filename)
    try {
      closeSync(openSync(candidate, 'wx'))
      return candidate
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('Unable to reserve a unique download filename')
}
