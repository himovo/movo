import type { KnowledgeDirectoryNode, KnowledgeDirectoryCreatePayload } from '../../api/knowledge-directories';

type Directory = Pick<KnowledgeDirectoryNode, 'id' | 'name' | 'parentId'>;

export function createUploadDestinationResolver(
  destination: string,
  fetchTree: () => Promise<KnowledgeDirectoryNode[]>,
  create: (payload: KnowledgeDirectoryCreatePayload) => Promise<Directory>,
  invalidPath: string,
) {
  const ids = new Map<string, string>();
  const key = (parent: string, name: string) => JSON.stringify([parent, name]);
  let initialized = false;

  async function refresh() {
    const nodes = [...await fetchTree()];
    ids.clear();
    for (const node of nodes) {
      ids.set(key(node.parentId || '', node.name), node.id);
      nodes.push(...node.children);
    }
    initialized = true;
  }

  // The upload queue processes files sequentially within a batch.
  return async (relativePath: string) => {
    const folders = relativePath.split('/').slice(0, -1);
    let parent = destination === 'root' ? '' : destination;
    if (!folders.length) return parent;
    if (folders.some(name => !name || name !== name.trim() || name === '.' || name === '..' || [...name].length > 120)) {
      throw new Error(invalidPath);
    }
    if (!initialized) await refresh();
    for (const name of folders) {
      const entry = key(parent, name);
      let id = ids.get(entry);
      if (!id) {
        try {
          const created = await create({ parentId: parent || null, name });
          id = created.id;
          ids.set(entry, id);
        } catch (error) {
          if ((error as { response?: { status?: number } })?.response?.status !== 409) throw error;
          await refresh();
          id = ids.get(entry);
          if (!id) throw error;
        }
      }
      parent = id;
    }
    return parent;
  };
}
