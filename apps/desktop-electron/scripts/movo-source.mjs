import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Resolve only this MOVO checkout or an explicitly supplied source checkout. */
export function resolveMovoSource() {
  const root = resolve(process.env.MOVO_SOURCE_DIR || fileURLToPath(new URL('../../..', import.meta.url)))
  for (const path of ['apps/user-web/package.json', 'services/chat-api/dsh/runtime-host/package.json']) {
    if (!existsSync(resolve(root, path))) throw new Error(`Invalid MOVO source: missing ${path}`)
  }
  return root
}
