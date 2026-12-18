import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'

import { WorktreeProvisioner } from './worktree_provisioner'

const run = promisify(execFile)

test('Worktree provisioner creates a detached checkout at the selected immutable base and is idempotent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-worktree-'))
  const repo = join(root, 'repo')
  try {
    await run('git', ['init', repo])
    await run('git', ['-C', repo, 'config', 'user.email', 'test@askai.local'])
    await run('git', ['-C', repo, 'config', 'user.name', 'ASKAI Test'])
    await writeFile(join(repo, 'README.md'), 'base\n')
    await run('git', ['-C', repo, 'add', 'README.md'])
    await run('git', ['-C', repo, 'commit', '-m', 'base'])
    const provisioner = new WorktreeProvisioner(join(root, 'managed'))
    const first = await provisioner.prepare(repo, 'draft-1')
    const second = await provisioner.prepare(repo, 'draft-1')
    assert.deepEqual(second, first)
    assert.equal(first.detached, true)
    assert.equal(first.sourceRef, 'HEAD')
    assert.equal(await provisioner.managesPath(first.path), true)
    assert.equal(await provisioner.managesPath(repo), false)
    assert.equal(await realpath((await run('git', ['-C', first.path, 'rev-parse', '--show-toplevel'])).stdout.trim()), first.path)
    assert.equal((await run('git', ['-C', first.path, 'rev-parse', 'HEAD'])).stdout.trim(), first.baseCommit)
    assert.equal((await run('git', ['-C', first.path, 'branch', '--show-current'])).stdout.trim(), '')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
