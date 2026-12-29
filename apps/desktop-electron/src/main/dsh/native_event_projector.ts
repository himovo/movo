import { projectSteering } from './steering/projection'
import type { DshExecutionEvent, DshNativeEvent } from '../../shared/contracts'
import { projectToolArguments } from './native_tool_arguments'
import { readNativeToolResult } from './native_tool_result'
import { presentedArtifacts } from './presented_artifacts'

const streamedAssistantText = new Map<string, string>()
const internalSkillCalls = new Set<string>()

function skillCallKey(sessionId: string, callId: string): string {
  return `${sessionId}:${callId}`
}

function assistantMessageId(data: Record<string, any>): string {
  // DSH text deltas do not carry the final message UUID, but both the deltas
  // and the completed message share the same turn/step coordinates. Using
  // those coordinates keeps the live explanation and its completion in one
  // V3 item instead of rendering the same model text twice.
  if (data.turn !== undefined && data.step !== undefined) {
    return `assistant:${String(data.turn)}:${String(data.step)}`
  }
  return String(data.messageId || data.message?.id || `assistant:${data.turn || 0}:${data.step || 0}`)
}

function streamedTextKey(sessionId: string, data: Record<string, any>): string {
  return `${sessionId}:${assistantMessageId(data)}`
}

function base(sessionId: string, event: DshNativeEvent) {
  return {
    v: 3 as const,
    event_id: `dsh-local:${sessionId}:${event.cursor}`,
    id: `dsh-local:${sessionId}:${event.cursor}`,
    ts: event.time,
    revision: Math.max(1, event.cursor),
    stream_seq: event.cursor,
    stream_seq_end: event.cursor,
  }
}

function blocks(data: Record<string, any>): any[] {
  return Array.isArray(data.message?.content) ? data.message.content : []
}

function textOfMessage(data: Record<string, any>): string {
  if (typeof data.message?.content === 'string') return data.message.content
  return blocks(data).filter(block => block?.type === 'text').map(block => String(block.text || '')).join('')
}

function failureDetails(reasonValue: unknown): { message?: string; code?: string } {
  if (!reasonValue || typeof reasonValue !== 'object') return {}
  const reason = reasonValue as Record<string, any>
  const failure = reason.error && typeof reason.error === 'object'
    ? reason.error
    : reason.failure && typeof reason.failure === 'object'
      ? reason.failure
      : undefined
  if (!failure) return {}
  const message = typeof failure.message === 'string' ? failure.message.trim().slice(0, 2_000) : ''
  const code = typeof failure.code === 'string' ? failure.code.trim().slice(0, 100) : ''
  return {
    ...(message ? { message } : {}),
    ...(code ? { code } : {}),
  }
}

function normalize(event: DshNativeEvent): { type: string; data: Record<string, any> } {
  const data = { ...(event.data as Record<string, any>) }
  if (event.nativeType === 'tool/code-dispatch-start' || event.nativeType === 'tool/ptc-dispatch-start') {
    return { type: 'tool/call', data: {
      callId: String(data.subCallId || ''), parentCallId: String(data.parentCallId || ''),
      rootCallId: String(data.rootCallId || ''), name: String(data.name || 'tool'),
      arguments: projectToolArguments(data.arguments), codeDispatch: true,
    } }
  }
  if (event.nativeType === 'tool/code-dispatch' || event.nativeType === 'tool/ptc-dispatch') {
    return { type: 'tool/result', data: {
      callId: String(data.subCallId || ''), parentCallId: String(data.parentCallId || ''),
      rootCallId: String(data.rootCallId || ''), name: String(data.name || 'tool'),
      arguments: projectToolArguments(data.arguments), content: data.content || [], isError: Boolean(data.isError), codeDispatch: true,
    } }
  }
  return { type: event.nativeType, data }
}

