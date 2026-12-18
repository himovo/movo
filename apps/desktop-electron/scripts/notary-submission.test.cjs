const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const test = require('node:test')

const {
  isRetryableUploadFailure,
  notarizationUploadModes,
  parseJsonOutput,
  readSubmissionState,
  writeSubmissionState,
} = require('./notary-submission.cjs')

test('retries transient notarization failures and prefers the proven standard endpoint', () => {
  assert.deepEqual(notarizationUploadModes('auto'), ['standard', 'accelerated'])
  assert.deepEqual(notarizationUploadModes('standard'), ['standard'])
  assert.equal(isRetryableUploadFailure({ code: 1, stderr: 'HTTPClientError.deadlineExceeded' }), true)
  assert.equal(isRetryableUploadFailure({ code: 1, stderr: 'abortedUpload(resumeRequest: ...)' }), true)
  assert.equal(isRetryableUploadFailure({ code: 69, stderr: 'No Keychain password item found for profile: MOVO_NOTARY' }), false)
  assert.equal(isRetryableUploadFailure({ code: 1, stderr: 'Invalid credentials' }), false)
  assert.throws(() => notarizationUploadModes('invalid'), /Unsupported MOVO_NOTARY_UPLOAD_MODE/)
})

test('parses a successful notarytool JSON response', () => {
  assert.deepEqual(
    parseJsonOutput({ code: 0, stdout: '{"id":"submission-1","status":"In Progress"}', stderr: '' }, 'submit'),
    { id: 'submission-1', status: 'In Progress' },
  )
})

test('persists and reloads a submission so retries reuse its id', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'movo-notary-state-test-'))
  const path = join(directory, 'nested', '0.1.19-arm64.json')
  try {
    assert.equal(await readSubmissionState(path), null)
    const state = { submissionId: 'submission-1', status: 'In Progress', cdHash: 'abc' }
    await writeSubmissionState(path, state)
    assert.deepEqual(await readSubmissionState(path), state)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('rejects failed or malformed notarytool output', () => {
  assert.throws(
    () => parseJsonOutput({ code: 1, stdout: '', stderr: 'timeout' }, 'wait'),
    /wait failed with exit code 1: timeout/,
  )
  assert.throws(
    () => parseJsonOutput({ code: 0, stdout: 'not-json', stderr: '' }, 'info'),
    /did not return valid JSON/,
  )
})
