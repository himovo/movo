import { createApp, h, ref } from 'vue'
import { NMessageProvider } from 'naive-ui'
import ProfileModal from '../../src/components/ProfileModal.vue'
import { setLocale } from '../../src/composables/i18n'
import type { UserProfile } from '../../src/api/auth'
import '../../src/style.css'

const open = ref(true)
const app = createApp({ render: () => h(NMessageProvider, {}, () => h(ProfileModal, {
  open: open.value, token: 'synthetic-test-token',
  profile: { name: 'Account test', phone: '13900001111', username: 'account-test' } as UserProfile,
  onClose: () => { open.value = false },
})) })
app.mount('#account-fixture')
Object.assign(window, { accountHarness: {
  setLocale,
  reopen: () => { open.value = true },
  setTheme: (dark: boolean) => document.documentElement.classList.toggle('theme-dark', dark),
} })
