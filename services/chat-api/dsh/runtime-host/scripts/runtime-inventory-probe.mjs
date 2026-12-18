import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { KernelRuntime } from '../src/kernel-runtime.mjs'

// The isolated candidate has a different checkout root. Compare only local
// source modules relative to this host, preserving file URLs and subpaths.
const source = join(import.meta.dirname, '..', 'src') + sep
const sourceUrl = pathToFileURL(source).href
function moduleIdentity(name) {
  if (name.startsWith(sourceUrl)) return 'file:./src/' + name.slice(sourceUrl.length)
  if (name.startsWith(source)) return './src/' + name.slice(source.length).split(sep).join('/')
  return name
}

const root = await mkdtemp(join(tmpdir(), 'askai-dsh-inventory-'))
const runtime = new KernelRuntime({
  runtimeId: 'upgrade-inventory',
  isolationKey: 'upgrade:inventory',
  profileVersion: 'upgrade-inventory-v1',
  storageRoot: root,
  modelProfile: {
    profileVersion: 'upgrade-inventory-v1',
    modelInstanceId: 'upgrade-inventory-model',
    modelName: 'upgrade-inventory-model',
    gatewayUrl: 'http://127.0.0.1:9/model',
    accessToken: 'UPGRADE_INVENTORY_MODEL_TOKEN',
    toolProfile: {
      gatewayUrl: 'http://127.0.0.1:9/tools',
      accessToken: 'UPGRADE_INVENTORY_TOOL_TOKEN',
      tools: [],
      nativeReplacements: [],
    },
  },
})

try {
  await runtime.start()
  const ordinary = await runtime.createSession({ sessionId: 'ordinary' })
  const code = await runtime.createSession({ sessionId: 'code', presetId: 'code', cwd: root })
  const desktopNative = await runtime.createSession({
    sessionId: 'desktop-native',
    presetId: 'askai-desktop-native',
  })
  const ordinaryContracts = await runtime.upgradeContractInventory('ordinary')
  const codeContracts = await runtime.upgradeContractInventory('code')
  const desktopNativeContracts = await runtime.upgradeContractInventory('desktop-native')
  const inventory = runtime.pluginInventory().official
  process.stdout.write(`${JSON.stringify({
    dshVersion: inventory.dshVersion,
    overlayVersion: inventory.overlayVersion,
    enabledModules: inventory.entries
      .filter(entry => entry.enabled)
      .map(entry => moduleIdentity(entry.moduleName))
      .sort(),
    presets: {
      ordinary: {
        id: ordinary.presetId,
        modelTools: ordinary.modelTools,
        capabilityTools: ordinary.capabilityTools,
        toolContracts: ordinaryContracts,
      },
      code: {
        id: code.presetId,
        modelTools: code.modelTools,
        capabilityTools: code.capabilityTools,
        toolContracts: codeContracts,
      },
      desktopNative: {
        id: desktopNative.presetId,
        modelTools: desktopNative.modelTools,
        capabilityTools: desktopNative.capabilityTools,
        toolContracts: desktopNativeContracts,
      },
    },
  })}\n`)
} finally {
  await runtime.dispose()
  await rm(root, { recursive: true, force: true })
}