export function projectNativeEvent(sessionId: string, event: DshNativeEvent): DshExecutionEvent | null {
  const normalized = normalize(event)
  const data = normalized.data
  const common = base(sessionId, event)
  if (normalized.type === 'movo/steering') return projectSteering(common, data)
  if (normalized.type === 'turn/start') return { ...common, type: 'run.started', payload: { kernel: 'dsh', source: 'desktop' } }
  if (normalized.type === 'turn/end') {
    for (const key of streamedAssistantText.keys()) if (key.startsWith(`${sessionId}:`)) streamedAssistantText.delete(key)
    for (const key of internalSkillCalls) if (key.startsWith(`${sessionId}:`)) internalSkillCalls.delete(key)
    const reason = String(data.reason?.kind || data.reason || 'stop')
    const type = ['cancelled', 'aborted', 'user'].includes(reason) ? 'run.cancelled' : reason === 'error' ? 'run.failed' : 'run.completed'
    return { ...common, type, payload: { reason, ...(type === 'run.failed' ? failureDetails(data.reason) : {}) } }
  }
  if (normalized.type === 'assistant/chunk' && data.chunk?.type === 'text-delta' && data.chunk.text) {
    const itemId = assistantMessageId(data)
    const key = streamedTextKey(sessionId, data)
    streamedAssistantText.set(key, `${streamedAssistantText.get(key) || ''}${String(data.chunk.text)}`)
    return { ...common, type: 'item.delta', item_kind: 'final_answer', item_id: itemId, payload: { text: String(data.chunk.text), provisional: true } }
  }
  if (normalized.type === 'assistant/message') {
    const commentary = blocks(data).some(block => block?.type === 'tool-call')
    const itemId = assistantMessageId(data)
    const key = streamedTextKey(sessionId, data)
    const text = textOfMessage(data) || streamedAssistantText.get(key) || ''
    streamedAssistantText.delete(key)
    if (!text) return null
    return { ...common, type: 'item.completed', item_kind: commentary ? 'commentary' : 'final_answer', item_id: itemId, payload: { text, source: 'model', provisional: false, ...(commentary ? { retract_provisional: true } : {}) } }
  }
  if (normalized.type === 'skill/selected') {
    const sourceId = String(data.sourceId || data.source_id || '').trim()
    const skillName = String(data.displayName || data.display_name || '').trim()
    const sourceScope = String(data.sourceScope || data.source_scope || '').trim()
    const selectionMode = String(data.selectionMode || data.selection_mode || 'manual').trim()
    if (
      !sourceId || !skillName
      || !['personal', 'organization'].includes(sourceScope)
      || !['manual', 'automatic'].includes(selectionMode)
    ) return null
    return {
      ...common,
      type: 'item.completed',
      item_kind: 'activity',
      item_id: `selected-skill:${sourceId}`,
      payload: {
        category: 'skill', skill_name: skillName,
        source_scope: sourceScope, selection_mode: selectionMode,
      },
    }
  }
  if (normalized.type === 'deliverables/presented') {
    const artifacts = presentedArtifacts(sessionId, event)
    return artifacts.length ? { ...common, type: 'item.completed', item_kind: 'tool', item_id: `presented:${event.cursor}`, payload: {
      name: 'present', display_name: 'present', ...(data.callId ? { callId: data.callId } : {}), status: 'succeeded', ok: true, artifacts,
    } } : null
  }
  if (normalized.type === 'tool/call') {
    const callId = String(data.callId || event.cursor)
    if (String(data.name || '') === 'skill') {
      internalSkillCalls.add(skillCallKey(sessionId, callId))
      return null
    }
    const args = projectToolArguments(data.arguments) || {}
    return { ...common, type: 'item.started', item_kind: 'tool', item_id: callId, payload: {
      callId, name: String(data.name || 'tool'), display_name: String(data.name || 'tool'),
      args, parent_call_id: String(data.parentCallId || ''),
      root_call_id: String(data.rootCallId || ''), code_dispatch: Boolean(data.codeDispatch), status: 'running',
    } }
  }
  if (normalized.type === 'tool/result') {
    const callId = String(data.callId || data.message?.source?.callId || event.cursor)
    const internalKey = skillCallKey(sessionId, callId)
    if (internalSkillCalls.delete(internalKey)) return null
    const result = readNativeToolResult(data)
    const declaredName = String(data.name || '').trim()
    const suppliedArguments = projectToolArguments(data.arguments)
    return { ...common, type: result.error ? 'item.failed' : 'item.completed', item_kind: 'tool', item_id: callId, payload: {
      callId,
      ...(declaredName ? { name: declaredName, display_name: declaredName } : {}),
      ...(suppliedArguments ? { args: suppliedArguments } : {}),
      ...(data.parentCallId ? { parent_call_id: String(data.parentCallId) } : {}),
      ...(data.rootCallId ? { root_call_id: String(data.rootCallId) } : {}),
      ...(data.codeDispatch ? { code_dispatch: true } : {}),
      status: result.error ? 'failed' : 'succeeded', ok: !result.error,
      ...(result.error ? { error: result.text.slice(0, 50_000) } : { result_summary: result.text.slice(0, 50_000) }),
      ...(result.artifacts.length ? { artifacts: result.artifacts } : {}),
      ...(result.images.length ? { images: result.images } : {}),
    } }
  }
  if (normalized.type === 'approval/asked') {
    const approvalId = String(data.id || event.cursor)
    return { ...common, type: 'item.started', item_kind: 'approval', item_id: approvalId, payload: {
      source: 'dsh-local', approval_id: approvalId, action_id: approvalId,
      tool_name: String(data.toolName || 'tool'), display_name: String(data.toolName || 'tool'),
      call_id: String(data.callId || ''), reason: String(data.reason || ''), status: 'pending',
    } }
  }
  if (normalized.type === 'approval/decided') {
    const approvalId = String(data.id || event.cursor)
    return { ...common, type: 'item.completed', item_kind: 'approval', item_id: approvalId, payload: {
      source: 'dsh-local', approval_id: approvalId, action_id: approvalId,
      outcome: String(data.outcome || 'unavailable'), status: 'decided',
    } }
  }
  if (normalized.type === 'agent/status') return { ...common, type: 'item.updated', item_kind: 'activity', item_id: 'agent-status', payload: { status: String(data.status || '') } }
  return null
}
