import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { readDroppedFiles } from './composerFileDrop'
import { attachmentLimit, fileKind, maxEntries, normalizeImage, relativePath, ScanLimit } from './attachments/files'
import type { PendingDocument } from './types'

export interface PendingImage {
  file: File
  previewUrl: string
}

interface Options {
  disabled: () => boolean
  context: () => unknown[]
  code: () => boolean
  pasteDocuments?: () => boolean
  warn: (key: string, params?: Record<string, string | number>) => void
  onAttach: () => void
  focusInput: () => void
}

export function useComposerAttachments(options: Options) {
  const pendingImages = ref<PendingImage[]>([])
  const pendingDocuments = ref<PendingDocument[]>([])
  const fileInputRef = ref<HTMLInputElement | null>(null)
  const folderInputRef = ref<HTMLInputElement | null>(null)
  const importing = ref(false)
  let generation = 0

  function cancelDrop() {
    generation++
    importing.value = false
  }
  watch([options.disabled, options.context], cancelDrop)

  function revokePendingImage(url: string) {
    try { URL.revokeObjectURL(url) } catch { /* Already released by the browser. */ }
  }
  function removePendingImage(index: number) {
    const item = pendingImages.value[index]
    if (!item) return
    revokePendingImage(item.previewUrl)
    pendingImages.value.splice(index, 1)
  }
  function removePendingDocument(index: number) {
    if (index >= 0) pendingDocuments.value.splice(index, 1)
  }
  function validate(extra: File[] = []) {
    const current = [...pendingImages.value, ...pendingDocuments.value].map(item => item.file)
    const error = attachmentLimit([...current, ...extra], options.code())
    if (error) options.warn(error)
    return !error
  }
  function addFiles(files: File[], skipped = 0) {
    if (files.length > maxEntries) return options.warn('composer.scanLimit')
    const accepted: File[] = []
    const examples: string[] = []
    const paths = new Set([...pendingImages.value, ...pendingDocuments.value].map(item => relativePath(item.file)))
    for (const original of files) {
      const file = normalizeImage(original)
      const path = relativePath(file)
      if (!fileKind(file) || (path && paths.has(path))) {
        skipped++
        if (examples.length < 3) examples.push(file.name)
        continue
      }
      if (path) paths.add(path)
      accepted.push(file)
    }
    if (skipped) options.warn('composer.skipped', { count: skipped, names: examples.join(', ') })
    if (!accepted.length) {
      if (!skipped) options.warn('composer.emptyFolder')
      return
    }
    if (!validate(accepted)) return
    for (const file of accepted) {
      const kind = fileKind(file)
      if (kind === 'image') pendingImages.value.push({ file, previewUrl: URL.createObjectURL(file) })
      else if (kind) pendingDocuments.value.push({ file, kind })
    }
  }
  function onFilesSelected(event: Event) {
    const input = event.target as HTMLInputElement
    const files = Array.from(input.files || [])
    input.value = ''
    if (!files.length || options.disabled() || importing.value) return
    if (input.webkitdirectory && files.some(file => !file.webkitRelativePath)) return options.warn('composer.readFailed')
    addFiles(files)
  }
  async function dropFiles(data: DataTransfer) {
    if (options.disabled() || importing.value) return
    options.onAttach()
    const current = generation
    const cancelled = () => current !== generation || options.disabled()
    importing.value = true
    try {
      const { files, skipped } = await readDroppedFiles(data, cancelled)
      if (!cancelled()) {
        addFiles(files, skipped)
        nextTick(options.focusInput)
      }
    } catch (error) {
      if (!cancelled()) options.warn(error instanceof ScanLimit ? 'composer.scanLimit' : 'composer.readFailed')
    } finally {
      if (current === generation) importing.value = false
    }
  }
  function onComposerPaste(event: ClipboardEvent) {
    if (options.disabled()) return
    const files = Array.from(event.clipboardData?.items || [])
      .filter(item => item.kind === 'file' && (item.type.startsWith('image/') || options.pasteDocuments?.()))
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    if (!files.length) return
    event.preventDefault()
    options.onAttach()
    addFiles(files)
    nextTick(options.focusInput)
  }

  onBeforeUnmount(() => {
    cancelDrop()
    for (const item of pendingImages.value) revokePendingImage(item.previewUrl)
    pendingDocuments.value = []
  })

  return {
    importing, dropFiles, folderInputRef,
    pendingImages, pendingDocuments, fileInputRef, validate,
    revokePendingImage, removePendingImage, removePendingDocument,
    onFilesSelected, onComposerPaste,
  }
}
