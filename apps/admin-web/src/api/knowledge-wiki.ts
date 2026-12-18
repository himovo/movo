import type { KnowledgeUsage } from './knowledge-usage';
import { apiClient } from './client';
import type { KnowledgeTaskPage } from './knowledge-tasks';

export interface WikiSource { documentId: string; generationId: string; chunkIds: string[]; description: string; details: string }
export interface WikiPage { usage?: KnowledgeUsage; id: string; kind: 'index' | 'summary' | 'concept' | 'entity'; title: string; description: string; body: string; aliases: string[]; links: string[]; linkTitles?: Record<string, string>; linkTargets?: Array<{ id: string; title: string }>; documentNames?: Record<string, string>; sources: WikiSource[]; status: string; manualOverride: boolean; reviewRequired?: boolean; updatedAt: string }
export interface WikiDocument { id: string; name: string; status: string; stage: string; progress: number; pageCount: number; updatedAt?: string; error: string; current: boolean }
export interface WikiBackfillDocument { id: string; name: string; directoryId: string; status: string; pageCount: number; current: boolean }
export interface WikiRevision { id: string; at: string; reason: string; actor: string; title: string; body: string }
export interface WikiTreeNode { id: string; parentId: string | null; pageId: string | null; title: string; kind: 'category' | 'entity' | 'concept'; description: string; relationKind: 'navigation' | 'subtopic' | 'type_of'; manualOverride: boolean; sortOrder: number; unread?: boolean }
export interface WikiTreeJob { jobId: string; status: 'queued' | 'running' | 'ready' | 'failed'; stage: string; error: string; updatedAt?: string }
export interface WikiGraphNode { usage?: KnowledgeUsage; id: string; title: string; kind: 'summary' | 'concept' | 'entity'; description: string; linkCount: number; sourceCount: number }
export interface WikiGraphEdge { source: string; target: string; kind: 'link' | 'source' }
export interface WikiGraphData { nodes: WikiGraphNode[]; edges: WikiGraphEdge[]; total: number; truncated: boolean }

export async function fetchWikiTree() {
  const { data } = await apiClient.get<WikiTreeNode[]>('/api/knowledge/wiki/tree');
  return data;
}
export async function markWikiTreeNodeRead(id: string) {
  await apiClient.post(`/api/knowledge/wiki/tree/nodes/${encodeURIComponent(id)}/read`);
}
export async function markAllWikiTreeNodesRead() {
  await apiClient.post('/api/knowledge/wiki/tree/read-all');
}
export async function createWikiCategory(title: string, parentId: string | null) {
  const { data } = await apiClient.post<WikiTreeNode[]>('/api/knowledge/wiki/tree/categories', { title, parentId });
  return data;
}
export async function updateWikiNode(id: string, payload: { parentId: string | null; title?: string; relationKind: WikiTreeNode['relationKind']; sortOrder: number }) {
  const { data } = await apiClient.put<WikiTreeNode[]>(`/api/knowledge/wiki/tree/nodes/${encodeURIComponent(id)}`, payload);
  return data;
}
export async function deleteWikiCategory(id: string) {
  const { data } = await apiClient.delete<WikiTreeNode[]>(`/api/knowledge/wiki/tree/categories/${encodeURIComponent(id)}`);
  return data;
}
export async function rebuildWikiTree() {
  const { data } = await apiClient.post<{ jobId: string }>('/api/knowledge/wiki/tree/rebuild');
  return data;
}
export async function fetchWikiTreeJobStatus() {
  const { data } = await apiClient.get<WikiTreeJob | null>('/api/knowledge/wiki/tree/rebuild/status');
  return data;
}

export async function fetchWikiPages(query = '', kind = 'all', page = 1, directoryId = '') {
  const { data } = await apiClient.get<{ items: WikiPage[]; total: number }>('/api/knowledge/wiki/pages', { params: { query, kind, page, directoryId } });
  return data;
}
export async function fetchWikiGraph(params: { mode?: 'overview' | 'focus'; center?: string; kinds?: string[]; limit?: number } = {}) {
  const { data } = await apiClient.get<WikiGraphData>('/api/knowledge/wiki/graph', {
    params: { mode: params.mode || 'overview', center: params.center || '', kinds: params.kinds?.join(',') || '', limit: params.limit || 280 },
  });
  return data;
}
export async function searchWikiGraph(query: string) {
  const { data } = await apiClient.get<Array<Pick<WikiGraphNode, 'id' | 'title' | 'kind'>>>('/api/knowledge/wiki/graph/search', { params: { query } });
  return data;
}
export async function fetchWikiPage(id: string) {
  const { data } = await apiClient.get<WikiPage>(`/api/knowledge/wiki/pages/${encodeURIComponent(id)}`);
  return data;
}
export async function fetchWikiDocuments() {
  const { data } = await apiClient.get<WikiDocument[]>('/api/knowledge/wiki/documents');
  return data;
}
export async function fetchWikiTasks(page = 1, pageSize = 20) {
  const { data } = await apiClient.get<KnowledgeTaskPage<WikiDocument>>('/api/knowledge/wiki/tasks', { params: { page, pageSize } });
  return data;
}
export async function fetchWikiBackfillCandidates(params: { query: string; directoryId: string; page: number; pageSize: number }) {
  const { data } = await apiClient.get<{ items: WikiBackfillDocument[]; total: number; page: number; pageSize: number }>('/api/knowledge/wiki/backfill-candidates', { params });
  return data;
}
export async function backfillWiki(documentIds: string[]) {
  const { data } = await apiClient.post<{ jobs: Array<{ documentId: string; jobId?: string; status: string; error?: string }> }>('/api/knowledge/wiki/backfill', { documentIds });
  return data;
}
export async function editWikiPage(id: string, payload: Pick<WikiPage, 'title' | 'description' | 'body' | 'aliases'>) {
  const { data } = await apiClient.put<WikiPage>(`/api/knowledge/wiki/pages/${encodeURIComponent(id)}`, payload);
  return data;
}
export async function fetchWikiRevisions(id: string) {
  const { data } = await apiClient.get<WikiRevision[]>(`/api/knowledge/wiki/pages/${encodeURIComponent(id)}/revisions`);
  return data;
}
export async function restoreWikiRevision(id: string, revisionId: string) {
  const { data } = await apiClient.post<WikiPage>(`/api/knowledge/wiki/pages/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revisionId)}/restore`);
  return data;
}
