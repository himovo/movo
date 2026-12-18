import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ProjectTerminalManager } from './project_terminal_manager'

test('Project terminal starts in the resolved Workspace and accepts interactive input', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-terminal-'))
  const manager = new ProjectTerminalManager(async () => root)
  let output = ''
  const completed = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('terminal output timeout')), 5_000)
    manager.onEvent(event => {
      output += event.data || ''
      if (output.includes('__ASKAI_PTY_OK__')) { clearTimeout(timeout); resolve() }
    })
  })
  const terminal = await manager.create('session-test', 80, 24)
  manager.write(terminal.terminal_id, "printf '__ASKAI_PTY_OK__\\n'\n")
  await completed
  assert.match(output, /__ASKAI_PTY_OK__/)
  manager.closeAll()
})

test('Project terminal does not open after the desktop account changes', async () => {
  let finishRoot!: (path: string) => void
  const root = new Promise<string>(resolve => { finishRoot = resolve })
  const manager = new ProjectTerminalManager(() => root)
  const opening = manager.create('previous-account-session')
  manager.closeAll()
  finishRoot(tmpdir())
  await assert.rejects(opening, /account changed/)
})
