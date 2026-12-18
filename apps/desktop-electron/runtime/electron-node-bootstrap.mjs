import { pathToFileURL } from 'node:url'

import { configureElectronNodeChildren } from './electron-node-children.mjs'
import { installHiddenWindowsChildProcesses } from './windows-hidden-child-processes.mjs'

const runtimeEntry = process.env.MOVO_DSH_RUNTIME_ENTRY
if (!runtimeEntry) throw new Error('MOVO_DSH_RUNTIME_ENTRY is required')

delete process.env.MOVO_DSH_RUNTIME_ENTRY
configureElectronNodeChildren()
installHiddenWindowsChildProcesses()
await import(pathToFileURL(runtimeEntry).href)
