export interface KnowledgeTaskPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  activeCount: number;
  runningCount: number;
  queuedCount: number;
  failedCount: number;
  documentCount: number;
  latestCompletedAt?: string | null;
}
