import { strict as assert } from 'node:assert'
import test from 'node:test'
import { setLocale, t } from '../src/composables/i18n'
import { connectEnterpriseServer } from '../src/platform/electron'
import { exhaustedScope } from '../src/composables/quotaScope'

test('connection errors render localized text without IPC internals', async () => {
  const bridge = globalThis as any
  const previous = bridge.__ASKAI_ELECTRON__
  try {
    const texts = new Set<string>()
    for (const locale of ['zh', 'en']) {
      setLocale(locale)
      for (const code of ['ADDRESS_INVALID', 'SERVICE_INVALID', 'SETUP_REQUIRED', 'CONNECTION_FAILED']) {
        bridge.__ASKAI_ELECTRON__ = { enterprise: { connect: async () => {
          throw new Error("Error invoking remote method 'desktop:enterprise-connect': Error: MOVO_" + code)
        } } }
        const message = t('desktop.server.' + code)
        assert.doesNotMatch(message, /desktop|MOVO_|IPC/)
        await assert.rejects(connectEnterpriseServer('test'), { message })
        texts.add(message)
      }
    }
    assert.equal(texts.size, 8)
  } finally {
    bridge.__ASKAI_ELECTRON__ = previous
  }
})

test('quota notices distinguish the limiting pool', () => {
  const member = { spaceType: 'enterprise', orgRemainingPoints: 100 }
  assert.equal(exhaustedScope({ spaceType: 'personal' }), 'personal')
  assert.equal(exhaustedScope(member), 'member')
  assert.equal(exhaustedScope({ ...member, departmentQuota: { remainingTokens: 0 } }), 'department')
  assert.equal(exhaustedScope({ ...member, orgRemainingPoints: 0 }), 'enterprise')
})
