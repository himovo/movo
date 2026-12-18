import { checkBrowserTarget } from "./browser-artifact-guard.mjs"
import { capabilityTools } from '../official-host/ptc-registry.mjs'
import { fileURLToPath } from 'node:url'
import { SessionResources } from '@deepseek-ai/dsh-experimental-browser-use-runtime'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { createScope } from '@deepseek-ai/dsh-scope'
import { ASKAI_DESKTOP_NATIVE_PRESET_ID } from './desktop-native-preset.mjs'
import { tryResolveRuntimeModulePath } from './module-resolver.mjs'

export const name = 'askai-embedded-browser-mcp'
export const inject = ['browserUse', 'agents', 'tools', 'systemPrompt', 'workingDirectory']

const SERVER_NAME = 'chrome-devtools-mcp'
const TOOL_PREFIX = `mcp__${SERVER_NAME}__`
const RESOURCE_TOOLS = new Set([
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
])

const EMBEDDED_BROWSER_GUIDANCE = [
  'Embedded Browser Guidance:',
  '- The chrome-devtools-mcp tools control MOVO\'s right-side embedded browser pane for this conversation, preserving user login sessions across turns.',
  '- Prefer embedded browser tools over shell curl/scrapers when interacting with web applications, authenticated dashboards, or client-rendered pages.',
  '- Both you and the user share this live embedded browser pane without exclusive mode locks.',
  '- A click or key timeout does not prove that the event was never dispatched. The page may already have started a side effect. Re-observe the explicit target and check its resulting state before considering another action; never blindly retry submission, upload, payment, or another non-idempotent action.',
  '- If a target closes during an action, report the outcome as interrupted or uncertain unless its result is verified. Never replay the action into a surviving or newly created tab, and never reuse the closed page ID.',
  '- Never attempt to solve or bypass CAPTCHAs, QR logins, SMS verification codes, or anti-bot challenges.',
  '- Whenever a page requires login, QR scan, 2FA, CAPTCHA, payment, or irreversible submission confirmation, call ask_user_question to pause and invite the user to complete or confirm the step directly in the embedded browser pane.',
].join('\n')

function buildSessionWsEndpoint(endpointBaseUrl, token, sessionId) {
  const base = String(endpointBaseUrl || '').replace(/\/+$/, '')
  return `${base}/cdp/session/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(token)}`
}

function shouldAttachEmbeddedBrowser(agent, config) {
  if (!config?.endpointBaseUrl || !config?.token) return false
  return agent?.session?.header?.agentPreset === ASKAI_DESKTOP_NATIVE_PRESET_ID
}

