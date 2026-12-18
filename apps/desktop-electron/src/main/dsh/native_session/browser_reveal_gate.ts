// A turn owns one reveal intent; replay and duplicate stream delivery do not.
export class BrowserRevealGate {
  private readonly turns = new Map<string, { after: number; revealed: boolean }>()
  begin(sessionId: string, after: number): void { this.turns.set(sessionId, { after, revealed: false }) }
  end(sessionId: string): void { this.turns.delete(sessionId) }
  clear(): void { this.turns.clear() }
  consume(sessionId: string, cursor: number, type: string, name: string): boolean {
    const turn = this.turns.get(sessionId)
    if (!turn || turn.revealed || cursor <= turn.after) return false
    if (!['tool/call', 'tool/code-dispatch-start', 'tool/ptc-dispatch-start'].includes(type)
        || !name.startsWith('mcp__chrome-devtools-mcp__')) return false
    turn.revealed = true
    return true
  }
}
