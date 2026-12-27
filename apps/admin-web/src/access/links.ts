import { h } from 'vue'
import { RouterLink } from 'vue-router'
import { accessLink } from './session'
import { useLocale } from '@/composables/i18n'
import text from './text.json'
export function wording(k: keyof (typeof text)['en-US']) {
  return text[useLocale().locale.value][k]
}
export function manageLink(kind: string, id: string) {
  const to = accessLink(kind, id)
  return to
    ? h(RouterLink, { to, class: 'action-link', onClick: (e: Event) => e.stopPropagation() }, () =>
        wording('manage'),
      )
    : null
}
