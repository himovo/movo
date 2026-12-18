import { onMounted, onUnmounted } from 'vue';
import { fetchKnowledgeUsage, type KnowledgeUsage } from '@/api/knowledge-usage';

export function useKnowledgeUsage(kind: 'wiki' | 'graph', nodes: () => Array<{ id: string; usage?: KnowledgeUsage }>) {
  let timer: number | undefined;
  let active = true;
  let busy = false;
  async function refresh() {
    if (busy || document.hidden || !nodes().length) return;
    busy = true;
    const snapshot = nodes();
    try {
      const counts = await fetchKnowledgeUsage(kind, snapshot.map(node => node.id));
      if (!active || snapshot !== nodes()) return;
      for (const node of snapshot) {
        const latest = counts[node.id];
        const next = { questionCount: Math.max(node.usage?.questionCount || 0, latest?.questionCount || 0),
          viewCount: Math.max(node.usage?.viewCount || 0, latest?.viewCount || 0) };
        if (next.questionCount !== node.usage?.questionCount || next.viewCount !== node.usage?.viewCount) node.usage = next;
      }
    } catch { /* Metrics refresh must not disrupt knowledge browsing. */ }
    finally { busy = false; }
  }
  onMounted(() => { timer = window.setInterval(() => { void refresh(); }, 15000); });
  onUnmounted(() => { active = false; if (timer) window.clearInterval(timer); });
}
