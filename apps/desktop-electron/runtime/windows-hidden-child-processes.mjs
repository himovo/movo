import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

const INSTALL_MARKER = Symbol.for('movo.windowsHiddenChildProcesses')
const COMMANDS_WITH_OPTIONAL_ARGV = ['spawn', 'spawnSync', 'execFile', 'execFileSync']
const COMMANDS_WITH_OPTIONS = ['exec', 'execSync']

/** Keep console programs spawned by the Windows desktop runtime off screen. */
export function installHiddenWindowsChildProcesses({
  platform = process.platform,
  versions = process.versions,
  module = childProcess,
  syncExports = syncBuiltinESMExports,
} = {}) {
  if (platform !== 'win32' || typeof versions.electron !== 'string') return false
  if (module[INSTALL_MARKER]) return true

  for (const name of COMMANDS_WITH_OPTIONAL_ARGV) {
    module[name] = wrap(module[name], optionalArgvOptions)
  }
  for (const name of COMMANDS_WITH_OPTIONS) {
    module[name] = wrap(module[name], directOptions)
  }

  Object.defineProperty(module, INSTALL_MARKER, { value: true })
  syncExports()
  return true
}

function wrap(original, optionsIndex) {
  return function hiddenWindowsChildProcess(...args) {
    const index = optionsIndex(args)
    const current = args[index]
    if (typeof current === 'function') {
      args.splice(index, 0, { windowsHide: true })
    } else if (current === undefined) {
      args[index] = { windowsHide: true }
    } else if (current.windowsHide === undefined) {
      args[index] = { ...current, windowsHide: true }
    }
    return Reflect.apply(original, this, args)
  }
}

function optionalArgvOptions(args) {
  return Array.isArray(args[1]) ? 2 : 1
}

function directOptions() {
  return 1
}
