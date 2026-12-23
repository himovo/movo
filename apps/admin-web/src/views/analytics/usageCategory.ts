import type { TokenStatsItem, TokenStatsQuery } from '@/api/token-stats';
import { t } from '@/composables/i18n';

const standaloneStages = [
  'knowledge_wiki', 'knowledge_graph', 'knowledge_questions', 'knowledge_embedding',
  'knowledge_rerank', 'memory', 'vision', 'planning', 'compose', 'progressive_research',
  'model_connectivity_test', 'model_vision_probe', 'verification_policy_test',
] as const;

export const usageCategories = ['all', 'conversation', 'other', ...standaloneStages] as const;
export type UsageFilter = typeof usageCategories[number];

export function usageQuery(value: UsageFilter): Pick<TokenStatsQuery, 'category' | 'stage'> {
  if (value === 'all' || value === 'conversation' || value === 'other') return { category: value };
  // Filter only independent calls. A linked vision step belongs to the whole turn.
  return { category: 'other', stage: value };
}

export function stageLabel(row: TokenStatsItem) {
  const key = 'usage.' + row.stage;
  const label = t(key);
  return label === key ? row.stage || t('usage.other') : label;
}

export function usageLabel(row: TokenStatsItem) {
  return row.category === 'conversation' ? t('usage.conversation') : stageLabel(row);
}

export function requestLabel(row: TokenStatsItem) {
  return row.category === 'other' ? row.modelName || '—' : row.requestTitle || t('legacy.llm_call');
}

export function statusLabel(value: string) {
  const key = String(value || '');
  if (key === 'completed') return t('legacy.completed');
  if (key === 'user_cancelled') return t('legacy.cancelled_by_user');
  if (key === 'runtime_error') return t('legacy.runtime_error');
  if (key === 'network_error') return t('legacy.network_error');
  if (key === 'failed') return t('legacy.runtime_error');
  return key || t('legacy.unrecorded');
}

export function actionLabel(name: string) {
  const key = 'tool.' + name;
  return t(key) === key ? t('tool.tool') : t(key);
}
