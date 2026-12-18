import { app } from 'electron'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const HELPER_APP_EXECUTABLE = join(
  'DSH Computer Use.app',
  'Contents',
  'MacOS',
  'dsh-cua-native',
)

export function locateMacCuaHelperExecutable(): string | undefined {
  if (process.platform !== 'darwin') return undefined

  if (app.isPackaged) {
    const staged = resolve(process.resourcesPath, 'cua-helper', HELPER_APP_EXECUTABLE)
    if (existsSync(staged)) return staged
  }

  try {
    const movoRoot = process.env.MOVO_SOURCE_DIR || resolve(app.getAppPath(), '../../..', 'movo')
    const hostPkg = resolve(movoRoot, 'services/chat-api/dsh/runtime-host/package.json')
    if (!existsSync(hostPkg)) return undefined
    const fromHost = createRequire(hostPkg)
    const fromDsh = createRequire(realpathSync(fromHost.resolve('@deepseek-ai/dsh/package.json')))
    const fromBundle = createRequire(realpathSync(fromDsh.resolve('@deepseek-ai/dsh-web-app/package.json')))
    const macPkg = fromBundle.resolve('@deepseek-ai/dsh-cua-macos/package.json')
    const archDir = resolve(dirname(macPkg), 'native', 'bin', `darwin-${process.arch}`)
    const receiptPath = resolve(archDir, 'current.json')
    if (!existsSync(receiptPath)) return undefined
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as { bundle?: string }
    if (!receipt?.bundle) return undefined
    const candidate = resolve(archDir, receipt.bundle, HELPER_APP_EXECUTABLE)
    return existsSync(candidate) ? candidate : undefined
  } catch {
    return undefined
  }
}
