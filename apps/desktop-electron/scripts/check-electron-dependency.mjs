import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function packageVersion(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')).version }
  catch { return null }
}

export function assertElectronDependency(root) {
  const required = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies.electron
  const installed = packageVersion(join(root, 'node_modules', 'electron', 'package.json'))
  if (installed !== required) {
    throw new Error(`Electron dependency mismatch: installed ${installed || 'missing'}, required ${required}. Run npm ci in ${root} before starting the desktop app.`)
  }
}
