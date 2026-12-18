import { app } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { smokeEmbeddedBrowserCompatibility } from '../embedded_browser/embedded_browser_electron_smoke'
import { ElectronDshRuntimeProcessFactory } from './electron_runtime_process'
import { smokeDesktopNativeAutomation } from './native_session/native_automation_electron_smoke'
import { DshRuntimeLauncher } from './runtime_launcher'
import { smokeDshSessions } from './runtime_session_smoke'

export function isDshRuntimeSmokeMode(argv = process.argv): boolean {
  return argv.includes('--dsh-runtime-smoke')
}

export async function runDshRuntimeElectronSmoke(): Promise<void> {
  await app.whenReady()
  const root = await mkdtemp(join(tmpdir(), 'askai-electron-dsh-smoke-'))
  const launcher = new DshRuntimeLauncher({
    storageRoot: join(root, 'storage'),
    controlRoot: join(root, 'control'),
    processFactory: new ElectronDshRuntimeProcessFactory(),
    startupTimeoutMs: process.platform === 'win32' ? 120_000 : 90_000,
    maxConsecutiveRestarts: 0,
  })
  try {
    const started = await launcher.start()
    if (started.phase !== 'ready') {
      throw new Error(`Runtime did not become ready: ${JSON.stringify(started)} diagnostics=${JSON.stringify(launcher.diagnostics())}`)
    }
    process.stdout.write(`[dsh-runtime-smoke] ready generation=${started.generation} port=${started.port}\n`)
    await smokeDshSessions(launcher, root)
    process.stdout.write('[dsh-runtime-smoke] code and chat Sessions created and resumed\n')
    await smokeDesktopNativeAutomation(launcher, root)
    process.stdout.write('[dsh-runtime-smoke] askai-desktop-native concurrent Browser MCP + CUA + persistent PTC verified\n')
    await smokeEmbeddedBrowserCompatibility()
    process.stdout.write('[dsh-runtime-smoke] cross-origin iframe dialog, print suppression, and crash recovery verified\n')
    const stopped = await launcher.stop()
    if (stopped.phase !== 'stopped') throw new Error(`Runtime did not stop: ${JSON.stringify(stopped)}`)
  } finally {
    await launcher.stop().catch(() => undefined)
    await rm(root, { recursive: true, force: true })
  }
}
