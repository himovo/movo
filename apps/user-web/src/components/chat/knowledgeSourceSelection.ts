import type { EvidenceSourceItem } from '../../features/execution-v3/domain/delivery'

export function sourceViewerSelection(sources: EvidenceSourceItem[], selected: EvidenceSourceItem): EvidenceSourceItem[] {
  const generation = selected.source_anchor?.generationId
  return [selected, ...sources.filter(item => item.document_id === selected.document_id
    && Boolean(item.chunk_id) && item.chunk_id !== selected.chunk_id
    && (generation === undefined || item.source_anchor?.generationId === generation))]
}
