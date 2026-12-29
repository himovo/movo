import type { Change, Receipt } from '../features/steering/contract'
import type { KnowledgeReference } from '../api/knowledgeReferences'

interface SteeringBridge {
  steeringEnabled(session: string, run: string): Promise<boolean>
  steer(session: string, input: Omit<Change, 'method'> & {
    method: Change['method'] | 'GET'
    run_id: string
    generation: string
    text?: string
    attachments?: Array<{ name: string; mediaType: string; data: Uint8Array; relativePath?: string }>
    knowledge_references?: KnowledgeReference[]
  }): Promise<Receipt>
}

export function desktopSteering(native: boolean): SteeringBridge | undefined {
  const api = (globalThis as { __ASKAI_ELECTRON__?: Record<string, SteeringBridge> }).__ASKAI_ELECTRON__
  return native ? api?.dshNativeSession : api?.dshCodeSession
}
