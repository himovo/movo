import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

export async function bundlePreload() {
  await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: ['src/preload/browser_dialogs.ts'],
    outfile: 'dist/preload/browser_dialogs.js',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    sourcemap: true,
  })
  await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: ['src/preload/index.ts'],
    outfile: 'dist/preload/index.js',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    sourcemap: true,
  })
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await bundlePreload()
