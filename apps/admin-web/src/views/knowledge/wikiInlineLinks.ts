export interface WikiInlineLink { id: string; title: string }

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function isWordCharacter(value: string): boolean {
  return /[A-Za-z0-9_]/.test(value)
}

function linkify(value: string, links: WikiInlineLink[]): string {
  if (!links.length) return escapeHtml(value)
  const lower = value.toLocaleLowerCase()
  let output = ''
  let cursor = 0
  while (cursor < value.length) {
    let best: { start: number; end: number; link: WikiInlineLink } | null = null
    for (const link of links) {
      const name = link.title.trim()
      if (!link.id || name.length < 2) continue
      let start = lower.indexOf(name.toLocaleLowerCase(), cursor)
      while (start >= 0) {
        const end = start + name.length
        if ((!isWordCharacter(name[0] || '') || !isWordCharacter(value[start - 1] || ''))
          && (!isWordCharacter(name[name.length - 1] || '') || !isWordCharacter(value[end] || ''))) {
          if (!best || start < best.start || (start === best.start && end > best.end)) best = { start, end, link }
          break
        }
        start = lower.indexOf(name.toLocaleLowerCase(), start + 1)
      }
    }
    if (!best) { output += escapeHtml(value.slice(cursor)); break }
    output += escapeHtml(value.slice(cursor, best.start))
    output += `<a href="#" class="wiki-inline-link" data-wiki-page-id="${escapeHtml(best.link.id)}">${escapeHtml(value.slice(best.start, best.end))}</a>`
    cursor = best.end
  }
  return output
}

export function renderWikiInlineMarkdown(value: string, links: WikiInlineLink[]): string {
  return value.split(/(`[^`]+`)/g).map(part => {
    if (part.startsWith('`') && part.endsWith('`')) return `<code>${escapeHtml(part.slice(1, -1))}</code>`
    return part.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map(segment => {
      if (segment.startsWith('**') && segment.endsWith('**')) return `<strong>${linkify(segment.slice(2, -2), links)}</strong>`
      if (segment.startsWith('*') && segment.endsWith('*')) return `<em>${linkify(segment.slice(1, -1), links)}</em>`
      return linkify(segment, links)
    }).join('')
  }).join('')
}
