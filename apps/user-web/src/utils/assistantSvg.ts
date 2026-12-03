const SVG_NS = 'http://www.w3.org/2000/svg'
const tags = new Set('svg g defs symbol use title desc path rect circle ellipse line polyline polygon text tspan textPath linearGradient radialGradient stop clipPath mask pattern marker filter feGaussianBlur feOffset feBlend feColorMatrix feComponentTransfer feFuncR feFuncG feFuncB feFuncA feMerge feMergeNode feFlood feComposite feDropShadow style'.toLowerCase().split(' '))

/** Return a standalone image document, never markup to inject into the app DOM. */
export function safeAssistantSvg(source: string): { source: string; url: string; title: string } | null {
  if (typeof DOMParser === 'undefined' || /<!DOCTYPE|<!ENTITY/i.test(source)) return null
  const doc = new DOMParser().parseFromString(source.trim(), 'image/svg+xml')
  const root = doc.documentElement
  if (doc.querySelector('parsererror') || root.localName !== 'svg' || ![SVG_NS, null, ''].includes(root.namespaceURI)) return null
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', SVG_NS)
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (!tags.has(node.localName.toLowerCase()) || (node.namespaceURI && node.namespaceURI !== SVG_NS)) { node.remove(); continue }
    if (node.localName === 'style') {
      // Embedded styles may only reference local definitions, never the network.
      if (/@|\\|expression\s*\(|url\(\s*(?!["']?#)/i.test(node.textContent || '')) node.remove()
      continue
    }
    for (const attr of [...node.attributes]) {
      const value = attr.value.trim()
      if (/^on/i.test(attr.localName) || /^(?:src|base)$/i.test(attr.localName)
        || (attr.localName === 'href' && !/^#[\w:.-]+$/.test(value))
        || /javascript:|expression\s*\(|@import|\\/i.test(value)
        || /url\(\s*(?!["']?#[\w:.-]+["']?\s*\))/i.test(value)) node.removeAttributeNode(attr)
    }
  }
  const title = root.querySelector('title')?.textContent || ''
  const safe = new XMLSerializer().serializeToString(root)
  return { source: safe, url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safe)}`, title }
}
