import { spawnSync } from 'node:child_process'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveMovoSource } from './movo-source.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
// Resolve the standalone community checkout before doing build work.
resolveMovoSource()
runReleaseMetadata()
const builderArgs = process.argv.slice(2)
if (process.env.MOVO_MAC_SIGNING_IDENTITY) builderArgs.push(`--config.mac.identity=${process.env.MOVO_MAC_SIGNING_IDENTITY}`)
if (process.env.MOVO_UPDATE_BASE_URL) builderArgs.push(
  '--config.publish.provider=generic', `--config.publish.url=${process.env.MOVO_UPDATE_BASE_URL}`,
)
const targetPlatform = builderArgs.includes('--win')
  ? 'win32'
  : builderArgs.includes('--mac')
    ? 'darwin'
    : builderArgs.includes('--linux')
      ? 'linux'
      : process.platform
const targetArch = builderArgs.includes('--x64')
  ? 'x64'
  : builderArgs.includes('--arm64')
    ? 'arm64'
    : process.arch
const windowsBuild = targetPlatform === 'win32'

function run(command, args, cwd = root, env = process.env) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (result.error) {
    throw new Error(`Unable to start ${command}: ${result.error.message}`)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function runReleaseMetadata() {
  const result = spawnSync(process.execPath, ['scripts/write-desktop-release.mjs'], { cwd: root, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('npm', ['run', 'build:ui'])
run('npm', ['run', 'compile'])
run('node', [
  'scripts/stage-dsh-runtime.mjs',
  `--platform=${targetPlatform}`,
  `--arch=${targetArch}`,
])
if (windowsBuild && process.platform === 'win32') run('node', ['scripts/smoke-windows-dsh-console.mjs'])
const stagingName = windowsBuild ? 'movo-windows-package' : `movo-${targetPlatform}-${targetArch}-package`
const packagedMovoSource = resolve(root, 'build', stagingName)
run('npx', ['electron-builder', '--config', 'electron-builder.yml', ...builderArgs], root, {
  ...process.env,
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  MOVO_SOURCE_DIR: relative(root, packagedMovoSource),
})
