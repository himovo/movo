import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const runFile = promisify(execFile)
const MAX_FILE_DIFF_BYTES = 1_500_000

export interface WorkspaceFileDiff {
  path: string
  diff: string
  truncated: boolean
  binary: boolean
}

async function git(root: string, args: string[], maxBuffer = MAX_FILE_DIFF_BYTES + 64_000): Promise<string> {
  const result = await runFile('git', ['--no-pager', ...args], { cwd: root, timeout: 15_000, maxBuffer, encoding: 'utf8', windowsHide: true })
  return result.stdout
}

export async function inspectWorkspaceFileDiff(root: string, path: string): Promise<WorkspaceFileDiff> {
  if (!path || path.startsWith('-') || path.includes('\0')) throw new Error('Invalid changed file path')
  let output = ''
  let truncated = false
  try {
    output = await git(root, ['diff', '--no-ext-diff', '--unified=3', 'HEAD', '--', path])
    if (!output) {
      const untracked = await git(root, ['ls-files', '--others', '--exclude-standard', '--', path])
      if (untracked.trim()) output = await git(root, ['diff', '--no-index', '--unified=3', '--', '/dev/null', path]).catch((error: any) => String(error?.stdout || ''))
    }
  } catch (error: any) {
    const stdout = String(error?.stdout || '')
    output = stdout.slice(0, MAX_FILE_DIFF_BYTES)
    truncated = stdout.length > output.length || error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
  }
  const binary = /Binary files .* differ|GIT binary patch/.test(output)
  return { path, diff: output, truncated, binary }
}
