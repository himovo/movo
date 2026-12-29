import { recoverDesktopTurn } from '../src/platform/nativeAutomationBridge'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { stopChatGeneration, type StoppableChatPane } from '../src/composables/chatCancellation'
import { cancelChat, startChatStream } from '../src/composables/useChatStream'
import { followRestoredTurn, ownsRestoredTurn } from '../src/composables/resumedTurnPolling'
import { checkSilentTurn, stopDesktopTurn } from '../src/composables/desktopTurnStop'
import { createExecutionStoreV3 } from '../src/features/execution-v3/stores/executionStore'
import { elapsedRunMs } from '../src/features/execution-v3/domain/runTiming'
import type { ChatRuntimePane, ExternalTurnHandle } from '../src/composables/useChatRuntimeStore'

const root = process.cwd()
const runtime = readFileSync(resolve(root, 'src/composables/useChatRuntimeStore.ts'), 'utf8')
const cancellation = readFileSync(resolve(root, 'src/composables/chatCancellation.ts'), 'utf8')
const appChatPane = readFileSync(resolve(root, 'src/components/AppChatPane.vue'), 'utf8')
const actionButton = readFileSync(resolve(root, 'src/components/chat/ComposerActionButton.vue'), 'utf8')
const executionView = readFileSync(resolve(root, 'src/features/execution-v3/components/ExecutionViewV3.vue'), 'utf8')
const localeMessages = readFileSync(resolve(root, 'src/locales/messages.ts'), 'utf8')

assert.ok(runtime.includes('stopChatGeneration(pane'), 'runtime store must delegate cancellation')
assert.ok(cancellation.includes('pane.stopping = true'), 'stop must expose a stopping phase')
assert.ok(cancellation.includes('const cancelled = await cancelChat'), 'stop must await server acknowledgement')
assert.ok(!cancellation.includes('1200'), 'stop must not optimistically time out after 1.2 seconds')
assert.ok(!cancellation.includes("type: 'run.cancelled'"), 'frontend must not forge a terminal cancellation event')
assert.ok(cancellation.includes('await handle.ready'), 'stop must wait for authoritative response headers')
assert.ok(!cancellation.includes('attempt < 50'), 'stop must not poll for a server identity')
assert.ok(
  cancellation.indexOf('const cancelled = await cancelChat') < cancellation.lastIndexOf('releaseStoppedPane(pane, setRunning)'),
  'the composer may unlock only after cancellation is acknowledged',
)
assert.ok(appChatPane.includes(':stopping="pane.stopping || codeState.stopping || nativeState.stopping"'), 'chat, Code and desktop native stopping state must reach the visible composer')
assert.match(actionButton, /v-if="running" class="composer-action__ring"/, 'a running task must render the outer progress ring')
assert.match(actionButton, /width: 40px;[\s\S]*width: 32px;/, 'the progress ring must remain visible outside the stop button')
assert.match(executionView, /class="execution-v3-thinking">\{\{ t\('execution\.v3\.thinking'\) \}\}<\/span>/, 'a live task without activity rows must show an explicit thinking label')
assert.match(executionView, /animation:thinking-sheen 1\.7s linear infinite/, 'the full thinking label must use the running sheen')
assert.doesNotMatch(executionView, /execution-v3-placeholder-dot/, 'the thinking state must not render a separate loading icon')
assert.match(localeMessages, /'execution\.v3\.thinking': \{ zh: '思考中\.\.\.', en: 'Thinking\.\.\.' \}/, 'thinking copy must keep equivalent Chinese and English ellipses')

