const { spawn } = require('node:child_process')
const { createWriteStream, mkdirSync } = require('node:fs')
const { join } = require('node:path')

let logSequence = 0
const MAX_FAILURE_TAIL_LENGTH = 32 * 1024

function elapsed(startedAt) {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

function runWithProgress(command, args, options = {}) {
  const label = options.label || `${command} ${args.join(' ')}`
  const heartbeatMs = options.heartbeatMs || 30_000
  const startedAt = Date.now()
  const logPath = createLogPath(label, options)
  const logStream = logPath ? createWriteStream(logPath, { flags: 'a' }) : null
  let outputTail = ''
  console.log(`[desktop-release] START ${label}`)
  if (logPath) console.log(`[desktop-release] LOG ${logPath}`)
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      stdio: ['inherit', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    })
    const forward = (stream, destination) => {
      stream.on('data', chunk => {
        destination.write(chunk)
        logStream?.write(chunk)
        outputTail = `${outputTail}${chunk}`.slice(-MAX_FAILURE_TAIL_LENGTH)
      })
    }
    forward(child.stdout, process.stdout)
    forward(child.stderr, process.stderr)
    const heartbeat = setInterval(() => {
      console.log(`[desktop-release] RUNNING ${label} (${elapsed(startedAt)})`)
    }, heartbeatMs)
    heartbeat.unref?.()
    child.once('error', error => {
      clearInterval(heartbeat)
      logStream?.end()
      reject(error)
    })
    child.once('close', code => {
      clearInterval(heartbeat)
      logStream?.end()
      if (code === 0) {
        console.log(`[desktop-release] DONE ${label} (${elapsed(startedAt)})`)
        resolve()
      } else {
        printFailureTail(label, outputTail, logPath)
        const logHint = logPath ? `; full log: ${logPath}` : ''
        const error = new Error(`${label} failed with exit code ${code}${logHint}`)
        error.outputTail = stripAnsi(outputTail)
        error.logPath = logPath
        error.exitCode = code
        reject(error)
      }
    })
  })
}

function createLogPath(label, options) {
  const logDir = options.logDir || options.env?.MOVO_RELEASE_LOG_DIR || process.env.MOVO_RELEASE_LOG_DIR
  if (!logDir) return null
  mkdirSync(logDir, { recursive: true })
  const safeLabel = label
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'step'
  logSequence += 1
  return join(logDir, `${String(logSequence).padStart(2, '0')}-${process.pid}-${safeLabel}.log`)
}

function printFailureTail(label, output, logPath) {
  const lines = stripAnsi(output).trim().split(/\r?\n/).filter(Boolean)
  const tail = lines.slice(-80)
  console.error(`\n[desktop-release] ----- ${label} failure output (last ${tail.length} lines) -----`)
  if (tail.length) console.error(tail.join('\n'))
  else console.error('(the failed process produced no stdout/stderr)')
  if (logPath) console.error(`[desktop-release] Full log: ${logPath}`)
  console.error('[desktop-release] ----- end failure output -----\n')
}

function stripAnsi(value) {
  return value.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '')
}

module.exports = { elapsed, runWithProgress }
