import { t } from '@/composables/i18n';

export function generationTaskError(error: string): string {
  return /\b402\b/.test(error) ? t('wiki.errors.modelPaymentRequired') : error;
}