test('stream readiness waits for authoritative response headers', async () => {
  const originalFetch = globalThis.fetch
  let resolveFetch!: (response: Response) => void
  globalThis.fetch = (() => new Promise<Response>((resolve) => { resolveFetch = resolve })) as typeof fetch
  try {
    const handle = startChatStream({ messages: [] }, () => undefined)
    let ready = false
    handle.ready.then(() => { ready = true })
    await Promise.resolve()
    assert.equal(ready, false)

    resolveFetch(new Response('', {
      status: 200,
      headers: { 'X-Session-Id': 'conversation-a', 'X-Message-Id': 'message-a' },
    }))
    await handle.ready
    assert.equal(handle.sessionId, 'conversation-a')
    assert.equal(handle.messageId, 'message-a')
    await handle.done
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('stream readiness also settles when request setup fails', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => { throw new Error('offline') }) as typeof fetch
  try {
    const handle = startChatStream({ messages: [] }, () => undefined)
    const done = handle.done.catch(() => undefined)
    await handle.ready
    await done
    assert.equal(handle.sessionId, null)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('heartbeat keeps a quiet stream alive and missing heartbeats disconnect it', async () => {
  const originalFetch = globalThis.fetch
  let streamController!: ReadableStreamDefaultController<Uint8Array>
  globalThis.fetch = (async (_url, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) { streamController = controller },
    })
    init?.signal?.addEventListener('abort', () => streamController.error(new Error('aborted')), { once: true })
    return new Response(body, {
      status: 200,
      headers: { 'X-Chat-Heartbeat-Seconds': '0.01' },
    })
  }) as typeof fetch
  try {
    const handle = startChatStream({ messages: [] }, () => undefined)
    await handle.ready
    streamController.enqueue(new TextEncoder().encode('\n'))
    await new Promise(resolve => setTimeout(resolve, 15))
    streamController.enqueue(new TextEncoder().encode('\n'))
    await assert.rejects(handle.done, /Chat stream connection lost/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('cancellation requires the API business acknowledgement', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response(
      JSON.stringify({ code: 404, message: 'session_not_found' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch
    assert.equal(await cancelChat('conversation-a'), false)

    globalThis.fetch = (async () => new Response(
      JSON.stringify({ code: 0, message: 'ok' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch
    assert.equal(await cancelChat('conversation-a'), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

function makePane() {
  let aborted = false
  const handle = {
    sessionId: 'conversation-a',
    messageId: 'message-a',
    ready: Promise.resolve(),
    done: Promise.resolve(),
    abort: () => { aborted = true },
  }
  const pane: StoppableChatPane = {
    sessionId: 'conversation-a',
    messages: [{ _id: 'assistant-a', role: 'assistant', _backendSid: 'conversation-a' }],
    stopping: false,
    operationId: 1,
    activeStream: handle,
    abortController: new AbortController(),
    authResumeController: null,
    activeAssistantMessageId: 'assistant-a',
    activeAuthToken: 'token-a',
  }
  return { pane, handle, wasAborted: () => aborted }
}

test('acknowledged cancellation unlocks the pane and aborts its local stream', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ code: 0, message: 'ok' }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )) as typeof fetch
  try {
    const { pane, wasAborted } = makePane()
    const runningStates: boolean[] = []
    assert.equal(await stopChatGeneration(pane, (running) => runningStates.push(running)), true)
    assert.equal(pane.activeStream, null)
    assert.equal(pane.stopping, false)
    assert.equal(wasAborted(), true)
    assert.deepEqual(runningStates, [false])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('rejected cancellation preserves the active pane lock for a safe retry', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ code: 503, message: 'turn_still_stopping' }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )) as typeof fetch
  try {
    const { pane, handle, wasAborted } = makePane()
    const runningStates: boolean[] = []
    assert.equal(await stopChatGeneration(pane, (running) => runningStates.push(running)), false)
    assert.equal(pane.activeStream, handle)
    assert.equal(pane.stopping, false)
    assert.equal(wasAborted(), false)
    assert.deepEqual(runningStates, [])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('stopping preflight work invalidates the pending operation without calling the API', async () => {
  const originalFetch = globalThis.fetch
  let fetched = false
  globalThis.fetch = (async () => {
    fetched = true
    throw new Error('unexpected fetch')
  }) as typeof fetch
  try {
    const { pane } = makePane()
    pane.activeStream = null
    const runningStates: boolean[] = []
    assert.equal(await stopChatGeneration(pane, (running) => runningStates.push(running)), true)
    assert.equal(pane.operationId, 2)
    assert.equal(pane.stopping, false)
    assert.equal(fetched, false)
    assert.deepEqual(runningStates, [false])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a failed stream without a server identity releases local running state', async () => {
  const { pane, wasAborted } = makePane()
  pane.sessionId = null
  pane.messages = [{ _id: 'assistant-a', role: 'assistant' }]
  pane.activeStream!.sessionId = null
  const runningStates: boolean[] = []
  assert.equal(await stopChatGeneration(pane, (running) => runningStates.push(running)), true)
  assert.equal(pane.operationId, 2)
  assert.equal(pane.activeStream, null)
  assert.equal(pane.stopping, false)
  assert.equal(wasAborted(), true)
  assert.deepEqual(runningStates, [false])
})

test('late history writes are rechecked without following a newer turn', async () => {
  const { reconcileFinishedTurn } = await import('../src/composables/chatRuntimeRefresh')
  let current: string | undefined = 'old'
  let count = 0
  const refresh = async () => { if (++count === 2) current = undefined }
  await reconcileFinishedTurn(() => current, refresh, async () => {})
  assert.equal(count, 2)
  current = 'old'
  await reconcileFinishedTurn(() => current, refresh, async () => { current = 'new' })
  assert.equal(count, 2)
  await reconcileFinishedTurn(() => current, refresh, async () => {})
  assert.equal(count, 5)
})

test('restored turns without stream handles require a scoped cancellation acknowledgement', async () => {
  const originalFetch = globalThis.fetch
  const calls: unknown[] = []
  globalThis.fetch = (async (_url, init) => {
    calls.push(JSON.parse(String(init?.body)))
    return Response.json({ code: calls.length === 1 ? 503 : 0 })
  }) as typeof fetch
  try {
    const { pane } = makePane()
    pane.activeStream = null
    pane.resumedRun = { conversationId: 'conversation-a', messageId: 'message-a' }
    const states: boolean[] = []
    assert.equal(await stopChatGeneration(pane, v => states.push(v)), false)
    assert.deepEqual(states, [])
    assert.equal(await stopChatGeneration(pane, v => states.push(v)), true)
    assert.deepEqual(calls[0], { session_id: 'conversation-a', expected_message_id: 'message-a' })
    assert.deepEqual(states, [false])
  } finally { globalThis.fetch = originalFetch }
})

test('a late stop acknowledgement cannot release a successor', async () => {
  const { pane } = makePane()
  pane.activeStream = null
  let resolve!: (value: boolean) => void
  pane.resumedRun = { conversationId: 'conversation-a', messageId: 'message-a',
    stopDesktop: () => new Promise(done => { resolve = done }) }
  const pending = stopChatGeneration(pane, () => assert.fail('successor released'))
  pane.operationId++
  pane.activeAssistantMessageId = 'next'
  resolve(true)
  await pending
  assert.equal(pane.activeAssistantMessageId, 'next')
})


test('old recovered poll completion cannot apply terminal data to its successor', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  const pane = { abortController: controller, sessionId: 's', activeAssistantMessageId: 'old' } as ChatRuntimePane
  const assistant = { _id: 'old', role: 'assistant' as const, content: '' }
  const store = createExecutionStoreV3()
  let respond!: (r: Response) => void
  globalThis.fetch = () => new Promise(r => { respond = r })
  try {
    const pending = followRestoredTurn(pane, controller, 's', 'm', assistant, store, 'token')
    pane.abortController = new AbortController()
    pane.activeAssistantMessageId = 'new'
    respond(Response.json({ data: { status: 'failed', live: false, events: [{ v: 3, type: 'run.failed', event_id: 'late', ts: 12 }] } }))
    await pending
    assert.equal(ownsRestoredTurn(pane, controller, 's', assistant), false)
    assert.equal(store.state.rawEvents.length, 0)
  } finally { globalThis.fetch = original }
})

test('desktop stop never releases sibling tasks or unlocks a pending job', async () => {
  let finished = 0
  const turn = { assistant: { message_id: 'a' }, finish: () => finished++ } as unknown as ExternalTurnHandle
  const other = { finish: () => assert.fail() } as unknown as ExternalTurnHandle
  const turns = new Map([['A', turn], ['B', other]])
  const state = { busy: true, stopping: false, approvals: [], error: '' }
  const ack = { accepted: true, jobs_pending: false, turn_pending: false, runtime_recovered: false }
  for (const pending of [{ jobs_pending: true }, { turn_pending: true }, { accepted: false }]) {
    await stopDesktopTurn(state, turns, 'A', async () => ({ ...ack, ...pending }))
    assert(state.busy && !state.stopping)
    assert.equal(finished, 0)
  }
  await stopDesktopTurn(state, turns, 'A', async (id, expected) => {
    assert.deepEqual([id, expected], ['A', 'a'])
    return ack
  })
  assert.equal(finished, 1)
  assert(!state.busy && !turns.has('A') && turns.has('B'))
})

test('24 hours never change a recorded terminal time or terminate a live tool retry', () => {
  const event = (type: string, ts: number) => ({ type, ts, event_id: type, v: 3, item_kind: 'tool', item_id: 'pwsh' })
  for (const type of ['run.failed', 'run.cancelled', 'run.completed', 'item.failed']) {
    const store = createExecutionStoreV3([event('run.started', 1000), event(type, 10000)])
    store.resumeLive()
    const { runStartedAt, runEndedAt } = store.state
    assert.equal(elapsedRunMs(runStartedAt, runEndedAt, 86401000), type === 'item.failed' ? 86400000 : 9000)
  }
})

test('a browser reconciles a desktop lock and only the bound-device conflict redirects the user', async () => {
  const original = globalThis.fetch
  const { pane } = makePane()
  pane.activeStream = null
  pane.resumedRun = { conversationId: 'c', messageId: 'desktop-msg-1',
    stopDesktop: () => recoverDesktopTurn(false, 'c', 'desktop-msg-1', true) }
  let calls = 0
  globalThis.fetch = async (_, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { session_id: 'c', expected_message_id: 'desktop-msg-1' })
    if (++calls === 3) return Response.json({ code: 0 })
    return Response.json({ detail: { code: calls === 1 ? 'desktop_cancel_requires_bound_device' : 'turn_changed' } }, { status: 409 })
  }
  try {
    assert.equal(await stopChatGeneration(pane, () => assert.fail()), false)
    assert.equal(calls, 1)
    assert.equal(pane.resumedRun.requiresDesktop, true)
    assert.equal(await stopChatGeneration(pane, () => assert.fail()), false)
    assert.equal(pane.resumedRun.requiresDesktop, false)
    assert.equal(await stopChatGeneration(pane, running => assert.equal(running, false)), true)
    assert.equal(calls, 3)
  } finally { globalThis.fetch = original }
})

test('local pending stays local and a later confirmed probe releases the live pane once', async () => {
  const original = globalThis.fetch
  const prior = globalThis.window
  let settled = false
  let requests = 0
  globalThis.fetch = async () => { requests++; return Response.json({ code: 0 }) }
  Object.assign(globalThis, { window: { __ASKAI_ELECTRON__: { dshCodeSession: { recover: async () => settled } } } })
  try {
    const { pane } = makePane()
    pane.activeStream = null
    pane.resumedRun = { conversationId: 'c', messageId: 'm', stopDesktop: () => recoverDesktopTurn(false, 'c', 'm', true) }
    assert.equal(await stopChatGeneration(pane, () => assert.fail()), false)
    assert.equal(pane.resumedRun.requiresDesktop, false)
    assert.equal(requests, 0)
    let finished = 0
    const turn = { assistant: { message_id: 'm' }, finish: () => finished++ } as unknown as ExternalTurnHandle
    const turns = new Map([['s', turn]])
    const state = { busy: true, stopping: false, cancelPending: true, approvals: [], error: 'pending',
      session: { kernel_session_id: 's', conversation_id: 'c' }, cursor: 11 }
    const poll = () => checkSilentTurn(state, turns, false, new Set(['s']))
    await poll()
    assert(state.busy && state.cancelPending)
    settled = true
    await poll()
    await poll()
    assert.equal(finished, 1)
    assert(!state.busy && !state.cancelPending)
    assert.equal(state.error, '')
  } finally {
    globalThis.fetch = original
    if (prior) globalThis.window = prior
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
