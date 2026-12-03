import type { ComputedRef, InjectionKey } from 'vue'
import type { ChatMessage } from './chatMessage'
import type { DocumentInfo } from './types'
import { canEditGeneratedImage } from './imageEditEligibility'
import { ensureMessageExecutionV3 } from '../../features/execution-v3/stores/messageExecution'
import { upsertDocumentEverywhere } from './documentArtifacts'

export interface ImageEditingContext {
  sessionId: string
  messageId: string
  canEditImage: (src: string, objectPath?: string) => boolean
  onEdited: (document: DocumentInfo) => void
}

export const imageEditingKey: InjectionKey<ComputedRef<ImageEditingContext | undefined>> = Symbol('image-editing')

export function imageEditingContext(sessionId: string | undefined, message?: ChatMessage): ImageEditingContext | undefined {
  const conversationId = sessionId || message?._backendSid
  if (!conversationId || !message?.message_id) return undefined
  return {
    sessionId: conversationId, messageId: message.message_id,
    canEditImage: (src, objectPath) => canEditGeneratedImage([
      ...(message.documents || []), ...(message.images || []),
      ...ensureMessageExecutionV3(message).state.artifacts,
    ], src, objectPath),
    onEdited: document => upsertDocumentEverywhere(message, null, document),
  }
}
