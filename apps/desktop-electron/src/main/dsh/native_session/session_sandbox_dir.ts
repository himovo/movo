import { createHash } from 'node:crypto'
import { mkdirSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

// Callers must resolve both paths before checking the runtime's storage layout.
export function isNativeWorkspace(storage: string, workspace: string) {
  const location = relative(storage, workspace).split(sep).join('/')
  return /^[a-f0-9]{64}\/desktop-session-workspaces\/[a-zA-Z0-9_-]{1,48}-[a-f0-9]{12}$/.test(location)
}

export class SessionSandboxRegistry {
  private readonly sessionToConversation = new Map<string, string>()

  private readonly workingDirectories = new Map<string, string>()

  constructor(private readonly rootDir: string, private readonly workspaceRoot?: string) {}

  bindWorkingDirectory(sessionId: string, directory?: string | null): void {
    if (!directory) return
    if (!this.workspaceRoot || !isAbsolute(directory)) throw new Error('Invalid native workspace directory')
    const canonical = realpathSync(directory)
    const child = relative(realpathSync(this.workspaceRoot), canonical)
    if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) {
      throw new Error('Native workspace directory is outside runtime storage')
    }
    this.workingDirectories.set(sessionId, canonical)
  }

  clear(): void {
    this.sessionToConversation.clear()
    this.workingDirectories.clear()
  }

  bindConversation(kernelSessionId: string, conversationId: string): void {
    if (conversationId) {
      this.sessionToConversation.set(kernelSessionId, conversationId)
      this.sessionToConversation.set(conversationId, kernelSessionId)
    }
  }

  sandboxDir(sessionOrConversationId: string): string {
    const canonical = this.sessionToConversation.get(sessionOrConversationId)
      && sessionOrConversationId.startsWith('dsh-native-')
      ? sessionOrConversationId
      : (this.sessionToConversation.get(sessionOrConversationId) ?? sessionOrConversationId)
    const workspace = this.workingDirectories.get(canonical)
    if (workspace) {
      mkdirSync(resolve(workspace, 'downloads'), { recursive: true })
      return workspace
    }
    const safePrefix = String(canonical || 'session').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)
    const digest = createHash('sha256').update(String(canonical)).digest('hex').slice(0, 12)
    const dir = resolve(this.rootDir, `${safePrefix}-${digest}`)
    mkdirSync(resolve(dir, 'downloads'), { recursive: true })
    return dir
  }

  downloadsDir(sessionOrConversationId: string): string {
    return resolve(this.sandboxDir(sessionOrConversationId), 'downloads')
  }
}
