import assert from 'node:assert/strict'
import test from 'node:test'
import { registeredEnterpriseTools } from '../src/official-host/session-composer.mjs'

test('optional plugin snapshots cannot admit missing tools or widen access', () => {
  const plugins = [{tool_names: ['registered_plugin_tool', 'conditional_plugin_tool']}]
  const available = new Set(['registered_plugin_tool', 'scoped_search', 'unapproved_tool'])
  assert.deepEqual(registeredEnterpriseTools([
    'registered_plugin_tool', 'conditional_plugin_tool', 'scoped_search', 'required_bridge',
  ], plugins, name => available.has(name)), [
    'registered_plugin_tool', 'scoped_search', 'required_bridge',
  ])
})
