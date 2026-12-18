import assert from 'node:assert/strict'
import { resolveChatModel } from '../src/composables/resolveChatModel'

const items = ['first', 'default', 'history', 'manual'].map(id => ({ id, isDefault: id === 'default' }))
assert.equal(resolveChatModel(items), 'default')
assert.equal(resolveChatModel(items, '', 'history'), 'history')
assert.equal(resolveChatModel(items, 'manual', 'history'), 'manual')
assert.equal(resolveChatModel(items, 'removed', 'forbidden'), 'default')
assert.equal(resolveChatModel(items.slice(2)), 'history')
assert.equal(resolveChatModel([]), '')
console.log('Default chat model checks passed')
