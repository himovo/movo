import assert from 'node:assert/strict'
import test from 'node:test'

import { captureTemporalContext } from './temporal_context'

test('desktop captures one trusted instant in the configured user timezone', () => {
  const context = captureTemporalContext('Asia/Shanghai', new Date('2026-08-21T04:05:06.000Z'))
  assert.deepEqual(context, {
    captured_at_utc: '2026-08-21T04:05:06.000Z',
    user_local_time: '2026-08-21T12:05:06+08:00',
    user_timezone: 'Asia/Shanghai',
  })
})

test('desktop rejects an invalid configured timezone', () => {
  assert.throws(() => captureTemporalContext('Not/A_Timezone'), /time zone|timezone/i)
})
