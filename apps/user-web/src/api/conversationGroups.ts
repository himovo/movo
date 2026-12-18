import axios from 'axios'

export type ConversationGroupColor = 'slate' | 'blue' | 'violet' | 'emerald' | 'amber' | 'rose'

export type RemoteConversationGroup = {
  id: string
  name: string
  color: ConversationGroupColor
  session_ids: string[]
}

const client = axios.create({ timeout: 12000 })

function authHeaders(authToken?: string | null) {
  return authToken ? { Authorization: `Bearer ${authToken}` } : {}
}

export async function fetchRemoteConversationGroups(
  authToken?: string | null,
): Promise<{ groups: RemoteConversationGroup[]; hasUpdated: boolean } | null> {
  if (!authToken) return null
  try {
    const response = await client.get('/askai-api/api/conversation-groups', {
      headers: authHeaders(authToken),
    })
    const data = response.data?.data
    if (!data || !Array.isArray(data.groups)) return null
    return {
      groups: data.groups,
      hasUpdated: Boolean(data.updated_at),
    }
  } catch {
    return null
  }
}

export async function saveRemoteConversationGroups(
  groups: RemoteConversationGroup[],
  authToken?: string | null,
): Promise<boolean> {
  if (!authToken) return false
  try {
    await client.put(
      '/askai-api/api/conversation-groups',
      { groups },
      { headers: authHeaders(authToken) },
    )
    return true
  } catch {
    return false
  }
}
