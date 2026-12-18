import { randomUUID } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'

export type WorkspaceSelectionTrace = (stage: string, error?: unknown) => void

function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown'
  if (error.message.includes('[MOVO_AUTH_EXPIRED]')) return 'auth-expired'
  if (error.name === 'TimeoutError' || error.message.includes('timed out')) return 'timeout'
  return error.name || 'Error'
}

export function createWorkspaceSelectionTrace(): WorkspaceSelectionTrace {
  const id = randomUUID().slice(0, 8)
  const startedAt = Date.now()
  const logPath = join(app.getPath('userData'), 'workspace-selection.log')
  let pendingWrite = Promise.resolve()
  return (stage, error) => {
    const details = { id, stage, elapsedMs: Date.now() - startedAt, ...(error === undefined ? {} : { errorKind: errorKind(error) }) }
    if (error === undefined) console.info('[desktop-workspace-select]', details)
    else console.warn('[desktop-workspace-select]', details)
    pendingWrite = pendingWrite.then(() => appendFile(logPath, `${JSON.stringify({ at: new Date().toISOString(), ...details })}\n`, { mode: 0o600 }))
      .catch((writeError) => console.warn('[desktop-workspace-select] could not write trace', writeError instanceof Error ? writeError.name : 'unknown'))
  }
}
