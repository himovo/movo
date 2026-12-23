import MarkdownIt from 'markdown-it';

// Match AssistantMarkdownTree parsing, without interactive links, embeds or HTML.
const parser = new MarkdownIt({ html: false, linkify: false, breaks: true, typographer: false });
parser.renderer.rules.image = () => '';
parser.renderer.rules.link_open = parser.renderer.rules.link_close = () => '';
export function renderMarkdown(text: string): string {
  return parser.render(text.replace(/<br\s*\/?\s*>/gi, '\n'));
}
