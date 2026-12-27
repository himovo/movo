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
      h('path', { d: 'M12 3l7 3v5c0 4.6-2.9 8.4-7 10-4.1-1.6-7-5.4-7-10V6l7-3z' }),
      h('circle', { cx: '12', cy: '10.5', r: '1.5' }),
      h('path', { d: 'M12 12v3' }),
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
