import { app, utilityProcess, type UtilityProcess } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

import type { DshRuntimeChild, DshRuntimeProcessFactory } from './runtime_contracts'

class ElectronRuntimeChild implements DshRuntimeChild {
  constructor(private readonly child: UtilityProcess) {}
  get pid(): number | undefined { return this.child.pid }
  onStdout(listener: (chunk: Buffer | string) => void): void { this.child.stdout?.on('data', listener) }
  onStderr(listener: (chunk: Buffer | string) => void): void { this.child.stderr?.on('data', listener) }
  onExit(listener: (code: number | null) => void): void { this.child.once('exit', code => listener(code)) }
  kill(): void { this.child.kill() }
}

class NodeRuntimeChild implements DshRuntimeChild {
  constructor(private readonly child: ChildProcessWithoutNullStreams) {}
  get pid(): number | undefined { return this.child.pid }
  onStdout(listener: (chunk: Buffer | string) => void): void { this.child.stdout.on('data', listener) }
  onStderr(listener: (chunk: Buffer | string) => void): void { this.child.stderr.on('data', listener) }
  onExit(listener: (code: number | null) => void): void { this.child.once('exit', listener) }
  kill(): void { this.child.kill() }
}

export class ElectronDshRuntimeProcessFactory implements DshRuntimeProcessFactory {
  spawn(options: { storageRoot: string; authTokenFile: string }): DshRuntimeChild {
    const runtimeEntry = this.entry()
    const args = [
      '--host', '127.0.0.1',
      '--port', '0',
      '--storage-root', options.storageRoot,
      '--auth-token-file', options.authTokenFile,
    ]
    // Plugin isolation forks process.execPath inside the DSH host. In development,
    // that must be Node rather than an Electron utility-process executable.
    const developmentNode = !app.isPackaged
      ? process.env.MOVO_DSH_NODE_EXECUTABLE || process.env.npm_node_execpath
      : undefined
    if (developmentNode && isAbsolute(developmentNode) && existsSync(developmentNode)) {
      const env = { ...process.env }
      for (const name of Object.keys(env)) {
        if (name.toLowerCase().startsWith('npm_') || name.startsWith('ELECTRON_') || name === 'NODE_OPTIONS') {
          delete env[name]
        }
      }
      if (process.env.MOVO_DSH_ELECTRON_AS_NODE === '1') env.ELECTRON_RUN_AS_NODE = '1'
      return new NodeRuntimeChild(spawn(developmentNode, [runtimeEntry, ...args], {
        cwd: app.getAppPath(), stdio: 'pipe', windowsHide: true,
        env,
      }))
    }
    const windowsBootstrap = process.platform === 'win32'
    const child = utilityProcess.fork(windowsBootstrap ? this.windowsBootstrap() : runtimeEntry, args, {
      serviceName: 'MOVO DSH Runtime',
      stdio: 'pipe',
      ...(windowsBootstrap ? { env: { ...process.env, MOVO_DSH_RUNTIME_ENTRY: runtimeEntry } } : {}),
    })
    return new ElectronRuntimeChild(child)
  }

  private entry(): string {
    return app.isPackaged
      ? resolve(process.resourcesPath, 'dsh-runtime-host/src/host.mjs')
      : resolve(
          process.env.MOVO_SOURCE_DIR || resolve(app.getAppPath(), '../..'),
          'services/chat-api/dsh/runtime-host/src/host.mjs',
        )
  }

  private windowsBootstrap(): string {
    return app.isPackaged
      ? resolve(process.resourcesPath, 'dsh-runtime-host/src/electron-node-bootstrap.mjs')
      : resolve(app.getAppPath(), 'runtime/electron-node-bootstrap.mjs')
  }
}
