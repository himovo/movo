import assert from 'node:assert/strict'
import test from 'node:test'

import { installHiddenWindowsChildProcesses } from './windows-hidden-child-processes.mjs'

function fakeChildProcess() {
  const calls = []
  const module = {}
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) {
    module[name] = function (...args) {
      calls.push({ name, args })
      return name
    }
  }
  return { module, calls }
}

test('Windows Electron hides ordinary child process consoles across every API', () => {
  const { module, calls } = fakeChildProcess()
  let synced = 0
  assert.equal(installHiddenWindowsChildProcesses({
    platform: 'win32',
    versions: { electron: '37.10.3' },
    module,
    syncExports: () => { synced += 1 },
  }), true)

  module.spawn('powershell.exe', ['-Command', 'Get-ChildItem'], { cwd: 'C:\\work' })
  module.spawnSync('cmd.exe', ['/c', 'dir'])
  module.execFile('git.exe', ['status'], () => {})
  module.execFileSync('where.exe', ['node'], { windowsHide: false })
  module.exec('Get-ChildItem', () => {})
  module.execSync('dir')

  assert.equal(synced, 1)
  assert.equal(calls[0].args[2].windowsHide, true)
  assert.equal(calls[0].args[2].cwd, 'C:\\work')
  assert.equal(calls[1].args[2].windowsHide, true)
  assert.equal(calls[2].args[2].windowsHide, true)
  assert.equal(typeof calls[2].args[3], 'function')
  assert.equal(calls[3].args[2].windowsHide, false)
  assert.equal(calls[4].args[1].windowsHide, true)
  assert.equal(typeof calls[4].args[2], 'function')
  assert.equal(calls[5].args[1].windowsHide, true)
})

test('macOS Electron leaves child process APIs untouched', () => {
  const { module } = fakeChildProcess()
  const originalSpawn = module.spawn
  let synced = false

  assert.equal(installHiddenWindowsChildProcesses({
    platform: 'darwin',
    versions: { electron: '37.10.3' },
    module,
    syncExports: () => { synced = true },
  }), false)
  assert.equal(module.spawn, originalSpawn)
  assert.equal(synced, false)
})

test('plain Windows Node remains untouched outside the Electron runtime', () => {
  const { module } = fakeChildProcess()
  const originalExec = module.exec

  assert.equal(installHiddenWindowsChildProcesses({
    platform: 'win32', versions: { node: '22.19.0' }, module, syncExports: () => {},
  }), false)
  assert.equal(module.exec, originalExec)
})
