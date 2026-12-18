const { spawn } = require('node:child_process')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const { dirname } = require('node:path')

function runCaptured(command, args, options = {}) {
  const label = options.label || `${command} ${args.join(' ')}`
  const heartbeatMs = options.heartbeatMs || 30_000
  const startedAt = Date.now()
  console.log(`[desktop-release] START ${label}`)
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    const heartbeat = setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAt) / 1000)
      console.log(`[desktop-release] RUNNING ${label} (${Math.floor(seconds / 60)}m ${seconds % 60}s)`)
    }, heartbeatMs)
    heartbeat.unref?.()
    child.once('error', error => {
      clearInterval(heartbeat)
      reject(error)
    })
    child.once('close', code => {
      clearInterval(heartbeat)
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

function parseJsonOutput(result, action) {
  if (result.code !== 0) {
    throw new Error(`${action} failed with exit code ${result.code}: ${result.stderr || result.stdout}`)
  }
  try {
    return JSON.parse(result.stdout)
  } catch {
    throw new Error(`${action} did not return valid JSON: ${result.stdout || result.stderr}`)
  }
}

function isRetryableUploadFailure(result) {
  if (!result || result.code === 0) return false
  const output = `${result.stderr || ''}\n${result.stdout || ''}`
  return /abortedUpload|deadlineExceeded|connectTimeout|network connection was lost|timed? out/i.test(output)
}

function notarizationUploadModes(value = process.env.MOVO_NOTARY_UPLOAD_MODE || 'auto') {
  switch (String(value).trim().toLowerCase()) {
    case 'auto':
      return ['standard', 'accelerated']
    case 'accelerated':
    case 's3':
      return ['accelerated']
    case 'standard':
    case 'no-s3':
      return ['standard']
    default:
      throw new Error(`Unsupported MOVO_NOTARY_UPLOAD_MODE=${value}; use auto, accelerated, or standard`)
  }
}

async function readSubmissionState(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function writeSubmissionState(path, state) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
}

module.exports = {
  isRetryableUploadFailure,
  notarizationUploadModes,
  parseJsonOutput,
  readSubmissionState,
  runCaptured,
  writeSubmissionState,
}
