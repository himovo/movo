import type { EvidenceBundleItem, EvidenceSourceItem } from './delivery'

const prefix = '#knowledge-source='

export function citationReference(target: string): string | null {
  if (!target.startsWith(prefix)) return null
  try {
    const reference = decodeURIComponent(target.slice(prefix.length))
    return /^[^\s:/?#]+:[^\s:/?#]+$/.test(reference) ? reference : null
  } catch { return null }
}

export function sourceMatchesCitation(source: EvidenceSourceItem, reference: string): boolean {
  return Boolean(source.document_id && source.chunk_id &&
    (source.citation_id === reference || `${source.document_id}:${source.chunk_id}` === reference))
}

// Resolve against the original message sources before display deduplication.
export function citationBundle(bundles: EvidenceBundleItem[], reference: string) {
  return bundles.find(bundle => bundle.sources?.some(source => sourceMatchesCitation(source, reference)))
}

export function combinedChannels(sources: EvidenceSourceItem[]): NonNullable<EvidenceSourceItem['retrieval_channels']> {
  return [...new Set(sources.flatMap(source => source.retrieval_channels || []))]
}

export function answerEvidenceBundle(bundle: EvidenceBundleItem | null, answer: string): EvidenceBundleItem | null {
  if (!bundle) return null
  // Older unified tool events projected model-only passages without source anchors.
  const available = bundle.sources.filter(source =>
    !(source.source_name === 'knowledge_search' && source.source_type === 'kb' && !source.document_id && !source.chunk_id))
  const text = answer.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g, '')
  const references = new Set([...text.matchAll(/\[[^\]\n]+\]\((#knowledge-source=[^\s)]+)\)/g)]
    .map(match => citationReference(match[1])).filter((value): value is string => Boolean(value)))
  const attributed = references.size > 0 || available.some(source => source.citation_status !== undefined)
  if (!attributed) return available.length ? { ...bundle, sources: available } : null
  const sources = available.filter(source => {
    if (!source.document_id) return source.citation_status !== 'candidate'
    return references.size > 0
      ? [...references].some(reference => sourceMatchesCitation(source, reference))
      : source.citation_status === 'cited'
  })
  return sources.length ? { ...bundle, sources } : null
}
