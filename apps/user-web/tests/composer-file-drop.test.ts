import assert from 'node:assert/strict'
import { hasFileDrag, readDroppedFiles } from '../src/components/chat/composerFileDrop'
import { attachmentLimit, fileKind, normalizeImage, relativePath, rememberPath, validPath } from '../src/components/chat/attachments/files'
import { folderTree, removeFolder } from '../src/components/chat/attachments/tree'

const report = new File(['report'], 'report.txt')
const photo = new File(['image'], 'photo.PNG')
const loose = new File(['loose'], 'report.txt')
const entry = (file: File) => ({
  name: file.name, isDirectory: false,
  file(resolve: (file: File) => void) { queueMicrotask(() => resolve(file)) },
})
function folder(name: string, ...batches: unknown[][]) {
  return {
    name, isDirectory: true,
    createReader: () => ({
      readEntries(resolve: (entries: unknown[]) => void) { resolve(batches.shift() || []) },
    }),
  }
}
let protectedStore = false
const data = {
  types: ['Files'],
  items: [
    { kind: 'string' },
    { kind: 'file', webkitGetAsEntry: () => folder('root',
      [folder('sub', [entry(report)])], [entry(photo), entry(new File([], '.hidden.txt')), folder('.git', [entry(loose)])]) },
    { kind: 'file', getAsFile: () => protectedStore ? null : loose },
  ],
} as unknown as DataTransfer
assert.ok(hasFileDrag(data))
const result = readDroppedFiles(data, () => false)
protectedStore = true
const { files, skipped } = await result
assert.equal(skipped, 2)
assert.deepEqual(files.map(relativePath), ['root/sub/report.txt', 'root/photo.PNG', undefined])
assert.equal(relativePath(normalizeImage(photo)), 'root/photo.PNG')
assert.equal(normalizeImage(photo).type, 'image/png')
assert.equal(fileKind(normalizeImage(photo)), 'image')
assert.equal(fileKind(report), 'md')
assert.equal(fileKind(new File([], 'unsupported.exe')), null)
assert.equal(fileKind(rememberPath(new File([], 'test.pdf'), 'root/.hidden/test.pdf')), null)
assert.equal(validPath('root/../report.txt', report.name), false)
assert.equal(validPath('C:/docs/report.txt', report.name), false)
assert.equal(validPath('root/Sub/report.txt', report.name), true)
const fallback = { files: [loose], types: [] } as unknown as DataTransfer
assert.deepEqual((await readDroppedFiles(fallback, () => true)).files, [])
assert.deepEqual((await readDroppedFiles(fallback, () => false)).files, [loose])
assert.equal(hasFileDrag({ types: ['text/plain'], files: [] } as unknown as DataTransfer), false)
await assert.rejects(readDroppedFiles(data, () => false), /Unreadable drop item/)

const removed: string[] = []
const tree = folderTree(['root/A/a.txt', 'root/B/a.txt', 'root/B/sub/photo.png', 'loose.txt'].map(path => ({
  path, size: 5, remove: () => removed.push(path),
})))
assert.equal(tree.size, 1)
const root = tree.get('root')!
assert.equal(root.count, 3)
assert.equal(root.size, 15)
removeFolder(root.folders.get('B')!)
assert.deepEqual(removed.sort(), ['root/B/a.txt', 'root/B/sub/photo.png'])
const large = { name: 'report.txt', size: 50 * 1024 * 1024 } as File
assert.equal(attachmentLimit(Array(20).fill(report), false), undefined)
assert.equal(attachmentLimit(Array(21).fill(report), false), 'composer.countLimit')
assert.equal(attachmentLimit([large, report], true), 'composer.codeLimit')
assert.equal(attachmentLimit(Array(6).fill(large), false), 'composer.sizeLimit')
assert.equal(attachmentLimit([large], true), undefined)
console.log('Composer attachment tests passed')
