import { h, ref } from 'vue'

import { accessLink } from './session'
import { useLocale } from '@/composables/i18n'
import text from './text.json'
export function wording(k: keyof (typeof text)['en-US']) {
  return text[useLocale().locale.value][k]
}
export const managementTarget = ref<{ kind: string; id: string }>()
export function openManagement(kind: string, id: string) {
  if (accessLink(kind, id)) managementTarget.value = { kind, id }
}
export function manageLink(kind: string, id: string) {
  return accessLink(kind, id)
    ? h(
        'button',
        {
          type: 'button',
          class: 'action-link',
          onClick: (e: Event) => {
            e.stopPropagation()
            openManagement(kind, id)
          },
        },
        wording('manage'),
      )
    : null
}
