const { mkdtemp, rm } = require('node:fs/promises')
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')
const { runWithProgress } = require('./release-progress.cjs')
const { setTimeout: delay } = require('node:timers/promises')
const {
  isRetryableUploadFailure,
  notarizationUploadModes,
  parseJsonOutput,
  readSubmissionState,
  runCaptured,
  writeSubmissionState,
} = require('./notary-submission.cjs')

async function submitArchive(archivePath, keychainProfile, label) {
  const modes = notarizationUploadModes()
  let lastResult
  for (const [index, mode] of modes.entries()) {
    const accelerationFlag = mode === 'accelerated' ? '--s3-acceleration' : '--no-s3-acceleration'
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      lastResult = await runCaptured('xcrun', [
        'notarytool', 'submit', archivePath,
        '--keychain-profile', keychainProfile,
        accelerationFlag, '--no-wait', '--output-format', 'json',
      ], { label: `${label}: submit to Apple notarization (${mode}, attempt ${attempt}/3)` })
      if (lastResult.code === 0) return parseJsonOutput(lastResult, 'Apple notarization submission')
      if (!isRetryableUploadFailure(lastResult)) return parseJsonOutput(lastResult, 'Apple notarization submission')
      if (attempt < 3) {
        console.warn(`[desktop-release] Apple submission interrupted; retrying ${mode} upload in ${attempt * 5}s`)
        await delay(attempt * 5_000)
      }
    }
    if (index < modes.length - 1) console.warn(`[desktop-release] Apple ${mode} upload failed; trying ${modes[index + 1]}`)
  }
  return parseJsonOutput(lastResult, 'Apple notarization submission')
}

async function notarizeMacApplication(appPath, label = basename(dirname(appPath)), stateKey = label) {
  const keychainProfile = process.env.MOVO_NOTARY_PROFILE
  if (!keychainProfile) throw new Error('Set MOVO_NOTARY_PROFILE to your own Keychain profile')
  const waitTimeout = process.env.MOVO_NOTARY_WAIT_TIMEOUT || '24h'
  const releaseDir = resolve(process.env.MOVO_RELEASE_DIR || join(__dirname, '..', 'release'))
  const safeStateKey = String(stateKey).replace(/[^a-zA-Z0-9._-]+/g, '-')
  const statePath = join(releaseDir, 'notary-submissions', `${safeStateKey}.json`)
  const cdHash = applicationCdHash(appPath)
  const temporary = await mkdtemp(join(tmpdir(), 'movo-notarize-'))
  const archivePath = join(temporary, `${basename(appPath, '.app')}.zip`)
  try {
    let state = await readSubmissionState(statePath)
    if (state && state.cdHash !== cdHash) {
      throw new Error(`Saved notarization ${state.submissionId} belongs to a different signed app; remove ${statePath} only after verifying the intended build`)
    }
    if (!state) {
      await runWithProgress('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', basename(appPath), archivePath], {
        cwd: dirname(appPath), label: `${label}: prepare Apple notarization archive`,
      })
      const submitted = await submitArchive(archivePath, keychainProfile, label)
      state = {
        submissionId: submitted.id,
        status: submitted.status || 'In Progress',
        cdHash,
        label,
        createdAt: submitted.createdDate || new Date().toISOString(),
      }
      await writeSubmissionState(statePath, state)
      console.log(`[desktop-release] SAVED Apple submission ${state.submissionId} at ${statePath}`)
    }

    const waitResult = await runCaptured('xcrun', [
      'notarytool', 'wait', state.submissionId,
      '--keychain-profile', keychainProfile,
      '--timeout', waitTimeout, '--output-format', 'json',
    ], { label: `${label}: wait for Apple submission ${state.submissionId}` })
    const info = parseJsonOutput(await runCaptured('xcrun', [
      'notarytool', 'info', state.submissionId,
      '--keychain-profile', keychainProfile,
      '--output-format', 'json',
    ], { label: `${label}: read Apple notarization status` }), 'Apple notarization status')
    state = { ...state, status: info.status, updatedAt: new Date().toISOString() }
    await writeSubmissionState(statePath, state)

    if (info.status !== 'Accepted') {
      const waitDetails = waitResult.stderr || waitResult.stdout || `exit code ${waitResult.code}`
      throw new Error(`Apple submission ${state.submissionId} is ${info.status}; no package was created or uploaded. Re-run the same release to continue waiting. ${waitDetails}`)
    }
    await runWithProgress('xcrun', ['stapler', 'staple', appPath], { label: `${label}: staple notarization ticket` })
    await runWithProgress('xcrun', ['stapler', 'validate', appPath], { label: `${label}: validate notarization ticket` })
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

function applicationCdHash(appPath) {
  const result = spawnSync('codesign', ['-d', '--verbose=4', appPath], { encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Unable to inspect signed application (${result.status}): ${result.stderr}`)
  const output = `${result.stdout}\n${result.stderr}`
  const match = output.match(/^CDHash=(.+)$/m)
  if (!match) throw new Error(`Unable to read the signed application CDHash: ${appPath}`)
  return match[1].trim()
}

/** Optional electron-builder hook, disabled during the staged release pipeline. */
module.exports = async function notarizeAfterSign(context) {
  if (context.electronPlatformName !== 'darwin' || process.env.MOVO_NOTARIZE !== 'true') return
  const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  await notarizeMacApplication(appPath)
}

if (require.main === module) {
  const appPath = process.argv[2]
  const label = process.argv[3]
  const stateKey = process.argv[4]
  if (!appPath) {
    console.error('Usage: node scripts/notarize.cjs <path-to-app> [label] [state-key]')
    process.exit(2)
  }
  notarizeMacApplication(resolve(appPath), label, stateKey).catch(error => {
    console.error(`[desktop-release] ERROR ${error.message}`)
    process.exit(1)
  })
}
