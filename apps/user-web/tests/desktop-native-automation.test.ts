import './browser-reveal.test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { effectScope, reactive } from 'vue'
import { desktopAutomationMessages } from '../src/locales/desktop-automation'
import { desktopAutomationEn } from '../src/locales/desktop-automation/en'
import { desktopAutomationZh } from '../src/locales/desktop-automation/zh'
import {
  groupToolCapability,
  toolActionLabelKey,
  toolCapabilityKeys,
  toolDisplayName,
} from '../src/features/execution-v3/domain/repeatedToolCalls'
import { localizedKnownInternalToolLabel } from '../src/features/execution-v3/domain/internalToolLabels'
import type { ExecutionItemV3 } from '../src/features/execution-v3/domain/model'
import {
  hasNativeDesktopAutomation,
  nativeCuaPermissions,
  nativeDshSession,
  nativeEmbeddedBrowser,
} from '../src/platform/nativeAutomationBridge'
import {
  isCuaPermissionTriggerEvent,
  missingMacCuaPermissions,
} from '../src/composables/desktop-native/cuaPermissionState'
import { isServerRunUnattached } from '../src/composables/desktop-native/paneRunAttachment'
import { useDshNativeSessionRuntime } from '../src/composables/desktop-native/useDshNativeSessionRuntime'
import type { DshExecutionEvent } from '../src/platform/types'

const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

// 1. Locale parity and language purity
const enKeys = Object.keys(desktopAutomationEn).sort()
const zhKeys = Object.keys(desktopAutomationZh).sort()
assert.deepEqual(enKeys, zhKeys, 'en and zh desktop automation locale keys must match 1:1')
for (const key of enKeys) {
  const enVal = (desktopAutomationEn as Record<string, string>)[key]
  const zhVal = (desktopAutomationZh as Record<string, string>)[key]
  const pair = (desktopAutomationMessages as Record<string, { zh: string; en: string }>)[key]
  assert.ok(enVal.length > 0, `en locale value for ${key} must be non-empty`)
  assert.ok(zhVal.length > 0, `zh locale value for ${key} must be non-empty`)
  assert.equal(CJK_PATTERN.test(enVal), false, `en locale value for ${key} must not contain CJK`)
  assert.deepEqual(pair, { zh: zhVal, en: enVal })
}

// 2. Tool capability classification for native Browser MCP and CUA
function makeToolItem(id: string, name: string, status: 'running' | 'completed' = 'completed'): ExecutionItemV3 {
  return {
    id,
    kind: 'tool',
    status,
    startedSeq: 1,
    updatedSeq: 2,
    payload: { name },
  } as ExecutionItemV3
}

const cuaItem = makeToolItem('t1', 'cua')
const mcpNavItem = makeToolItem('t2', 'mcp__chrome-devtools-mcp__navigate_page')
const mcpSnapItem = makeToolItem('t3', 'mcp__chrome-devtools-mcp__take_snapshot')
assert.equal(toolActionLabelKey(cuaItem), 'execution.v3.activity.use_computer')
assert.equal(toolActionLabelKey(mcpNavItem), 'execution.v3.activity.use_browser')
assert.deepEqual(toolCapabilityKeys([mcpNavItem, mcpSnapItem, cuaItem]), [
  'execution.v3.activity.use_browser',
  'execution.v3.activity.use_computer',
])
assert.equal(groupToolCapability([mcpNavItem, mcpSnapItem, cuaItem]), 'execution.v3.activity.use_browser')
assert.equal(
  toolActionLabelKey({ ...makeToolItem('t4', 'run_code', 'running'), payload: { name: 'run_code', args: { code: 'await tools.mcp__chrome-devtools-mcp__navigate_page({ pageId: 1 })' } } }),
  'execution.v3.activity.use_browser',
)
assert.equal(
  toolActionLabelKey({ ...makeToolItem('t5', 'run_code', 'running'), payload: { name: 'run_code', args: { code: 'const cua = connectCua(() => tools.cua)' } } }),
  'execution.v3.activity.use_computer',
)

// 3. Web fallback safety when __ASKAI_ELECTRON__ is absent
;(globalThis as any).window = {}
assert.equal(hasNativeDesktopAutomation(), false)
assert.equal((await nativeEmbeddedBrowser.getState('s1')).url, 'about:blank')
assert.equal((await nativeCuaPermissions.status()).supported, false)
assert.equal(await nativeDshSession.attach('conv-1'), null)

// 4. Desktop bridge & useDshNativeSessionRuntime lifecycle
let eventHandler: ((sessionId: string, event: DshExecutionEvent) => void) | null = null
let capturedAnswers: unknown = null
;(globalThis as any).window = {
  __ASKAI_ELECTRON__: {
    embeddedBrowser: {
      getState: async (sessionId = 'default') => ({
        sessionId,
        open: true,
        visible: true,
        activeTabId: 'tab-1',
        url: 'https://example.com',
        title: 'Example',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        tabs: [],
      }),
    },
    dshNativeSession: {
      create: async (draftId: string, title: string, modelId?: string) => ({
        conversation_id: 'conv-native-1',
        kernel_session_id: 'dsh-native-1',
        runtime_id: 'rt-1',
        profile_version: 'pf-1',
        model_instance_id: modelId || 'model-1',
        preset_id: 'askai-desktop-native' as const,
        sandbox_root: '/tmp/sandbox-1',
        title,
        draft_id: draftId,
      }),
      attach: async () => null,
      send: async () => ({ accepted: true, messageId: 'msg-native-1' }),
      cancel: async () => ({ accepted: true, turn_pending: false, jobs_pending: false, runtime_recovered: false }),
      subscribe: async () => ({ subscribed: true }),
      unsubscribe: async () => ({ unsubscribed: true }),
      onEvent: (fn: (sessionId: string, event: DshExecutionEvent) => void) => {
        eventHandler = fn
        return () => {
          eventHandler = null
        }
      },
      approvals: async () => [],
      decideApproval: async () => ({ decided: true }),
      questions: async () => [],
      answerQuestion: async (_sid: string, _qid: string, answers: unknown) => {
        capturedAnswers = answers
        return { answered: true }
      },
    },
  },
}

