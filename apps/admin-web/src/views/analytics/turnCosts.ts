import { t } from '@/composables/i18n';

function formatCost(value: number) {
  const num = Number(value || 0);
  if (num === 0) return '0.00';
  if (num < 0.0001) return num.toFixed(8);
  if (num < 0.01) return num.toFixed(4);
  return num.toFixed(2);
}

export function formatCurrencyCosts(costs: Record<'CNY' | 'USD', number>, pricedCalls: Record<'CNY' | 'USD', number>) {
  const parts = (['CNY', 'USD'] as const)
    .filter((currency) => Number(costs?.[currency] || 0) > 0 || Number(pricedCalls?.[currency] || 0) > 0)
    .map((currency) => `${currency === 'CNY' ? '¥' : '$'}${formatCost(costs[currency])}`);
  return parts.length ? parts.join(' + ') : t('tokenStats.unpricedTotal');
}
