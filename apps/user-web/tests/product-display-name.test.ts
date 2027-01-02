import { computed, ref } from 'vue'
import { registerProductMessages, setLocale, t } from '../src/composables/i18n'
import { labels } from '../src/locales/memory'
import { brandLabel, registerDisplayName } from '../src/product/displayName'

function check(ok: boolean) {
  if (!ok) throw new Error('Unexpected product label')
}

const name = ref('Acme')
const description = computed(() => brandLabel(labels.en.description))
check(description.value.includes('MOVO'))
registerDisplayName(() => name.value)
check(description.value.includes('Acme'))
for (const locale of ['zh', 'en'] as const) {
  setLocale(locale)
  const text = brandLabel(labels[locale].description)
  check(text.includes('Acme') && !text.includes('MOVO'))
  check(!/MOVO|Acme|founder|founded|\u521b\u59cb\u4eba/i.test(labels[locale].content))
  for (const key of ['password.prompt', 'chat.disclaimer', 'login.title']) {
    check(t(key).includes('Acme'))
  }
}
registerProductMessages({ sample: { zh: 'MOVO {user}', en: 'MOVO {user}' } })
name.value = 'North $& {user}'
check(t('sample', { user: 'MOVO' }) === 'North $& {user} MOVO')
check(t('MOVO report') === 'MOVO report')
check(description.value.includes('North $& {user}'))
name.value = ''
check(description.value.includes('MOVO'))
registerDisplayName()
