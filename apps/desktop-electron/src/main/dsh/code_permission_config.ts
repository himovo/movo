import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, shell } from 'electron'
import { codePermissionProfile, DEFAULT_CUSTOM_CONFIG, type CodePermissionMode, type CodePermissionPolicy } from './code_permission_profile'
import { openCodeConfigInEditor } from './code_permission_editor'

function configPath(): string { return join(app.getPath('userData'), 'config.toml') }

async function ensureConfig(): Promise<string> {
  const path = configPath()
  await mkdir(app.getPath('userData'), { recursive: true })
  try { await writeFile(path, DEFAULT_CUSTOM_CONFIG, { flag: 'wx', mode: 0o600 }) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  return path
}

export async function resolveCodePermissionMode(mode: CodePermissionMode): Promise<CodePermissionPolicy> {
  if (mode !== 'custom') return codePermissionProfile(mode)
  return codePermissionProfile(mode, await readFile(await ensureConfig(), 'utf8'))
}

export async function validateCodePermissionConfig(): Promise<string> {
  const path = await ensureConfig()
  codePermissionProfile('custom', await readFile(path, 'utf8'))
  return path
}

export async function openCodePermissionConfig(): Promise<string> {
  const path = await ensureConfig()
  if (!await openCodeConfigInEditor(path)) {
    const result = await shell.openPath(path)
    if (result) throw new Error(result)
  }
  return path
}
