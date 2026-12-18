import type { KnowledgeDocumentItem } from '@/api/knowledge-documents';

export function shouldPollDocument(doc: KnowledgeDocumentItem) {
  const previewPending = ['pending', 'queued', 'running'].includes(doc.previewStatus);
  const learningPending = !['indexed', 'failed'].includes(doc.status)
    && [doc.parseStatus, doc.chunkStatus, doc.indexStatus].some(
      (status) => ['queued', 'running'].includes(status),
    );
  return previewPending || learningPending;
}
