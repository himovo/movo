import assert from 'node:assert/strict'
import test from 'node:test'
import { PendingDesktopTurns } from './pending_desktop_turns'

test('stop before dispatch waits for cleanup and prevents a late send', async () => {
  const turns = new PendingDesktopTurns()
  let cleaned = false
  const run = turns.run('a', async signal => {
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()))
    await Promise.resolve()
    cleaned = true
    return !signal.aborted
  })
  assert.equal(await turns.cancel('b'), false)
  await assert.rejects(turns.run('a', async () => {}))
  assert.equal(await turns.cancel('a'), true)
  assert.equal(cleaned, true)
  assert.equal(await run, false)
  await turns.run('a', async (_, dispatch) => {
    dispatch()
    assert.equal(await turns.cancel('a'), false)
  })
})

test('changing accounts invalidates only the previous preparation', async () => {
  const turns = new PendingDesktopTurns()
  const before = turns.run('same', async signal => { await Promise.resolve(); return signal.aborted })
  turns.clear()
  await turns.run('same', async signal => {
    assert.equal(await before, true)
    assert.equal(signal.aborted, false)
  })
})
