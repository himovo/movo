import assert from 'node:assert/strict'
import test from 'node:test'
import { DesktopCredentialLease } from './desktop_credential_lease'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 40 && !check(); attempt += 1) await wait(10)
  assert.ok(check())
}

test('credential lease refreshes during a long turn and stops after completion', async () => {
  let refreshes = 0
  const lease = new DesktopCredentialLease(async () => { refreshes += 1 }, 15)
  lease.start()
  try {
    await waitFor(() => refreshes >= 2)
  } finally {
    lease.stop()
  }
  const stoppedAt = refreshes
  await wait(40)
  assert.equal(refreshes, stoppedAt)
})

test('credential lease retries after a transient refresh failure', async () => {
  let attempts = 0
  const lease = new DesktopCredentialLease(async () => {
    attempts += 1
    if (attempts === 1) throw new Error('temporary outage')
  }, 15)
  const previousError = console.error
  console.error = () => undefined
  try {
    lease.start()
    await waitFor(() => attempts >= 2)
  } finally {
    lease.stop()
    console.error = previousError
  }
})
