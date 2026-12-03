import { access, mkdir } from 'node:fs/promises'
import { loadAssociatedAppBoot, resolveDshInstallation } from './official-host/installation.mjs'

/** Check transport prerequisites without constructing a disposable agent runtime.
 * User-specific plugins and services are validated by the actual Runtime start,
 * before POST /v1/runtimes succeeds or the Runtime enters the inventory.
 */
export async function checkHostStartup(storageRoot) {
  await mkdir(storageRoot, { recursive: true })
  const installation = await resolveDshInstallation()
  await Promise.all([installation.basePatchPath, ...installation.webAppPatchPaths].map(path => access(path)))
  const boot = await loadAssociatedAppBoot(installation)
  for (const name of ['boot', 'initProfile', 'loadProfile', 'createRuntimeResolution', 'readProfilePatches']) {
    if (typeof boot[name] !== 'function') throw new Error(`DSH Host boot contract is missing ${name}`)
  }
}
