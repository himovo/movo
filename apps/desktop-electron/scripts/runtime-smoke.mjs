import { spawnSync } from 'node:child_process'
import electron from 'electron'
import { runtimeNode, useElectronNode } from './runtime-node.mjs'

// Use the same host as dev, including Electron's bundled Node on older shells.
const result = spawnSync(electron, ['.', '--dsh-runtime-smoke'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    MOVO_DSH_NODE_EXECUTABLE: runtimeNode,
    MOVO_DSH_ELECTRON_AS_NODE: useElectronNode ? '1' : '',
  },
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
