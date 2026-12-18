import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { stageCuaPlatformAssets } from './stage-cua-macos-helper.mjs'

const VALID_DIGEST = 'a'.repeat(64)

function createMockStagingTree(root) {
  const runtimeTargetRoot = join(root, 'services/chat-api/dsh/runtime-host')
  const macPkg = join(runtimeTargetRoot, 'node_modules/@deepseek-ai/dsh-cua-macos')
  for (const arch of ['arm64', 'x64']) {
    const appExecDir = join(
      macPkg,
      'native/bin',
      `darwin-${arch}`,
      VALID_DIGEST,
      'DSH Computer Use.app/Contents/MacOS',
    )
    mkdirSync(appExecDir, { recursive: true })
    writeFileSync(join(appExecDir, 'dsh-cua-native'), '#!/bin/sh\necho ok\n', { mode: 0o644 })
    writeFileSync(
      join(macPkg, 'native/bin', `darwin-${arch}`, 'current.json'),
      JSON.stringify({ bundle: VALID_DIGEST }),
    )
  }
  mkdirSync(join(macPkg, 'native/Sources'), { recursive: true })
  writeFileSync(join(macPkg, 'native/Sources/Main.swift'), '// swift')
  mkdirSync(join(runtimeTargetRoot, 'node_modules/@trycua/cua-driver-darwin-arm64'), { recursive: true })
  return { runtimeTargetRoot, macPkg }
}

test('stageCuaPlatformAssets stages executable macOS helper, prunes inactive arch, and strips macOS helper on win32', () => {
  const macRoot = mkdtempSync(join(tmpdir(), 'movo-cua-stage-mac-'))
  const winRoot = mkdtempSync(join(tmpdir(), 'movo-cua-stage-win-'))
  try {
    const { runtimeTargetRoot: macRuntime, macPkg } = createMockStagingTree(macRoot)
    const result = stageCuaPlatformAssets({
      stagingRoot: macRoot,
      runtimeTargetRoot: macRuntime,
      platform: 'darwin',
      arch: 'arm64',
    })
    assert.ok(result.stagedHelperExecutable)
    assert.equal(existsSync(result.stagedHelperExecutable), true)
    assert.ok((statSync(result.stagedHelperExecutable).mode & 0o111) !== 0)
    assert.equal(existsSync(join(macPkg, 'native/bin/darwin-x64')), false)
    assert.equal(existsSync(join(macPkg, 'native/Sources')), false)
    assert.equal(
      existsSync(join(macRuntime, 'node_modules/@trycua/cua-driver-darwin-arm64')),
      false,
    )

    const { runtimeTargetRoot: winRuntime, macPkg: winMacPkg } = createMockStagingTree(winRoot)
    const winResult = stageCuaPlatformAssets({
      stagingRoot: winRoot,
      runtimeTargetRoot: winRuntime,
      platform: 'win32',
      arch: 'x64',
    })
    assert.equal(winResult.stagedHelperExecutable, null)
    assert.equal(existsSync(winMacPkg), false)
  } finally {
    rmSync(macRoot, { recursive: true, force: true })
    rmSync(winRoot, { recursive: true, force: true })
  }
})
