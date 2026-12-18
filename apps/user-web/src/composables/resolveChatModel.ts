import type { ChatModelOption } from '../api/models'

export function resolveChatModel(
  items: Pick<ChatModelOption, 'id' | 'isDefault'>[], manual?: string, history?: string,
): string {
  for (const id of [manual, history]) {
    if (id && items.some(item => item.id === id)) return id
  }
  return items.find(item => item.isDefault)?.id || items[0]?.id || ''
}
