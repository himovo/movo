import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MODULE_DIR = dirname(fileURLToPath(import.meta.url))
const HOST_PACKAGE_JSON = resolve(MODULE_DIR, '..', '..', 'package.json')

let cachedResolvers = null

function getResolvers() {
  if (cachedResolvers) return cachedResolvers
  const fromHost = createRequire(HOST_PACKAGE_JSON)
  const resolvers = [fromHost]

  const tryAddAnchor = (parentResolver, manifestSpecifier) => {
    try {
      const realManifest = realpathSync(parentResolver.resolve(manifestSpecifier))
      resolvers.push(createRequire(realManifest))
    } catch {
      // Optional anchor not present on this platform or installation.
    }
  }

  tryAddAnchor(fromHost, '@deepseek-ai/dsh/package.json')
  if (resolvers[1]) {
    tryAddAnchor(resolvers[1], '@deepseek-ai/dsh-base/package.json')
    tryAddAnchor(resolvers[1], '@deepseek-ai/dsh-web-app/package.json')
  }

  cachedResolvers = resolvers
  return resolvers
}

export function tryResolveRuntimeModulePath(specifier) {
  for (const resolver of getResolvers()) {
    try {
      return resolver.resolve(specifier)
    } catch {
      // Continue trying sibling bundle anchors.
    }
  }
  return null
}

export function resolveRuntimeModuleUrl(specifier) {
  const resolved = tryResolveRuntimeModulePath(specifier)
  if (!resolved) {
    throw new Error(`Unable to resolve DSH runtime module: ${specifier}`)
  }
  return pathToFileURL(resolved).href
}
