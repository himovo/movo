import assert from 'node:assert/strict'
import { effectScope, reactive, nextTick, watch } from 'vue'
import { useBrowserReveal } from '../src/composables/desktop-native/useBrowserReveal'

const state = reactive({ sessionId: 'a', requestId: '', open: true, active: true, enabled: true })
let expanded = false
let calls = 0
const scope = effectScope()
scope.run(() => useBrowserReveal(() => ({ ...state }), () => { expanded = true; calls++ }))
await nextTick()
assert.equal(calls, 0)
state.requestId = 'a-1'
await nextTick()
assert.equal(expanded, true)
expanded = false
state.open = false
await nextTick()
state.open = true
await nextTick()
assert.equal(expanded, false, 'ordinary target activity must not undo manual collapse')
assert.equal(calls, 1)
state.requestId = 'a-2'
await nextTick()
assert.equal(expanded, true, 'a new request must reveal even when open stayed true')
assert.equal(calls, 2)
state.active = false
state.sessionId = 'b'
state.requestId = 'b-1'
await nextTick()
assert.equal(calls, 2, 'background requests must not take focus')
state.active = true
await nextTick()
assert.equal(calls, 3)
state.sessionId = 'a'
state.requestId = 'a-2'
await nextTick()
assert.equal(calls, 3, 'returning to a consumed request must not reopen it')
state.enabled = false
state.requestId = 'a-3'
await nextTick()
assert.equal(calls, 3)
state.enabled = true
await nextTick()
assert.equal(calls, 4, 'deferred request must survive capability loading')
scope.stop()

// Parent session-reset watchers run before post-flush reveal handling.
const session = reactive({ id: 'old' })
const resetScope = effectScope()
resetScope.run(() => {
  watch(() => session.id, () => { expanded = false })
  useBrowserReveal(() => ({ ...state, sessionId: session.id }), () => { expanded = true })
})
await nextTick()
session.id = 'new'
state.requestId = 'new-1'
await nextTick()
assert.equal(expanded, true)
resetScope.stop()
console.log('Browser reveal lifecycle tests passed')

// A restored conversation caches its own ID before the native binding arrives.
const { mergeBrowserSessionState } = await import('../src/composables/desktop-native/browserSessionCache')
const fallback = { sessionId: 'conversation', open: false } as any
const other = { sessionId: 'other', open: false } as any
const incoming = { sessionId: 'native', sessionAliases: ['conversation'], open: true,
  revealRequestId: 'native-turn' } as any
const merged = mergeBrowserSessionState({ conversation: fallback, other }, incoming)
assert.equal(merged.conversation, incoming, 'late native binding must replace the fallback cache entry')
assert.equal(merged.native, incoming)
assert.equal(merged.other, other, 'unrelated sessions must remain isolated')
const next = { ...incoming, sessionAliases: [], open: false }
assert.equal(mergeBrowserSessionState(merged, next).conversation, next,
  'known aliases must continue receiving updates')
