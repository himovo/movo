import type { DshNativeEvent } from '../../../shared/contracts'
import { readNativeToolResult } from '../native_tool_result'

const navigationTools = new Set([
  'mcp__chrome-devtools-mcp__navigate_page',
  'mcp__chrome-devtools-mcp__new_page',
  'mcp__chrome-devtools-mcp__select_page',
])

// Both live streams can carry the same event. Only a visible page consumes the turn.
export class BrowserRevealGate {
  private readonly turns = new Map<string, { after: number; pending: Set<string> }>()
  begin(sessionId: string, after: number): void { this.turns.set(sessionId, { after, pending: new Set() }) }
  end(sessionId: string): void { this.turns.delete(sessionId) }
  clear(): void { this.turns.clear() }

  accept(sessionId: string, event: DshNativeEvent, reveal: () => boolean): void {
    const turn = this.turns.get(sessionId)
    if (!turn || event.cursor <= turn.after) return
    turn.after = event.cursor
    const { nativeType, data } = event
    if (nativeType === 'turn/end') return this.end(sessionId)
    const name = String(data.name || '')
    if (nativeType === 'tool/call') {
      if (navigationTools.has(name) && data.callId) turn.pending.add(String(data.callId))
      return
    }
    const dispatch = nativeType === 'tool/ptc-dispatch' || nativeType === 'tool/code-dispatch'
    if (!dispatch && nativeType !== 'tool/result') return
    const message = data.message as { source?: { callId?: string }; toolCallId?: string } | undefined
    const id = String(data.callId || message?.source?.callId || message?.toolCallId || '')
    const matched = !dispatch && turn.pending.delete(id)
    if (!matched && !navigationTools.has(name)) return
    if (data.error || readNativeToolResult({ ...data, codeDispatch: dispatch }).error) return
    if (reveal()) this.end(sessionId)
  }
}
