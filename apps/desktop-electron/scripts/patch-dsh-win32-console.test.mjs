import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { patchDshWin32Console } from './patch-dsh-win32-console.mjs'

test('patches both native background-command paths without changing process creation flags', () => {
  const directory = mkdtempSync(join(tmpdir(), 'movo-win32-console-test-'))
  const entry = join(directory, 'index.js')
  try {
    writeFileSync(entry, [
      'encodeStartupInfo(startupInfo, {\n\t\t\tdwFlags: 256,\n\t\t\thStdInput: input\n\t\t});',
      'encodeStartupInfo(startupInfo, {\n\t\t\tdwFlags: 256,\n\t\t\thStdInput: input\n\t\t});',
      'createRestrictedProcess(api, options, commandLine, 4, startupInfo, processInfo)',
      'api.createProcessW(applicationName, commandLine, null, null, 1, 1028, env, cwd, startupInfo, processInfo)',
    ].join('\n'))
    patchDshWin32Console(entry)
    patchDshWin32Console(entry)
    const result = readFileSync(entry, 'utf8')
    assert.equal(result.split('dwFlags: 257,\n\t\t\twShowWindow: 0,').length - 1, 2)
    assert.match(result, /commandLine, 4, startupInfo/)
    assert.match(result, /null, null, 1, 1028, env/)
  } finally {
    if (!directory.startsWith(join(tmpdir(), 'movo-win32-console-test-'))) throw new Error('Unexpected test directory')
    rmSync(directory, { recursive: true, force: true })
  }
})
