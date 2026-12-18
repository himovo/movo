import { randomUUID } from 'node:crypto'
import { platform } from 'node:os'
import * as pty from 'node-pty'

export interface ProjectTerminalEvent {
  terminal_id: string
  session_id: string
  type: 'data' | 'exit'
  data?: string
  exit_code?: number
}

interface ManagedTerminal { sessionId: string; process: pty.IPty }

export class ProjectTerminalManager {
  private readonly terminals = new Map<string, ManagedTerminal>()
  private readonly listeners = new Set<(event: ProjectTerminalEvent) => void>()
  private generation = 0

  constructor(private readonly resolveRoot: (sessionId: string) => Promise<string>) {}

  onEvent(listener: (event: ProjectTerminalEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async create(sessionId: string, cols = 100, rows = 30): Promise<{ terminal_id: string }> {
    const generation = this.generation
    const cwd = await this.resolveRoot(sessionId)
    if (generation !== this.generation) throw new Error('Desktop account changed while opening the terminal')
    const shell = platform() === 'win32' ? (process.env.COMSPEC || 'powershell.exe') : (process.env.SHELL || '/bin/zsh')
    const args = platform() === 'win32' ? [] : ['-l']
    const terminalId = randomUUID()
    const child = pty.spawn(shell, args, {
      name: 'xterm-256color', cols: Math.max(20, cols), rows: Math.max(5, rows), cwd,
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>,
    })
    this.terminals.set(terminalId, { sessionId, process: child })
    child.onData(data => this.emit({ terminal_id: terminalId, session_id: sessionId, type: 'data', data }))
    child.onExit(({ exitCode }) => {
      this.terminals.delete(terminalId)
      this.emit({ terminal_id: terminalId, session_id: sessionId, type: 'exit', exit_code: exitCode })
    })
    return { terminal_id: terminalId }
  }

  sessionId(terminalId: string): string { return this.require(terminalId).sessionId }
  write(terminalId: string, data: string): void { this.require(terminalId).process.write(data) }
  resize(terminalId: string, cols: number, rows: number): void { this.require(terminalId).process.resize(Math.max(20, cols), Math.max(5, rows)) }
  close(terminalId: string): void { this.require(terminalId).process.kill() }
  closeAll(): void {
    this.generation += 1
    for (const item of this.terminals.values()) item.process.kill()
    this.terminals.clear()
  }

  private require(terminalId: string): ManagedTerminal {
    const terminal = this.terminals.get(terminalId)
    if (!terminal) throw new Error('Project terminal is unavailable')
    return terminal
  }

  private emit(event: ProjectTerminalEvent): void { for (const listener of this.listeners) listener(event) }
}
