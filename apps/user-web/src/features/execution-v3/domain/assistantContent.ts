import type { ExecutionEventV3 } from './protocol'

export type AssistantContentTarget = {
  content: string
}

/**
 * Commit only classified final-answer text to the answer body.
 * Live previews read the execution store until classification.
 */
export function applyAssistantContentEvent(
  message: AssistantContentTarget,
  event: ExecutionEventV3,
): void {
  if (event.item_kind === 'final_answer' && event.type === 'item.delta') {
    // The Execution Store already accumulated and exposed this native delta.
    // Its semantic destination is unknown until message completion.
    return
  }
  if (event.item_kind === 'final_answer' && event.type === 'item.completed') {
    message.content = String(event.payload?.text ?? message.content)
  }
}
