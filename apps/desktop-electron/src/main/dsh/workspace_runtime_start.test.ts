import assert from 'node:assert/strict'
import test from 'node:test'
import type { DshRuntimeLauncher } from './runtime_launcher'
import { startWorkspaceRuntime } from './workspace_runtime_start'

test('workspace runtime startup stops waiting and reports the current failure', async () => {
  const stages: string[] = []
  let stopped = false
  const launcher = {
    start: () => new Promise<never>(() => {}),
    status: () => ({ phase: 'restarting', restart_count: 2, last_error: 'startup failed' }),
    onStatus: (listener: (status: { phase: string; restart_count: number }) => void) => {
      listener({ phase: 'restarting', restart_count: 2 })
      return () => { stopped = true }
    },
  } as unknown as DshRuntimeLauncher
  await assert.rejects(startWorkspaceRuntime(launcher, stage => stages.push(stage), 10), /startup failed/)
  assert.deepEqual(stages, ['runtime-restarting-attempt-2'])
  assert.equal(stopped, true)
})