export function apply(ctx, config = {}) {
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory === undefined) {
    throw new Error(`${SERVER_NAME}: browser MCP requires a working-directory provider`)
  }
  const cliPath = tryResolveRuntimeModulePath('chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js')
  if (!cliPath) {
    throw new Error('Unable to resolve chrome-devtools-mcp CLI entry')
  }

  let resources
  const clients = new Map()
  let stopping = false
  let refreshingMasks = false

  const refreshInactiveMasks = () => {
    if (stopping || refreshingMasks) return
    refreshingMasks = true
    try {
      for (const [agent, state] of clients) {
        if (state.status === 'ready') continue
        const inherited = capabilityTools(ctx.tools, agent).filter(tool => tool.name.startsWith(TOOL_PREFIX))
        if (inherited.length === 0) continue
        state.mask ??= createScope(ctx, agent)
        state.mask.ctx.tools.restrict({ deny: inherited.map(tool => tool.name) })
      }
    } finally {
      refreshingMasks = false
    }
  }

  ctx.effect(function* () {
    yield ctx.browserUse.register(SERVER_NAME)
    resources = new SessionResources(ctx, {
      label: SERVER_NAME,
      exclusive: false,
      async open(agent, signal) {
        const scope = createScope(ctx, agent)
        let cancellation
        const cancel = () => { cancellation = scope.dispose() }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          signal.throwIfAborted()
          scope.ctx.on('tools/execute', async (exec, next) => {
            if (!exec.name.startsWith(TOOL_PREFIX)) return next()
            if (exec.agent !== agent) {
              if (capabilityTools(ctx.tools, exec.agent).find(tool => tool.name === exec.name) !== capabilityTools(ctx.tools, agent).find(tool => tool.name === exec.name)) {
                return next()
              }
              throw new Error(`${SERVER_NAME}: browser tool belongs to another Session`)
            }
            return next()
          })
          const wsEndpoint = buildSessionWsEndpoint(config.endpointBaseUrl, config.token, agent.id)
          const childEnv = typeof process.versions.electron === 'string'
            ? { ELECTRON_RUN_AS_NODE: '1' }
            : undefined
          const sessionDirectory = await workingDirectory.ensure(agent, signal)
          await scope.ctx.plugin(McpClient, McpClient.Config({
            transport: 'stdio',
            serverName: SERVER_NAME,
            command: process.execPath,
            args: [fileURLToPath(new URL('./embedded-browser-launcher.mjs', import.meta.url)), cliPath, '--no-usage-statistics', '--no-performance-crux', '--ws-endpoint', wsEndpoint, '--filesystem-root', sessionDirectory],
            ...(childEnv ? { env: childEnv } : {}),
            cwd: sessionDirectory,
            ...(config.toolCallTimeoutMs ? { toolCallTimeoutMs: config.toolCallTimeoutMs } : {}),
            failOnStartupError: true,
            reconnect: { enabled: false },
          }))
          signal.throwIfAborted()
          return {
            value: scope,
            close() {
              clients.delete(agent)
              return scope.dispose()
            },
          }
        } catch (error) {
          await (cancellation ?? scope.dispose())
          throw error
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      },
    })
    yield async () => {
      stopping = true
      await resources.dispose()
      clients.clear()
    }
  }, `${SERVER_NAME}.sessions`)

  ctx.on('agent/created', async ({ agent, signal }) => {
    const eligible = shouldAttachEmbeddedBrowser(agent, config) && resources.available(agent)
    const state = { status: eligible ? 'ready' : 'inactive', mask: undefined }
    agent.ctx.effect(() => async () => {
      clients.delete(agent)
      await state.mask?.dispose()
    }, `${SERVER_NAME}.activation`)
    if (!eligible) {
      clients.set(agent, state)
      refreshInactiveMasks()
      return
    }
    await resources.get(agent, signal)
    clients.set(agent, state)
  }, { prepend: true })

  ctx.on('tools/change', refreshInactiveMasks)

  ctx.on('tools/execute', async (exec, next) => {
    const ownResource = RESOURCE_TOOLS.has(exec.name)
      && typeof exec.arguments === 'object'
      && exec.arguments !== null
      && exec.arguments.server === SERVER_NAME
    if (!exec.name.startsWith(TOOL_PREFIX) && !ownResource) return next()
    checkBrowserTarget(exec.name.slice(TOOL_PREFIX.length), exec.arguments)
    const agent = exec.agent
    if (agent === undefined || clients.get(agent)?.status !== 'ready') {
      throw new Error(`${SERVER_NAME}: browser tool is unavailable in this Session`)
    }
    return resources.run(agent, exec.signal, async (_scope, combined) => {
      const original = exec.signal
      exec.signal = combined
      try {
        return await next()
      } finally {
        exec.signal = original
      }
    })
  })

  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembly = await next()
    if (agent === undefined || clients.get(agent)?.status !== 'ready') {
      return {
        ...assembly,
        sections: assembly.sections.filter(section => section.name !== `mcp:${SERVER_NAME}`),
      }
    }
    return {
      ...assembly,
      sections: [
        ...assembly.sections,
        {
          name: 'deployment:embedded-browser-guidance',
          order: 85,
          text: EMBEDDED_BROWSER_GUIDANCE,
        },
      ],
    }
  })
}
