import { createHash } from 'node:crypto'
import { materializeModelImages } from './official-host/model-image-compat.mjs'
import { postGatewayNdjson } from './model-gateway-http-client.mjs'

function key(ref) {
  if (/^sha256:[a-f0-9]{64}$/.test(ref?.attachmentId)) return ref.attachmentId + ':' + ref.mediaType
}

// Keep only confirmed identifiers, never the screenshot bytes.
export class GatewayImages {
  #sessions = new Map()

  clear(sessionId) {
    this.#sessions.delete(sessionId)
  }

  async send(config, attachments, body, signal) {
    const { sessionId } = body
    const previous = this.#sessions.get(sessionId)
    const next = new Map()
    let usedRefs = false
    const transfer = {
      lookup(ref) {
        const id = key(ref)
        const url = previous?.get(id)
        if (url) {
          usedRefs = true
          next.set(id, url)
          return url
        }
      },
      record(ref, url) {
        const id = key(ref)
        if (id) next.set(id, 'movo-image:' + createHash('sha256').update(url).digest('hex'))
      },
    }
    const post = async (reuse) => {
      signal?.throwIfAborted()
      const messages = await materializeModelImages(body.messages, attachments,
        config.visionEnabled === true, reuse && sessionId ? transfer : undefined)
      const payload = { ...body, messages }
      if (reuse && usedRefs) payload.imageRefs = true
      const headers = { authorization: `Bearer ${config.accessToken}` }
      if (sessionId && next.size) headers['x-movo-images'] = 'v1'
      return postGatewayNdjson(config.gatewayUrl, payload, { headers, signal })
    }
    let response = await post(true)
    // Only replay a pre-dispatch cache miss or an older gateway rejecting the new field.
    if (usedRefs && (response.status === 409 || response.status === 422)) {
      const error = await response.json().catch(() => null)
      const miss = response.status === 409 && error?.error?.code === 'image_cache_miss'
      const legacy = response.status === 422 && Array.isArray(error?.detail) &&
        error.detail.some(item => item.type === 'extra_forbidden' && item.loc?.at(-1) === 'imageRefs')
      if (!miss && !legacy) return { ...response, json: async () => error }
      this.clear(sessionId)
      response = await post(false)
    }
    if (response.ok && next.size) {
      this.clear(sessionId)
      if (response.headers['x-movo-images'] === 'v1' && next.size <= 256) {
        this.#sessions.set(sessionId, next)
        if (this.#sessions.size > 64) this.clear(this.#sessions.keys().next().value)
      }
    }
    return response
  }
}
