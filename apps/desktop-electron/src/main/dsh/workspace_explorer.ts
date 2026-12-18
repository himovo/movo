import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { resolveWorkspacePath } from './workspace_path'

const MAX_TEXT_BYTES = 1_000_000
const MAX_IMAGE_BYTES = 6_000_000
const SKIP_NAMES = new Set(['.git', 'node_modules', '.venv', 'venv', 'dist', 'build', '__pycache__'])

export interface WorkspaceDirectoryEntry {
  name: string
  path: string
  kind: 'file' | 'directory'
  size: number | null
}

export interface WorkspaceFilePreview {
  path: string
  name: string
  kind: 'text' | 'image' | 'binary'
  language: string
  content: string
  mime_type: string
  size: number
  truncated: boolean
}

const languageByExtension: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript', '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript',
  '.vue': 'vue', '.py': 'python', '.json': 'json', '.md': 'markdown', '.html': 'html', '.css': 'css',
  '.scss': 'scss', '.sql': 'sql', '.sh': 'shell', '.yml': 'yaml', '.yaml': 'yaml', '.xml': 'xml',
  '.java': 'java', '.go': 'go', '.rs': 'rust', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp',
}

const imageMimeByExtension: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
}

function relativeChild(parent: string, name: string): string {
  return parent ? `${parent.replace(/\/$/, '')}/${name}` : name
}

function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8_192))
  return sample.includes(0)
}

export async function listWorkspaceDirectory(root: string, directory = ''): Promise<WorkspaceDirectoryEntry[]> {
  const absolute = await resolveWorkspacePath(root, directory)
  const entries = await readdir(absolute, { withFileTypes: true })
  const output: WorkspaceDirectoryEntry[] = []
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.isSymbolicLink() || (entry.isDirectory() && SKIP_NAMES.has(entry.name))) continue
    const path = relativeChild(directory, entry.name)
    const info = entry.isFile() ? await stat(await resolveWorkspacePath(root, path)) : null
    output.push({ name: entry.name, path, kind: entry.isDirectory() ? 'directory' : 'file', size: info?.size ?? null })
  }
  return output.sort((left, right) => Number(right.kind === 'directory') - Number(left.kind === 'directory') || left.name.localeCompare(right.name))
}

export async function previewWorkspaceFile(root: string, path: string): Promise<WorkspaceFilePreview> {
  const absolute = await resolveWorkspacePath(root, path)
  const info = await stat(absolute)
  if (!info.isFile()) throw new Error('Workspace preview target is not a file')
  const extension = extname(path).toLowerCase()
  const imageMime = imageMimeByExtension[extension]
  if (imageMime) {
    if (info.size > MAX_IMAGE_BYTES) return { path, name: basename(path), kind: 'binary', language: '', content: '', mime_type: imageMime, size: info.size, truncated: true }
    const buffer = await readFile(absolute)
    return { path, name: basename(path), kind: 'image', language: '', content: `data:${imageMime};base64,${buffer.toString('base64')}`, mime_type: imageMime, size: info.size, truncated: false }
  }
  const handle = await readFile(absolute)
  if (looksBinary(handle)) return { path, name: basename(path), kind: 'binary', language: '', content: '', mime_type: 'application/octet-stream', size: info.size, truncated: false }
  const slice = handle.subarray(0, MAX_TEXT_BYTES)
  return {
    path, name: basename(path), kind: 'text', language: languageByExtension[extension] || 'text',
    content: slice.toString('utf8'), mime_type: 'text/plain', size: info.size, truncated: handle.length > slice.length,
  }
}
