import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const HELPER_APP_NAME = 'DSH Computer Use.app'
const HELPER_EXECUTABLE_REL = join('Contents', 'MacOS', 'dsh-cua-native')

export function stageCuaPlatformAssets({ stagingRoot, runtimeTargetRoot, platform, arch }) {
  const nodeModulesRoot = resolve(runtimeTargetRoot, 'node_modules')

  if (platform !== 'darwin') {
    rmSync(resolve(nodeModulesRoot, '@deepseek-ai/dsh-cua-macos'), {
      recursive: true,
      force: true,
    })
    return { stagedHelperExecutable: null }
  }

  for (const redundantTrycua of [
    '@trycua/cua-driver-darwin-arm64',
    '@trycua/cua-driver-darwin-x64',
  ]) {
    rmSync(resolve(nodeModulesRoot, redundantTrycua), { recursive: true, force: true })
  }

  const macPackageRoot = resolve(nodeModulesRoot, '@deepseek-ai/dsh-cua-macos')
  if (!existsSync(macPackageRoot)) {
    throw new Error(`Missing @deepseek-ai/dsh-cua-macos in staged macOS runtime: ${macPackageRoot}`)
  }

  const nativeRoot = resolve(macPackageRoot, 'native')
  for (const devOnlyDir of ['Sources', 'tests']) {
    rmSync(resolve(nativeRoot, devOnlyDir), { recursive: true, force: true })
  }
  rmSync(resolve(nativeRoot, 'Package.swift'), { force: true })
  rmSync(resolve(nativeRoot, 'build_app.py'), { force: true })

  const otherArch = arch === 'arm64' ? 'x64' : 'arm64'
  rmSync(resolve(nativeRoot, 'bin', `darwin-${otherArch}`), { recursive: true, force: true })

  const archBinRoot = resolve(nativeRoot, 'bin', `darwin-${arch}`)
  const receiptPath = resolve(archBinRoot, 'current.json')
  if (!existsSync(receiptPath)) {
    throw new Error(`Missing CUA helper receipt at ${receiptPath}`)
  }
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
  const bundleHash = String(receipt?.bundle || '').trim()
  if (!/^[a-f0-9]{64}$/.test(bundleHash)) {
    throw new Error(`Invalid CUA helper bundle digest in ${receiptPath}`)
  }

  const sourceAppDir = resolve(archBinRoot, bundleHash, HELPER_APP_NAME)
  const sourceExecutable = resolve(sourceAppDir, HELPER_EXECUTABLE_REL)
  if (!existsSync(sourceExecutable)) {
    throw new Error(`Missing prebuilt CUA helper executable at ${sourceExecutable}`)
  }
  chmodSync(sourceExecutable, 0o755)

  const cuaHelperStageDir = resolve(stagingRoot, 'cua-helper')
  rmSync(cuaHelperStageDir, { recursive: true, force: true })
  mkdirSync(cuaHelperStageDir, { recursive: true })
  const stagedAppDir = resolve(cuaHelperStageDir, HELPER_APP_NAME)
  cpSync(sourceAppDir, stagedAppDir, { recursive: true })
  const stagedExecutable = resolve(stagedAppDir, HELPER_EXECUTABLE_REL)
  chmodSync(stagedExecutable, 0o755)

  const mode = statSync(stagedExecutable).mode & 0o111
  if (mode === 0) {
    throw new Error(`Staged CUA helper executable is not executable: ${stagedExecutable}`)
  }

  return { stagedHelperExecutable: stagedExecutable }
}
