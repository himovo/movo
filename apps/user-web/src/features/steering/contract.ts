import type { KnowledgeReference } from '../../api/knowledgeReferences'
import type { PendingDocument } from '../../components/chat/types'
import type { ExecutionItemV3 } from '../execution-v3/domain/model'
import type { ChatMessage } from '../../components/chat/chatMessage'

export type SteeringTarget = {
  session: string
  run: string
  user: string
  tenant: string
  token?: string
  desktop?: { native: boolean; kernel: string }
}

export type Draft = {
  text: string
  images: File[]
  documents: PendingDocument[]
  references: KnowledgeReference[]
}

export type Change = {
  method: 'POST' | 'PATCH' | 'DELETE'
  request_id: string
  steering_id?: string
  expected_revision?: number
  approval_action_id?: string
  replaces?: string[]
}

export type Receipt = {
  steering_id: string
  revision: number
  phase: string
  approval_status?: string
}

export function draftKey(target: SteeringTarget) {
  return JSON.stringify([target.tenant, target.user, target.session, target.run, target.desktop?.kernel])
}

export function editable(item: ExecutionItemV3, target?: SteeringTarget) {
  return !!target && item.kind === 'steering' && item.payload.run_id === target.run &&
    item.status === 'running' && item.payload.phase === 'queued' && !!item.payload.steering_id &&
    Number.isSafeInteger(item.payload.revision)
}

export function retryInput(messages: ChatMessage[], run: string) {
  const index = messages.findIndex(m => m.role === 'assistant' && m.message_id === run)
  if (index < 1) return
  const original = messages.slice(0, index).reverse().find(m => m.role === 'user')
  const state = messages[index]._execV3?.state
  if (!original || !state) return
  const entries = state.order.map(id => state.items[id]).filter(item =>
    item.kind === 'steering' && item.payload.phase === 'incorporated' && item.payload.run_id === run)
  if (!entries.length) return
  return {
    text: [original.content, ...entries.map(item => item.payload.text)].filter(Boolean).join('\n\n'),
    references: original.knowledge_references || [],
    reattach: !!(original.documents?.length || original.images?.length ||
      entries.some(item => item.payload.attachments?.length || item.payload.references?.length)),
  }
}
