import MarkdownIt from 'markdown-it'
import { installAssistantSvgBlocks } from '../src/components/chat/assistantSvgMarkdown'
import { normalizeAssistantContent } from '../src/utils/assistantMarkdown'
import { safeAssistantSvg } from '../src/utils/assistantSvg'
const check = (value: unknown, reason: string) => { if (!value) throw new Error(reason) }
const parser = new MarkdownIt({ html: false })
installAssistantSvgBlocks(parser)
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(#g)"/></svg>'
check(parser.parse(svg, {})[0].type === 'assistant_svg', 'complete standalone SVG is a visual')
check(parser.parse('Text\n\n'+svg+'\n\nAfter', {}).some(t => t.type === 'assistant_svg'), 'surrounding Markdown survives')
check(!parser.parse('<svg><rect/>', {}).some(t => t.type === 'assistant_svg'), 'streaming partial stays text')
check(parser.parse('```html\n'+svg+'\n```', {})[0].type === 'fence', 'HTML examples stay code')
check(parser.parse('`'+svg+'`', {})[1].children?.[0].type === 'code_inline', 'inline code stays code')
check(normalizeAssistantContent('<svg>\n<rect/>\n<rect/>\n</svg>').match(/<rect\/>/g)?.length === 2, 'SVG geometry is not deduplicated')

export function verifySvgInBrowser() {
  check(safeAssistantSvg(svg)?.source.includes('url(#g)'), 'local gradient references survive')
  check(safeAssistantSvg('<svg><g></svg>') === null, 'malformed XML falls back to code')
  check(safeAssistantSvg('<!DOCTYPE svg><svg/>') === null, 'DOCTYPE is rejected')
  const unsafe = safeAssistantSvg('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject/><use href="https://example.com/x"/><rect fill="url(https://example.com/x)"/></svg>')
  check(unsafe && !/onload|script|foreignObject|https:\/\/example/i.test(unsafe.source), 'active content and external resources are removed')
  check(safeAssistantSvg('<svg xmlns="http://www.w3.org/2000/svg"><text>\u4e2d\u6587 &amp; English</text></svg>')?.source.includes('\u4e2d\u6587'), 'Unicode text survives')
  return true
}
console.log('SVG Markdown parsing and streaming regression checks passed')
