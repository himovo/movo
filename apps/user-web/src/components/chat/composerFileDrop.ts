import { maxEntries, rememberPath, ScanLimit } from './attachments/files'

export function hasFileDrag(data: DataTransfer | null): data is DataTransfer {
  return !!data && (Array.from(data.types).includes('Files') || data.files.length > 0)
}

export async function readDroppedFiles(data: DataTransfer, cancelled: () => boolean) {
  // Snapshot every item before the browser protects the drag data store.
  const items = Array.from(data.items || []).filter(item => item.kind === 'file')
  const sources = items.length
    ? items.map(item => item.webkitGetAsEntry?.() || item.getAsFile())
    : Array.from(data.files)
  const files: File[] = []
  let skipped = 0
  let scanned = 0
  async function collect(source: File | FileSystemEntry, parent = '') {
    if (cancelled()) return
    if (++scanned > maxEntries) throw new ScanLimit()
    if ((parent || ('isDirectory' in source && source.isDirectory)) && source.name.startsWith('.')) {
      skipped++
      return
    }
    if (!('isDirectory' in source)) {
      files.push(source)
    } else if (source.isDirectory) {
      const reader = (source as FileSystemDirectoryEntry).createReader()
      const path = parent + source.name + '/'
      // Chromium returns batches ending with an empty batch.
      while (!cancelled()) {
        const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
        if (!entries.length) break
        for (const entry of entries) {
          if (cancelled()) return
          await collect(entry, path)
        }
      }
    } else {
      const file = await new Promise<File>((resolve, reject) => (source as FileSystemFileEntry).file(resolve, reject))
      files.push(parent ? rememberPath(file, parent + file.name) : file)
    }
  }
  for (const source of sources) {
    if (!source) throw new Error('Unreadable drop item')
    await collect(source)
  }
  return { files, skipped }
}
