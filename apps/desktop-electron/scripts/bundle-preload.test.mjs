import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

test('sandbox preload bundles local modules and only requires Electron', async () => {
  const result = await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: ['src/preload/index.ts'],
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
    write: false, metafile: true,
  })
  const external = Object.values(result.metafile.outputs).flatMap(output => output.imports)
  assert.ok(external.length > 0)
  assert.ok(external.every(item => item.path === 'electron' && item.external))
  assert.match(result.outputFiles[0].text, /__ASKAI_ELECTRON__/)
  assert.doesNotMatch(result.outputFiles[0].text, /require\(["']\.\//)
})
