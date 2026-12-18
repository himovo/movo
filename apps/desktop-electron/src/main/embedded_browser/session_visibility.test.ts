import assert from 'node:assert/strict'
import test from 'node:test'
import { SessionTabGroup } from './session_tab_group'
import { SessionKeyAliasMap } from './session_key_alias'

test('target selection and initial target reuse preserve a collapsed pane', async () => {
  const group = new SessionTabGroup('native', 'test', () => undefined)
  const slot = { targetId: 'tab', isDestroyed: () => false, url: () => 'about:blank',
    setBounds: () => undefined, ensureReady: async () => undefined,
    navigate: async () => undefined }
  const internals = group as unknown as { tabs: Map<string, unknown>; initialBlankId: string }
  internals.tabs.set('tab', slot)
  internals.initialBlankId = 'tab'
  assert.equal(group.selectTab('tab'), true)
  assert.equal(group.isOpen(), false)
  await group.createTab('http://localhost:3100', true, true)
  assert.equal(group.isOpen(), false)
  group.setOpen(true)
  group.selectTab('tab')
  assert.equal(group.isOpen(), true)
})

test('native binding exposes business aliases without mixing sessions', () => {
  const aliases = new SessionKeyAliasMap()
  aliases.alias('conversation-a', 'native-a')
  aliases.alias('conversation-b', 'native-b')
  assert.deepEqual(aliases.keysFor('native-a'), ['conversation-a'])
  assert.equal(aliases.resolve('conversation-a', 'default'), 'native-a')
  aliases.alias('conversation-a', 'native-new')
  assert.deepEqual(aliases.keysFor('native-a'), [])
  assert.deepEqual(aliases.keysFor('native-new'), ['conversation-a'])
})
