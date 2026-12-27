import { h, ref } from 'vue'
import { NButton, NTooltip } from 'naive-ui'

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

function manageAccessIcon() {
  return h(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: '0 0 24 24',
      'aria-hidden': 'true',
      style: {
        width: '16px',
        height: '16px',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: '1.85',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        display: 'block',
      },
    },
    [
      h('circle', { cx: '9', cy: '7', r: '3.5' }),
      h('path', { d: 'M2 21v-2a4 4 0 0 1 4-4h4' }),
      h('circle', { cx: '17.5', cy: '16.5', r: '2.2' }),
      h('path', {
        d: 'M17.5 12.8v1.1M17.5 19.1v1.1M13.8 16.5h1.1M20.1 16.5h1.1M14.9 13.9l.8.8M19.3 18.3l.8.8M20.1 13.9l-.8.8M15.7 18.3l-.8.8',
      }),
    ],
  )
}

export function manageLink(kind: string, id: string) {
  if (!accessLink(kind, id)) return null
  const label = wording('manage')
  return h(
    NTooltip,
    { trigger: 'hover', placement: 'top' },
    {
      trigger: () =>
        h(
          NButton,
          {
            size: 'small',
            quaternary: true,
            circle: true,
            class: 'manage-access-icon-btn',
            style: { color: '#475569' },
            'aria-label': label,
            onClick: (e: Event) => {
              e.stopPropagation()
              openManagement(kind, id)
            },
          },
          { icon: manageAccessIcon },
        ),
      default: () => label,
    },
  )
}
