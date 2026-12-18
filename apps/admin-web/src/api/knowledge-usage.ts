import { apiClient } from './client';

export interface KnowledgeUsage { questionCount: number; viewCount: number }

export async function recordKnowledgeView(kind: 'wiki' | 'graph', id: string, eventId = crypto.randomUUID()) {
  const { data } = await apiClient.post<KnowledgeUsage>(`/api/knowledge/usage/${kind}/${encodeURIComponent(id)}/views`, { eventId });
  return data;
}


export async function fetchKnowledgeUsage(kind: 'wiki' | 'graph', ids: string[]) {
  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += 80) batches.push(ids.slice(index, index + 80));
  const results = await Promise.all(batches.map(async batch => {
    const { data } = await apiClient.get<Record<string, KnowledgeUsage>>(`/api/knowledge/usage/${kind}`, { params: { ids: batch.join(',') } });
    return data;
  }));
  return Object.assign({}, ...results) as Record<string, KnowledgeUsage>;
}
