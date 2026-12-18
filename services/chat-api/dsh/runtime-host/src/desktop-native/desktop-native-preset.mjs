import { resolve } from 'node:path'
import { NATIVE_COMPACTION_CONFIG } from '../official-host/compaction-config.mjs'
import { ASKAI_DESKTOP_NATIVE_LABELS } from './desktop-native.locale.mjs'

export const ASKAI_DESKTOP_NATIVE_PRESET_ID = 'askai-desktop-native'
export const DESKTOP_LEGACY_DENIED_TOOLS = Object.freeze([])

export function buildDesktopNativePresetRow({ askaiPresetRoot, locale = 'en', windowsCua = false }) {
  const labels = ASKAI_DESKTOP_NATIVE_LABELS[locale] ?? ASKAI_DESKTOP_NATIVE_LABELS.en
  const personaPluginPath = resolve(
    askaiPresetRoot,
    '..',
    '..',
    'src',
    'official-host',
    'enterprise-preset-plugin.mjs',
  )

  return {
    id: 'preset-askai-desktop-native',
    name: '@deepseek-ai/dsh-agent-preset',
    config: {
      id: ASKAI_DESKTOP_NATIVE_PRESET_ID,
      name: labels.name,
      description: labels.description,
      order: 1,
      plugins: [
        { id: 'askai-enterprise-persona', name: personaPluginPath },
        ...(windowsCua ? [{
          id: 'windows-cua-guidance',
          name: resolve(askaiPresetRoot, '..', '..', 'src', 'desktop-native', 'windows-cua-guidance.mjs'),
        }] : []),
        {
          id: 'agent-instructions',
          name: '@deepseek-ai/dsh-agent-instructions',
          config: { maxBytes: 65536 },
        },
        { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
        {
          id: 'tool-bash',
          name: '@deepseek-ai/dsh-tool-bash',
          disabled: process.platform === 'win32',
        },
        {
          id: 'tool-pwsh',
          name: '@deepseek-ai/dsh-tool-pwsh',
          disabled: process.platform !== 'win32',
        },
        {
          id: 'tool-fs',
          name: '@deepseek-ai/dsh-tool-fs',
          config: { applyPatch: false },
        },
        {
          id: 'tool-fs-search',
          name: '@deepseek-ai/dsh-tool-fs-search',
          config: { sampleOverCapGlobResults: false },
        },
        { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
        { id: 'skill-filesystem', name: '@deepseek-ai/dsh-skill-filesystem' },
        { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' },
        {
          id: 'compaction',
          name: 'cordis:group',
          group: true,
          isolate: {
            compaction: true,
            toolResultPruner: true,
          },
          config: [
            {
              id: 'compaction-basic',
              name: '@deepseek-ai/dsh-compaction-basic',
              config: { ...NATIVE_COMPACTION_CONFIG },
            },
            { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
            {
              id: 'tool-result-pruner',
              name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
              config: { thresholdChars: 8192, headChars: 4096, tailChars: 1024 },
            },
          ],
        },
        {
          id: 'delegation',
          name: 'cordis:group',
          group: true,
          isolate: { workflowEngine: true },
          config: [
            {
              id: 'tool-subagent-control',
              name: '@deepseek-ai/dsh-tool-subagent-control',
              config: { interrupt: false },
            },
            {
              id: 'tool-subagent',
              name: '@deepseek-ai/dsh-tool-subagent',
              config: {
                provider: 'spawn',
                toolName: 'subagent',
                modelSelection: true,
                modelDiscovery: true,
              },
            },
            {
              id: 'tool-subagent-fork',
              name: '@deepseek-ai/dsh-tool-subagent',
              config: { provider: 'fork', toolName: 'subagent_fork' },
            },
          ],
        },
        { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
        {
          id: 'tool-todo',
          name: '@deepseek-ai/dsh-tool-todo',
          config: { allowParallelInProgress: true },
        },
        {
          id: 'tool-web',
          name: '@deepseek-ai/dsh-tool-web',
          config: { fetch: true, searchMaxResults: 8, searchTimeoutMs: 60000 },
        },
        { id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' },
        {
          id: 'present',
          name: '@deepseek-ai/dsh-tool-present',
          config: { maxFiles: 8 },
        },
        { id: 'tool-document', name: '@deepseek-ai/dsh-tool-document' },
      ],
    },
  }
}
