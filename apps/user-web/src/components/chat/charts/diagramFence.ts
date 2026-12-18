export function diagramFencePending(markup: string, closingLine: string, streaming: boolean): boolean {
  if (!streaming) return false
  const marker = markup[0] || '`'
  return !new RegExp(`^ {0,3}${marker}{${markup.length || 3},}[ \\t]*$`).test(closingLine)
}
