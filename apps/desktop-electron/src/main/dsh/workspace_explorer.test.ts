import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { listWorkspaceDirectory, previewWorkspaceFile } from './workspace_explorer'

test('Workspace explorer lazily lists directories and previews text without escaping the root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'askai-explorer-'))
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src', 'app.ts'), 'export const ready = true\n')
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, 'node_modules', 'ignored.js'), 'ignored')

  const rootEntries = await listWorkspaceDirectory(root)
  assert.deepEqual(rootEntries.map(item => item.name), ['src'])
  const children = await listWorkspaceDirectory(root, 'src')
  assert.equal(children[0]?.path, 'src/app.ts')
  const preview = await previewWorkspaceFile(root, 'src/app.ts')
  assert.equal(preview.kind, 'text')
  assert.equal(preview.language, 'typescript')
  assert.match(preview.content, /ready/)
  await assert.rejects(previewWorkspaceFile(root, '../outside.txt'), /escapes/)
})
