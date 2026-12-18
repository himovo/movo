import type { KnowledgeUsage } from '@/api/knowledge-usage';

export function graphNodeRadius(linkCount: number, usage?: KnowledgeUsage): number {
  const views = Math.max(0, Number(usage?.viewCount) || 0);
  const questions = Math.max(0, Number(usage?.questionCount) || 0);
  const structure = Math.min(4, Math.sqrt(Math.max(0, linkCount)) * 0.8);
  const heat = Math.min(12, Math.log2(1 + views + questions * 2) * 2);
  return 10 + structure + heat;
}
