import assert from 'node:assert/strict'
import { nextTick, reactive } from 'vue'
import { useReasoningLevel } from '../src/components/chat/useReasoningLevel'
import type { ChatModelOption } from '../src/api/models'

const values = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => values.get(key),
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
} })
const props = reactive({
  mainId: 'org', userId: 'user', sessionId: '', selectedModelId: 'a',
  chatModels: [{ id: 'a', reasoning: { levels: ['low', 'high'], defaultLevel: 'high' } }, { id: 'b' }] as ChatModelOption[],
})
const control = useReasoningLevel(props)
control.choose('low')
control.markSent()?.('first')
props.sessionId = 'first'
await nextTick()
assert.equal(control.level.value, 'low')
assert.equal(useReasoningLevel(props).level.value, 'low')
props.selectedModelId = 'b'
await nextTick()
assert.equal(control.level.value, '')
props.selectedModelId = 'a'
props.sessionId = 'second'
await nextTick()
assert.equal(control.level.value, '')
props.sessionId = 'first'
await nextTick()
assert.equal(control.level.value, 'low')
props.userId = 'other'
await nextTick()
assert.equal(control.level.value, '')
props.userId = 'user'
await nextTick()
control.choose('')
assert.equal(values.size, 0)
props.sessionId = ''
await nextTick()
control.choose('high')
control.markSent()
props.sessionId = 'second'
await nextTick()
assert.equal(control.level.value, '')
props.sessionId = 'A'
await nextTick()
control.choose('low')
props.sessionId = ''
await nextTick()
assert.equal(control.level.value, 'low')
control.markSent()?.('B')
props.sessionId = 'B'
await nextTick()
assert.equal(control.level.value, 'low')
control.choose('high')
props.sessionId = 'A'
await nextTick()
assert.equal(control.level.value, 'low')
props.sessionId = 'C'
await nextTick()
assert.equal(control.level.value, '')
props.sessionId = ''
await nextTick()
assert.equal(control.level.value, 'high')
control.markSent()?.('D')
props.sessionId = 'D'
await nextTick()
assert.equal(control.level.value, 'high')
props.chatModels[0].reasoning!.levels = ['low']
await nextTick()
assert.equal(control.level.value, '')
console.log('Reasoning preference checks passed')
