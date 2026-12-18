import { spawn } from 'node:child_process'

const SUCCESS_MARKER = 'Found 0 errors. Watching for file changes.'

function stripAnsi(value) {
  return value.replace(/\u001b\[[0-9;]*m/g, '')
}

export function startTypeScriptWatch({ cwd, onReady, onSuccessfulRebuild }) {
  const child = spawn(
    'npm',
    ['run', 'compile:watch'],
    { cwd, env: process.env, stdio: ['inherit', 'pipe', 'pipe'], shell: process.platform === 'win32' },
  )

  let outputBuffer = ''
  let initialCompilationCompleted = false

  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk)
    outputBuffer = `${outputBuffer}${stripAnsi(chunk.toString())}`

    let newlineIndex = outputBuffer.indexOf('\n')
    while (newlineIndex >= 0) {
      const line = outputBuffer.slice(0, newlineIndex)
      outputBuffer = outputBuffer.slice(newlineIndex + 1)
      if (line.includes(SUCCESS_MARKER)) {
        if (!initialCompilationCompleted) {
          initialCompilationCompleted = true
          onReady?.()
        } else {
          onSuccessfulRebuild?.()
        }
      }
      newlineIndex = outputBuffer.indexOf('\n')
    }
  })

  child.stderr.on('data', (chunk) => process.stderr.write(chunk))
  return child
}
