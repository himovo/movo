import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'

import { patchDshWindowsSubprocess } from './patch-dsh-windows-console.mjs'

test('staged DSH subprocesses hide Windows console windows at the spawn site', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'movo-dsh-console-'))
  const entry = resolve(root, 'index.js')
  writeFileSync(entry, 'const options = {\n\t\tdetached: platform !== "win32"\n\t});\n')

  patchDshWindowsSubprocess(entry)

  assert.match(readFileSync(entry, 'utf8'), /detached: platform !== "win32",\n\t\twindowsHide: true/)
})

test('staging fails loudly if the pinned DSH spawn contract changes', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'movo-dsh-console-drift-'))
  const entry = resolve(root, 'index.js')
  writeFileSync(entry, 'export const changedUpstream = true\n')

  assert.throws(
    () => patchDshWindowsSubprocess(entry),
    /Expected one DSH subprocess Windows-console patch anchor, found 0/,
  )
})

test('the current DSH runner already hides Windows subprocess consoles', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'movo-dsh-console-current-'))
  const entry = resolve(root, 'index.js')
  const runner = resolve(root, 'runner-launch-current.js')
  writeFileSync(entry, 'export const changedUpstream = true\n')
  writeFileSync(runner, 'const options = {\n\t\tdetached: platform !== "win32",\n\t\twindowsHide: platform === "win32"\n}\n')

  patchDshWindowsSubprocess(entry)

  assert.equal(readFileSync(entry, 'utf8'), 'export const changedUpstream = true\n')
})