assert.equal(hasNativeDesktopAutomation(), true)
const reactiveAnswer = reactive([{ id: 'q1', selected: ['opt-a'] }])
await nativeDshSession.answerQuestion('dsh-native-1', 'q-1', reactiveAnswer)
assert.deepEqual(capturedAnswers, [{ id: 'q1', selected: ['opt-a'] }])

const appliedEvents: DshExecutionEvent[] = []
let boundMessageId = ''
let finished = false
const browserOpenedFor: string[] = []

const scope = effectScope()
await scope.run(async () => {
  const runtime = useDshNativeSessionRuntime(
    {
      beginExternalTurn: () => ({
        bindMessageId: (id: string) => {
          boundMessageId = id
        },
        apply: (event: DshExecutionEvent) => {
          appliedEvents.push(event)
        },
        setCodeChanges: () => {},
        finish: () => {
          finished = true
        },
      }),
    },
    target => browserOpenedFor.push(target),
  )

  await runtime.send('pane-1', 'Open example.com and summarize', 'deepseek-chat')
  assert.equal(boundMessageId, 'msg-native-1')
  assert.equal(runtime.stateFor('pane-1').busy, true)
  assert.ok(eventHandler, 'native session runtime must subscribe to IPC event stream')

  eventHandler!('dsh-native-1', {
    stream_seq: 1,
    type: 'item.started',
    item_kind: 'tool',
    item_id: 'tool-1',
    payload: { name: 'mcp__chrome-devtools-mcp__navigate_page' },
  } as unknown as DshExecutionEvent)
  assert.deepEqual(browserOpenedFor, ['conv-native-1'])

  eventHandler!('dsh-native-1', {
    stream_seq: 2,
    type: 'run.completed',
    payload: {},
  } as unknown as DshExecutionEvent)
  assert.equal(finished, true)
  assert.equal(runtime.stateFor('pane-1').busy, false)
  assert.equal(appliedEvents.length, 2)
})
scope.stop()

// 5. Post-turn composer recovery: attached desktop sessions ignore lagging server active_run projection
const serverRunning = new Set(['conv-native-1'])
assert.equal(
  isServerRunUnattached({
    sessionId: 'conv-native-1',
    serverRunningSessionIds: serverRunning,
    running: false,
    hasForeignRun: false,
    hasAttachedDesktopSession: true,
  }),
  false,
  'locally attached desktop session must not block composer while server projection flushes run.completed',
)
assert.equal(
  isServerRunUnattached({
    sessionId: 'conv-native-1',
    serverRunningSessionIds: serverRunning,
    running: false,
    hasForeignRun: false,
    hasAttachedDesktopSession: false,
  }),
  true,
  'unattached session with active server run must remain blocked',
)

// 6. CUA permission state & just-in-time trigger detection
const baseSnapshot = { supported: true, provider: 'macos', ptcPersistent: true, applications: { allowedApps: [], blockedApps: [], durable: true }, applicationIcons: {} }
assert.deepEqual(missingMacCuaPermissions({ ...baseSnapshot, platform: 'darwin', systemStatus: { accessibility: false, screenRecording: true } }), ['accessibility'])
assert.deepEqual(missingMacCuaPermissions({ ...baseSnapshot, platform: 'win32', systemStatus: { accessibility: false, screenRecording: false } }), [])
assert.equal(isCuaPermissionTriggerEvent({ item_kind: 'tool', payload: { name: 'cua' } } as unknown as DshExecutionEvent), true)

// 7. Persistent PTC run_code capability & non-leaking tool labels
const ptcFollowUpCua = { id: 'ptc-2', kind: 'tool', status: 'completed', payload: { name: 'run_code', args: { description: 'Read AX tree of new Untitled document', code: 'win.getAccessibilityTree()' } } } as ExecutionItemV3
const ptcBrowser = { id: 'ptc-3', kind: 'tool', status: 'completed', payload: { name: 'run_code', args: { description: 'Capture page snapshot', code: 'await tools.mcp__chrome-devtools-mcp__take_snapshot()' } } } as ExecutionItemV3
assert.equal(toolActionLabelKey(ptcFollowUpCua), 'execution.v3.activity.use_computer')
assert.equal(toolActionLabelKey(ptcBrowser), 'execution.v3.activity.use_browser')
assert.equal(localizedKnownInternalToolLabel('run_code', toolDisplayName(ptcFollowUpCua)), '')

// 8. Wiring assertions
const appVue = readFileSync('src/App.vue', 'utf8')
const appChatPanesVue = readFileSync('src/components/AppChatPanes.vue', 'utf8')
const chatWindowVue = readFileSync('src/components/ChatWindow.vue', 'utf8')
const activityItemVue = readFileSync('src/features/execution-v3/components/ActivityItem.vue', 'utf8')
assert.match(appVue, /useDshNativeSessionRuntime/)
assert.match(appChatPanesVue, /isServerRunUnattached/)
assert.match(chatWindowVue, /EmbeddedBrowserSplitWorkspace/)
assert.match(chatWindowVue, /CuaPermissionGuideCard/)
assert.match(activityItemVue, /<ToolScreenshotStrip/)

console.log('Desktop native Browser Use + Computer Use frontend contract passed')
