import type { KnowledgeUsage } from './knowledge-usage';
import { apiClient } from './client';
import type { KnowledgeTaskPage } from './knowledge-tasks';

export interface GraphNode { usage?: KnowledgeUsage; id: string; title: string; kind: 'entity' | 'concept'; description: string; attributes: string[]; attributeEvidence: Array<{ text: string; quote: string; documentId: string; documentTitle: string; chunkId: string }>; linkCount: number; sourceCount: number; sources: Array<{ documentId: string; documentTitle: string }> }
export interface GraphQualifier { label: string; value: string; quote: string; chunkIds: string[] }
export interface GraphEvidence { stateEvidence?: { mode: string; quote: string; chunkIds: string[] }; assertion?: string; qualifiers?: GraphQualifier[]; id: string; documentId: string; documentTitle: string; chunkId: string; quote: string; description: string }
export interface GraphEdge { source: string; target: string; type: string; hidden: boolean; evidence: GraphEvidence[] }
export interface GraphData { nodes: GraphNode[]; edges: GraphEdge[]; total: number; truncated: boolean }
export interface GraphDocument { id: string; name: string; status: string; stage: string; progress: number; error: string; nodeCount: number; factCount: number; current: boolean }
export interface GraphCandidate { id: string; name: string; directoryId: string; status: string; nodeCount: number; current: boolean }

export async function fetchGraphStatus() {
  const { data } = await apiClient.get<{ enabled: boolean; connected: boolean }>('/api/knowledge/graph/status');
  return data;
}
export async function fetchGraph(params: { center?: string; query?: string; limit?: number } = {}) {
  const { data } = await apiClient.get<GraphData>('/api/knowledge/graph/overview', { params });
  return data;
}
export async function fetchGraphDocuments() {
  const { data } = await apiClient.get<GraphDocument[]>('/api/knowledge/graph/documents');
  return data;
}
export async function fetchGraphTasks(page = 1, pageSize = 20) {
  const { data } = await apiClient.get<KnowledgeTaskPage<GraphDocument>>('/api/knowledge/graph/tasks', { params: { page, pageSize } });
  return data;
}
export async function retryGraphCleanup(documentId: string) {
  await apiClient.post(`/api/knowledge/graph/cleanup/${encodeURIComponent(documentId)}/retry`);
}
export async function fetchGraphBackfillCandidates(params: { query: string; directoryId: string; page: number; pageSize: number }) {
  const { data } = await apiClient.get<{ items: GraphCandidate[]; total: number; page: number; pageSize: number }>('/api/knowledge/graph/backfill-candidates', { params });
  return data;
}
export async function backfillGraph(documentIds: string[]) {
  const { data } = await apiClient.post<{ jobs: Array<{ documentId: string; jobId?: string; status: string; error?: string }> }>('/api/knowledge/graph/backfill', { documentIds });
  return data;
}
export async function renameGraphEntity(id: string, title: string) {
  await apiClient.put(`/api/knowledge/graph/entities/${encodeURIComponent(id)}`, { title });
}
export async function mergeGraphEntities(sourceId: string, targetId: string) {
  await apiClient.post('/api/knowledge/graph/entities/merge', { sourceId, targetId });
}
export async function splitGraphEntity(entityId: string, documentId: string, title: string) {
  await apiClient.post('/api/knowledge/graph/entities/split', { entityId, documentId, title });
}
export async function hideGraphRelation(edge: Pick<GraphEdge, 'source' | 'target' | 'type'>) {
  await apiClient.post('/api/knowledge/graph/relations/hide', edge);
}
export async function showGraphRelation(edge: Pick<GraphEdge, 'source' | 'target' | 'type'>) {
  await apiClient.post('/api/knowledge/graph/relations/show', edge);
}
