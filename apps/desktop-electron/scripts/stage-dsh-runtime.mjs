import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveMovoSource } from './movo-source.mjs'
import { patchDshWindowsSubprocess } from './patch-dsh-windows-console.mjs'
import { patchDshWin32Console } from './patch-dsh-win32-console.mjs'
import { stageCuaPlatformAssets } from './stage-cua-macos-helper.mjs'

const desktopRoot = fileURLToPath(new URL('..', import.meta.url))
const movoSource = resolveMovoSource()
const source = resolve(movoSource, 'services/chat-api/dsh/runtime-host')
const targetPlatform = argumentValue('--platform') || process.platform
const targetArch = argumentValue('--arch') || process.arch
const supportedPlatforms = new Set(['darwin', 'linux', 'win32'])
const supportedArchitectures = new Set(['arm64', 'x64'])
if (!supportedPlatforms.has(targetPlatform)) throw new Error(`Unsupported DSH staging platform: ${targetPlatform}`)
if (!supportedArchitectures.has(targetArch)) throw new Error(`Unsupported DSH staging architecture: ${targetArch}`)
const stagingName = targetPlatform === 'win32'
  ? 'movo-windows-package'
  : `movo-${targetPlatform}-${targetArch}-package`
const stagingRoot = resolve(desktopRoot, 'build', stagingName)
const target = resolve(stagingRoot, 'services/chat-api/dsh/runtime-host')
const packageManager = resolvePackageManager()

rmSync(stagingRoot, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
cpSync(resolve(movoSource, 'apps/user-web/dist'), resolve(stagingRoot, 'apps/user-web/dist'), {
  recursive: true,
})

for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
  cpSync(resolve(source, name), resolve(target, name))
}
for (const name of ['src', 'config']) {
  cpSync(resolve(source, name), resolve(target, name), { recursive: true })
}
mkdirSync(resolve(target, 'scripts'), { recursive: true })
cpSync(resolve(source, 'scripts/verify-runtime-package.mjs'), resolve(target, 'scripts/verify-runtime-package.mjs'))
for (const name of [
  'electron-node-bootstrap.mjs',
  'electron-node-children.mjs',
  'windows-hidden-child-processes.mjs',
]) {
  cpSync(resolve(desktopRoot, 'runtime', name), resolve(target, 'src', name))
}

const install = spawnSync(packageManager.command, [
  ...packageManager.args,
  'install',
  '--prod',
  '--frozen-lockfile',
  '--node-linker=hoisted',
  '--ignore-scripts',
  '--os', targetPlatform,
  '--cpu', targetArch,
], {
  cwd: target,
  env: {
    ...process.env,
    npm_config_arch: targetArch,
    npm_config_platform: targetPlatform,
  },
  stdio: 'inherit',
  // The default command is the absolute Node executable. Passing it through
  // cmd.exe splits paths such as C:\Program Files\nodejs\node.exe.
  shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(packageManager.command),
})
if (install.error) {
  throw new Error(`Unable to start pnpm for DSH staging: ${install.error.message}`)
}
if (install.status !== 0) process.exit(install.status ?? 1)

if (targetPlatform === 'win32') {
  patchDshWindowsSubprocess(resolve(
    target,
    'node_modules/@deepseek-ai/dsh-subprocess-local/lib/index.js',
  ))
  patchDshWin32Console(resolve(
    target,
    'node_modules/@deepseek-ai/dsh-win32-process/lib/index.js',
  ))
}
rmSync(resolve(target, 'pnpm-lock.yaml'), { force: true })
rmSync(resolve(target, 'pnpm-workspace.yaml'), { force: true })
// With the hoisted linker every runtime package is a real top-level directory.
// The remaining .pnpm store is redundant in the packaged app and makes paths
// exceed MAX_PATH once an NSIS uninstaller moves them into its temp directory.
rmSync(resolve(target, 'node_modules/.pnpm'), { recursive: true, force: true })
pruneNodePtyPlatforms(resolve(target, 'node_modules/node-pty'), targetPlatform, targetArch)
stageCuaPlatformAssets({
  stagingRoot,
  runtimeTargetRoot: target,
  platform: targetPlatform,
  arch: targetArch,
})
const verification = spawnSync(process.execPath, ['scripts/verify-runtime-package.mjs'], {
  cwd: target,
  stdio: 'inherit',
})
if (verification.error) throw verification.error
if (verification.status !== 0) process.exit(verification.status ?? 1)
if (targetPlatform === 'win32') assertWindowsPathBudget(target)

console.log(`[desktop-build] Staged ${targetPlatform}/${targetArch} DSH runtime at ${target}`)

function argumentValue(name) {
  const prefix = `${name}=`
  return process.argv.slice(2).find(argument => argument.startsWith(prefix))?.slice(prefix.length) || ''
}

function resolvePackageManager() {
  if (process.env.MOVO_PNPM) {
    return { command: process.env.MOVO_PNPM, args: [] }
  }
  return {
    command: process.execPath,
    args: [resolve(desktopRoot, 'node_modules/pnpm/bin/pnpm.cjs')],
  }
}

function pruneNodePtyPlatforms(nodePtyRoot, platform, arch) {
  for (const name of ['build', 'deps', 'scripts', 'src', 'third_party']) {
    rmSync(resolve(nodePtyRoot, name), { recursive: true, force: true })
  }
  const prebuilds = resolve(nodePtyRoot, 'prebuilds')
  const selectedPrebuild = `${platform}-${arch}`
  for (const entry of readdirSync(prebuilds, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== selectedPrebuild) {
      rmSync(resolve(prebuilds, entry.name), { recursive: true, force: true })
    }
  }
}

function assertWindowsPathBudget(root) {
  const maximumRelativeLength = 180

  for (const path of readdirSync(root, { recursive: true })) {
    if (path.length > maximumRelativeLength) {
      throw new Error(
        `Windows DSH runtime path exceeds the ${maximumRelativeLength}-character package budget: ${path}`,
      )
    }
  }
}
