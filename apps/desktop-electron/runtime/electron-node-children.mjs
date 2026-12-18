/** Configure only Windows Electron descendants to execute JavaScript as Node. */
export function configureElectronNodeChildren({
  platform = process.platform,
  versions = process.versions,
  env = process.env,
} = {}) {
  if (platform !== 'win32' || typeof versions.electron !== 'string') return false
  env.ELECTRON_RUN_AS_NODE = '1'
  return true
}
