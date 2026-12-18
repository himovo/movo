import assert from 'node:assert/strict'
import { reactive, ref } from 'vue'
import { usePendingDesktopTurn } from '../src/composables/code/usePendingDesktopTurn'
import type { ChatRuntimePane } from '../src/composables/useChatRuntimeStore'

const pane = reactive({ key: 'project', messages: [], running: false }) as unknown as ChatRuntimePane
const text = ref<string>()
const view = usePendingDesktopTurn(() => pane, () => text.value)
assert.equal(view.running.value, false)
text.value = 'pending'
assert.equal(view.running.value, true)
assert.deepEqual(view.messages.value.map(m => m.role), ['user', 'assistant'])
assert.equal(pane.messages.length, 0)
text.value = undefined
assert.equal(view.messages.value.length, 0)
assert.equal(view.running.value, false)
text.value = ''
assert.equal(view.messages.value.length, 2)
pane.messages.push({ role: 'user', content: '' }, { role: 'assistant', content: '' })
pane.running = true
assert.equal(view.messages.value, pane.messages)
text.value = undefined
pane.running = false
assert.equal(view.messages.value.length, 2)
