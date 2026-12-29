import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'

import { stableModelRequest } from './official-host/model-request-compat.mjs'
import { compatibleModelToolCall } from './official-host/model-tool-call-compat.mjs'
import { GatewayImages } from './gateway-images.mjs'

function failureCode(error, partial = false) {
  if (!partial && error?.retryable === true) {
    if (error.code === 'model_transport') return 'TRANSPORT'
    if (error.code === 'model_timeout') return 'TIMEOUT'
  }
  return String(error?.code ?? 'askai_model_gateway_error').toUpperCase()
}

async function *readNdjson(response) {
  if (response.body === null) throw new Error('MOVO Model Gateway returned an empty stream')
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true })
    while (buffer.includes('\n')) {
      const index = buffer.indexOf('\n')
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (line) yield JSON.parse(line)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) yield JSON.parse(buffer)
}

export class AskaiModelGatewayAdapter extends LlmAdapter {
  #images = new GatewayImages()
  #knowledgeModeBySession = new Map()

  constructor(config, attachments) {
    super()
    this.config = Object.freeze(structuredClone(config))
    this.attachments = attachments
  }

  updateCredential({ gatewayUrl, accessToken }) {
    if (!gatewayUrl || !accessToken) throw new Error('MOVO Model Gateway credential is incomplete')
    this.config = Object.freeze({ ...this.config, gatewayUrl, accessToken })
  }

  setKnowledgeMode(sessionId, enabled) {
    this.#knowledgeModeBySession.set(sessionId, enabled === true)
  }

  clearKnowledgeMode(sessionId) {
    this.#images.clear(sessionId)
    this.#knowledgeModeBySession.delete(sessionId)
  }

  async listModels(provider) {
    return [{
      id: this.config.modelName,
      name: this.config.displayName || this.config.modelName,
      provider,
      contextWindow: this.config.contextWindow || undefined,
      inputModalities: this.config.visionEnabled ? ['text', 'image'] : ['text'],
    }]
  }

  async resolveModel(provider, model) {
    if (model !== this.config.modelName) throw new Error(`profile model mismatch: ${model}`)
    return {
      provider,
      id: model,
      name: this.config.displayName || model,
      context: this.config.contextWindow ? { contextWindow: this.config.contextWindow } : undefined,
      defaultMaxTokens: this.config.maxOutputTokens || undefined,
      inputModalities: this.config.visionEnabled ? ['text', 'image'] : ['text'],
    }
  }

  async *stream(options) {
    const request = stableModelRequest(options)
    const response = await this.#images.send(this.config, this.attachments, {
      profileVersion: this.config.profileVersion,
      modelInstanceId: this.config.modelInstanceId,
      provider: options.provider,
      model: options.model,
      system: request.system,
      messages: request.messages,
      tools: options.tools,
      maxTokens: options.maxTokens,
      sessionId: options.sessionId,
      knowledgeQaEnabled: this.#knowledgeModeBySession.get(options.sessionId) === true,
    }, options.signal)
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      const message = payload?.error?.message ?? `MOVO Model Gateway returned ${response.status}`
      throw new LlmError(message, failureCode(payload?.error), { status: response.status })
    }
    let text = ''
    let textStarted = false
    let nextBlockIndex = 0
    let usage
    let finishReason = { kind: 'stop' }
    for await (const event of readNdjson(response)) {
      if (event?.type === 'text-delta') {
        const delta = String(event.text ?? '')
        if (!delta) continue
        if (!textStarted) {
          textStarted = true
          yield { type: 'block-start', index: nextBlockIndex, blockType: 'text' }
        }
        text += delta
        yield { type: 'text-delta', index: nextBlockIndex, text: delta }
      } else if (event?.type === 'tool-call') {
        const compatible = compatibleModelToolCall(event)
        if (textStarted) {
          yield { type: 'block-end', index: nextBlockIndex, block: { type: 'text', text } }
          nextBlockIndex += 1
          textStarted = false
        }
        const id = String(compatible.id ?? '')
        const name = String(compatible.name ?? '')
        const args = String(compatible.arguments ?? '{}')
        yield { type: 'block-start', index: nextBlockIndex, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: nextBlockIndex, id, name, argumentsDelta: args }
        yield { type: 'block-end', index: nextBlockIndex, block: { type: 'tool-call', id, name, arguments: args } }
        nextBlockIndex += 1
      } else if (event?.type === 'usage') {
        usage = event.usage
      } else if (event?.type === 'finish') {
        finishReason = event.reason ?? finishReason
      } else if (event?.type === 'error') {
        const message = event.error?.message ?? 'MOVO Model Gateway stream failed'
        throw new LlmError(message, failureCode(event.error, textStarted || nextBlockIndex > 0))
      }
    }
    if (!text && nextBlockIndex === 0) {
      throw new LlmError('MOVO Model Gateway returned no text or tool calls', 'EMPTY_MODEL_RESPONSE', { retryable: true })
    }
    if (textStarted) yield { type: 'block-end', index: nextBlockIndex, block: { type: 'text', text } }
    if (usage !== undefined) yield { type: 'usage', usage }
    yield { type: 'finish', reason: finishReason }
  }
}

export const name = 'askai-model-gateway'
export const inject = ['llm']

export function apply(ctx, config) {
  if (!config?.gatewayUrl || !config?.accessToken || !config?.modelInstanceId || !config?.modelName) {
    throw new Error('MOVO Model Gateway profile is incomplete')
  }
  return ctx.llm.registerAdapter(['askai-model-gateway'], new AskaiModelGatewayAdapter(config))
}
