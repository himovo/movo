import test from 'node:test';
import assert from 'node:assert/strict';
import { createUploadDestinationResolver } from '../src/views/knowledge/knowledgeUploadDirectories.ts';
import { getFileRelativePath, readDroppedUploadCandidates } from '../src/views/knowledge/knowledgeUploadFiles.ts';

test('picker and drop preserve folders and isolate identical filenames', async () => {
  const created = [];
  const resolve = createUploadDestinationResolver('target', async () => [
    { id: 'shared', parentId: 'target', name: 'Docs', children: [] },
  ], async payload => {
    created.push(payload);
    return { ...payload, id: String(created.length) };
  }, 'invalid');
  const file = { name: 'index.md', webkitRelativePath: 'Docs/A/index.md' };
  assert.equal(await resolve(getFileRelativePath(file)), '1');
  assert.equal(await resolve('Docs/A/next.md'), '1');
  const folder = (name, child) => ({
    name, isDirectory: true,
    createReader() {
      const batches = [[child], []];
      return { readEntries: done => done(batches.shift()) };
    },
  });
  const entry = folder('Docs', folder('B', { name: file.name, isFile: true, file: done => done(file) }));
  const [candidate] = await readDroppedUploadCandidates({ items: [{ webkitGetAsEntry: () => entry }] });
  assert.equal(await resolve(candidate.relativePath), '2');
  assert.deepEqual(created, [{ parentId: 'shared', name: 'A' }, { parentId: 'shared', name: 'B' }]);
  assert.equal(await resolve(''), 'target');
});

test('root uploads never flatten after a creation error', async () => {
  const resolve = createUploadDestinationResolver('root', async () => [], async payload => {
    assert.equal(payload.parentId, null);
    throw new Error('denied');
  }, 'invalid');
  assert.equal(await resolve('file.md'), '');
  await assert.rejects(resolve('Docs/file.md'), /denied/);
  await assert.rejects(resolve('Docs/../file.md'), /invalid/);
});

test('concurrent creation refreshes the exact sibling', async () => {
  let calls = 0;
  const resolve = createUploadDestinationResolver('root', async () => calls++ ? [
    { id: 'existing', parentId: null, name: 'Docs', children: [] },
  ] : [], async () => { throw { response: { status: 409 } }; }, 'invalid');
  assert.equal(await resolve('Docs/file.md'), 'existing');
});
