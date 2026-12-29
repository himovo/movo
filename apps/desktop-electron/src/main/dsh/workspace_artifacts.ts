/**
 * Runtime-owned directories that may be created while an agent inspects a
 * workspace. They are never source changes and must stay out of Git-backed
 * workspace views, task change sets, and commits.
 */
const RUNTIME_ARTIFACT_ROOTS = new Set(['.screens'])
const STEERING_DIR = /^\.movo-steering-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const STAGE_BATCH_SIZE = 256

export const SOURCE_CHANGE_PATHSPECS = [
  '.',
  ':(exclude,glob).movo-steering-????????-????-4???-????-????????????/**',
  ...Array.from(RUNTIME_ARTIFACT_ROOTS).flatMap(path => [
    `:(exclude)${path}`,
    `:(exclude)${path}/**`,
  ]),
]

export function isRuntimeArtifactPath(value: string): boolean {
  const normalized = value.replaceAll('\\', '/').replace(/^\.\//, '')
  const root = normalized.split('/', 1)[0]
  return isRuntimeArtifactDirectory(root)
}

export function isRuntimeArtifactDirectory(name: string): boolean {
  return RUNTIME_ARTIFACT_ROOTS.has(name) || STEERING_DIR.test(name)
}

/**
 * Extract repository-relative source paths from `git status --porcelain=v1 -z
 * --no-renames`. Runtime artifacts are filtered relative to the selected
 * workspace, even when that workspace is a repository subdirectory.
 */
export function sourceChangePathsFromStatus(output: string, workspacePrefix = ''): string[] {
  return output.split('\0').filter(Boolean).flatMap(record => {
    const repoPath = record.slice(3)
    if (!repoPath) return []
    const workspacePath = workspacePrefix && repoPath.startsWith(`${workspacePrefix}/`)
      ? repoPath.slice(workspacePrefix.length + 1)
      : repoPath
    return isRuntimeArtifactPath(workspacePath) ? [] : [repoPath]
  })
}

/** Build bounded batches of literal, repository-root-relative pathspecs. */
export function sourceStageBatches(paths: string[]): string[][] {
  const pathspecs = paths.map(path => `:(top,literal)${path}`)
  const batches: string[][] = []
  for (let index = 0; index < pathspecs.length; index += STAGE_BATCH_SIZE) {
    batches.push(pathspecs.slice(index, index + STAGE_BATCH_SIZE))
  }
  return batches
}
