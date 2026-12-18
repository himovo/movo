/** Pages represented by a parsed chunk, when the parser retained provenance. */
export function sourceProvenancePages(metadata: unknown): number[] {
  if (!metadata || typeof metadata !== 'object') return []
  const meta = metadata as Record<string, any>
  const items = meta.doclingMeta?.doc_items
  if (!Array.isArray(items)) return []
  const pages = new Set<number>()
  for (const item of items) {
    for (const provenance of Array.isArray(item?.prov) ? item.prov : []) {
      const page = Number(provenance?.page_no)
      if (Number.isSafeInteger(page) && page > 0) pages.add(page)
    }
  }
  return [...pages].sort((a, b) => a - b)
}
