import { copyFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { readPresentedFileText } from './presented_file_text'

interface Source {
  accountStateVersion(): number
  presentedFile(id: string, artifact: string, filename?: string): Promise<string>
}
type Input = { session_id: string; artifact_id: string; filename?: string }

export function presentedFileActions(
  window: BrowserWindow, runtime: Source, openPath: (path: string) => Promise<string>,
  saveDialog: (filename: string) => Promise<{ canceled: boolean; filePath?: string }>,
) {
  function reader(event: IpcMainInvokeEvent, input: Input) {
    if (event.sender !== window.webContents) throw new Error('ARTIFACT_DENIED')
    const epoch = runtime.accountStateVersion()
    const check = () => {
      if (runtime.accountStateVersion() !== epoch) throw new Error('ARTIFACT_DENIED')
    }
    const resolve = async () => {
      check()
      const result = await runtime.presentedFile(input.session_id, input.artifact_id, input.filename)
      check()
      return result
    }
    return { resolve, check }
  }
  return {
    async open(event: IpcMainInvokeEvent, input: Input) {
      const error = await openPath(await reader(event, input).resolve())
      if (error) throw new Error('ARTIFACT_OPEN_FAILED')
      return { opened: true }
    },
    async save(event: IpcMainInvokeEvent, input: Input) {
      const { resolve } = reader(event, input)
      const path = await resolve()
      const selected = await saveDialog(basename(path))
      if (selected.canceled || !selected.filePath) return { saved: false }
      if (await resolve() !== path) throw new Error('ARTIFACT_DENIED')
      await copyFile(path, selected.filePath)
      return { saved: true, path: selected.filePath }
    },
    async text(event: IpcMainInvokeEvent, input: Input) {
      const { resolve, check } = reader(event, input)
      const content = await readPresentedFileText(await resolve())
      check()
      return content
    },
  }
}
