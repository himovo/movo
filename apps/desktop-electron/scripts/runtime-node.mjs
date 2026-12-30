import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const [major, minor, patch] = process.versions.node.split('.').map(Number)
export const useElectronNode = !(major > 26 || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1)))
  || (major === 24 && (minor > 22 || (minor === 22 && patch >= 3))))
export const runtimeNode = useElectronNode ? require('electron') : process.execPath
