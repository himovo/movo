import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

function shellQuoteSingle(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

export async function preparePtcNodeLaunchConfig(storageRoot) {
  if (typeof process.versions.electron !== 'string' || process.platform === 'win32') {
    return undefined
  }
  const binDir = resolve(storageRoot, 'bin')
  await mkdir(binDir, { recursive: true })
  const runnerPath = resolve(binDir, 'electron-node-runner.sh')
  const script = [
    '#!/bin/sh',
    `ELECTRON_RUN_AS_NODE=1 exec ${shellQuoteSingle(process.execPath)} "$@"`,
    '',
  ].join('\n')
  await writeFile(runnerPath, script, { encoding: 'utf8', mode: 0o755 })
  await chmod(runnerPath, 0o755)
  return {
    kind: 'node-script',
    executable: runnerPath,
  }
}
