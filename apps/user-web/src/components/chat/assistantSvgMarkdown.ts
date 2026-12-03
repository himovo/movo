import type MarkdownIt from 'markdown-it'

/** Only complete standalone SVG blocks are visuals. Other HTML stays escaped. */
export function installAssistantSvgBlocks(parser: MarkdownIt): void {
  parser.block.ruler.before('html_block', 'assistant_svg', (state, start, end, silent) => {
    const begin = state.bMarks[start] + state.tShift[start]
    if (state.sCount[start] - state.blkIndent >= 4 || !/^<svg\b/i.test(state.src.slice(begin))) return false
    const close = /<\/svg\s*>/ig
    close.lastIndex = begin
    const match = close.exec(state.src)
    if (!match) return false
    const finish = match.index + match[0].length
    let line = start
    while (line < end && state.eMarks[line] < finish) line++
    if (line >= end || state.src.slice(finish, state.eMarks[line]).trim()) return false
    if (!silent) {
      const token = state.push('assistant_svg', '', 0)
      token.content = state.src.slice(begin, finish)
      token.map = [start, line + 1]
      state.line = line + 1
    }
    return true
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })
}
