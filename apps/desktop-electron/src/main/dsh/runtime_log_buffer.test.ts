import assert from 'node:assert/strict'
import test from 'node:test'

import { RuntimeLogBuffer } from './runtime_log_buffer'

test('runtime diagnostics redact credentials and stay within a bounded tail', () => {
  const logs = new RuntimeLogBuffer(1024)
  const secret = 'runtime-secret-value'
  logs.append('stderr', `authorization=${secret}`, [secret])
  assert.doesNotMatch(logs.snapshot().join('\n'), new RegExp(secret))
  assert.match(logs.snapshot().join('\n'), /\[REDACTED\]/)
  for (let index = 0; index < 100; index += 1) logs.append('stdout', `${index}:${'x'.repeat(80)}`)
  const snapshot = logs.snapshot()
  assert.doesNotMatch(snapshot.join('\n'), new RegExp(secret))
  assert.ok(Buffer.byteLength(snapshot.join(''), 'utf8') <= 1024)
  assert.doesNotMatch(snapshot.join('\n'), /stdout: 0:/)
})
