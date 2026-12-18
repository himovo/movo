import assert from 'node:assert/strict'
import { viewerLookup } from '../src/composables/viewerLookup'

let calls = 0
const read = viewerLookup(async () => ++calls)
const first = read('a', 'one', 'x')
assert.equal(first, read('a', 'one', 'x'))
assert.equal(await first, 1)
assert.equal(await read('a', 'one', 'x'), 1)
assert.equal(await read('a', 'one', 'x', true), 2)
assert.equal(await read('b', 'one', 'x'), 3)
assert.equal(await read('b', 'two', 'x'), 4)
assert.equal(await read('b', 'two', 'y'), 5)
assert.equal(await read('b', 'two', ''), 6)
assert.equal(await read('b', 'two', 'y'), 7)
const expired = viewerLookup(async () => ++calls, 0)
assert.notEqual(await expired('a', 'one', 'x'), await expired('a', 'one', 'x'))

let rejectOld!: (reason: Error) => void
const old = new Promise<number>((_, reject) => { rejectOld = reject })
let attempts = 0
const pending = viewerLookup(() => ++attempts === 1 ? old : Promise.resolve(attempts))
const stale = pending('a', 'one', 'x')
const current = pending('a', 'one', 'y')
rejectOld(new Error('obsolete'))
await assert.rejects(stale, /obsolete/)
assert.equal(pending('a', 'one', 'y'), current)
let failed = true
const retry = viewerLookup(async () => {
  if (failed) throw new Error('offline')
  return 1
})
await assert.rejects(retry('a', 'one', 'x'), /offline/)
failed = false
assert.equal(await retry('a', 'one', 'x'), 1)
console.log('Session lookup isolation passed')
