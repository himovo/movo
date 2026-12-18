import { createApiClient } from './client'

const client = createApiClient({
  baseURL: '/askai-api',
  timeout: 15000,
})

export interface ChatModelOption {
  id: string
  displayName: string
  modelName: string
  providerName: string
  providerType: string
  runtimeKind?: string
  capabilities?: string[]
  isDefault: boolean
  healthStatus: string
  reasoning?: { labels?: Record<string, string>; levels: string[]; defaultLevel: string }
}

export async function fetchChatModels(mainId = 'default'): Promise<ChatModelOption[]> {
  const response = await client.get('/api/models/available', { params: { main_id: mainId, capability: 'chat' } })
  return Array.isArray(response.data) ? response.data : response.data?.data || []
}

export async function fetchImageModels(mainId = 'default'): Promise<ChatModelOption[]> {
  const response = await client.get('/api/models/images/available', { params: { main_id: mainId } })
  return Array.isArray(response.data) ? response.data : response.data?.data || []
}

const preferencePath = '/api/models/reasoning-preference'
export async function getReasoningPreference(model: string, session: string) {
  const response = await client.get<{ level: string | null }>(preferencePath, { params: { model, session }, timeout: 3000 })
  return response.data.level
}
export async function saveReasoningPreference(model: string, session: string, level: string, initialize: boolean) {
  await client.put(preferencePath, { model, session, level, initialize }, { timeout: 5000 })
}
