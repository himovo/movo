<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { UserProfile } from '../../api/auth'
import {
  fetchSsoAuthorizeUrl,
  fetchSsoProviders,
  loginWithLdapSso,
  type PublicSsoConnector,
} from '../../api/sso'
import { claimAutoLogin, completeDesktopSso, desktopCatalog } from '../../composables/desktop/desktopSso'
import { capabilities } from '../../platform'
import { t } from '../../composables/i18n'
import PasswordRecoveryButton from '../PasswordRecoveryButton.vue'
import { getStoredSsoTenantHint } from '../../composables/useSsoLanding'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{
  (event: 'busy', value: boolean): void
  (event: 'recovery-available', available: boolean): void
  (event: 'password-policy', allowPassword: boolean): void
  (event: 'sso-error', message: string): void
  (event: 'sso-login-success', payload: { token: string; username: string; profile?: UserProfile }): void
}>()

const connectors = ref<PublicSsoConnector[]>([])
const redirectingId = ref('')
const activeLdapConnector = ref<PublicSsoConnector | null>(null)
const ldapUsername = ref('')
const ldapPassword = ref('')
const ldapSubmitting = ref(false)

const visibleConnectors = computed(() =>
  connectors.value.filter((item) => item.showOnLoginPage),
)

const recoveryChannels = computed(() => visibleConnectors.value.filter(item =>
  ['feishu', 'wecom', 'dingtalk'].includes(item.provider)))
const recovering = ref(false)
const unavailable = ref(false)
const loading = ref(capabilities.isDesktop)
const passwordAllowed = ref(true)
const automatic = ref<PublicSsoConnector>()
let disposed = false
onUnmounted(() => { disposed = true })
watch(() => Boolean(redirectingId.value || ldapSubmitting.value || recovering.value), value => emit('busy', value), { flush: 'sync' })

async function discover() {
  loading.value = capabilities.isDesktop
  unavailable.value = false
  const forceLocal = new URLSearchParams(window.location.search).get('local') === '1'
  const payload = capabilities.isDesktop
    ? await desktopCatalog().catch(() => null)
    : await fetchSsoProviders(getStoredSsoTenantHint(), '')
  if (disposed) return
  loading.value = false
  if (!payload || (capabilities.isDesktop && payload.unavailable)) {
    unavailable.value = true
    return
  }
  connectors.value = payload.connectors
  emit('recovery-available', recoveryChannels.value.length > 0)
  passwordAllowed.value = forceLocal || payload.allowPasswordLogin
  emit('password-policy', passwordAllowed.value)
  if (capabilities.isDesktop && !forceLocal && payload.autoRedirectSso) {
    automatic.value = connectors.value.find(item =>
      item.id === payload.defaultSsoConnectorId && item.loginMode !== 'credentials' && item.provider !== 'ldap')
    if (automatic.value && claimAutoLogin()) await startSso(automatic.value)
  }
}
onMounted(discover)

async function startSso(item: PublicSsoConnector) {
  if (item.loginMode === 'credentials' || item.provider === 'ldap') {
    activeLdapConnector.value = activeLdapConnector.value?.id === item.id ? null : item
    emit('sso-error', '')
    return
  }
  emit('sso-error', '')
  redirectingId.value = item.id
  try {
    const res = await fetchSsoAuthorizeUrl(item.id)
    if (disposed) return
    if (!res.ok || !res.authorizeUrl) {
      emit('sso-error', res.message || t('login.sso.failed'))
      return
    }
    if (!capabilities.isDesktop) {
      window.location.href = res.authorizeUrl
      return
    }
    const result = await completeDesktopSso(res.authorizeUrl, res.state || '')
    if (!result || disposed) return
    if (!result.ok || !result.token) {
      emit('sso-error', result.message || t('login.sso.failed'))
      return
    }
    const username = String(result.profile?.username || result.profile?.name || 'sso_user')
    emit('sso-login-success', { token: result.token, username, profile: result.profile })
  } catch {
    emit('sso-error', t('login.sso.failed'))
  } finally {
    redirectingId.value = ''
  }
}

async function submitLdap() {
  const conn = activeLdapConnector.value
  if (!conn || !ldapUsername.value.trim() || !ldapPassword.value) return
  ldapSubmitting.value = true
  emit('sso-error', '')
  try {
    const res = await loginWithLdapSso({
      connectorId: conn.id,
      username: ldapUsername.value.trim(),
      password: ldapPassword.value,
      mainId: conn.mainId,
    })
    if (!res.ok || !res.token) {
      emit('sso-error', res.message || t('login.sso.failed'))
      return
    }
    const displayName = String(res.profile?.username || res.profile?.name || ldapUsername.value.trim())
    emit('sso-login-success', { token: res.token, username: displayName, profile: res.profile })
  } finally {
    ldapSubmitting.value = false
  }
}
</script>

<template>
  <details v-if="passwordAllowed && recoveryChannels.length" class="text-sm">
    <summary class="cursor-pointer text-blue-600">{{ t('password.forgot') }}</summary>
    <div class="mt-2 flex flex-col items-start gap-3 rounded-xl bg-slate-50 p-3">
      <p class="text-slate-600">{{ t('password.recoveryHelp') }}</p>
      <PasswordRecoveryButton v-for="item in recoveryChannels" :key="item.id" :name="item.name"
        :connector="item.id" :disabled="disabled || recovering || Boolean(redirectingId) || ldapSubmitting"
        @busy="recovering = $event" />
    </div>
  </details>
  <p v-if="loading" role="status" class="text-center text-sm text-slate-500">{{ t('login.sso.loading') }}</p>
  <p v-else-if="!passwordAllowed && !visibleConnectors.length && !automatic" role="alert" class="text-sm text-amber-800">
    {{ t('login.sso.none') }}
  </p>
  <button v-if="unavailable" type="button" class="w-full rounded-xl bg-amber-50 p-3 text-sm text-amber-900" @click="discover">
    {{ t('login.sso.retry_policy') }}
  </button>
  <button v-if="automatic && !automatic.showOnLoginPage" type="button" class="w-full text-sm text-blue-600"
    :disabled="disabled || recovering || Boolean(redirectingId) || ldapSubmitting" @click="startSso(automatic)">
    {{ t('login.sso.retry_auto') }}
  </button>
  <div v-if="visibleConnectors.length" class="space-y-3 pt-2">
    <div v-if="passwordAllowed" class="relative flex items-center py-1">
      <div class="flex-grow border-t border-slate-200" />
      <span class="mx-3 shrink-0 text-xs text-slate-400">{{ t('login.sso.divider') }}</span>
      <div class="flex-grow border-t border-slate-200" />
    </div>

    <div v-for="item in visibleConnectors" :key="item.id" class="space-y-2">
      <button
        type="button"
        class="flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="disabled || recovering || Boolean(redirectingId) || ldapSubmitting"
        @click="startSso(item)"
      >
        <svg v-if="item.provider === 'feishu'" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <path d="M12.9238 12.8029C12.9427 12.784 12.9616 12.7682 12.9806 12.7493C13.0184 12.7146 13.0563 12.6767 13.091 12.6389L13.1667 12.5631L13.397 12.336L14.7315 11.0173L15.0659 10.686C15.129 10.6229 15.1952 10.563 15.2615 10.5031C15.3845 10.3926 15.5076 10.2854 15.6369 10.1813C15.7536 10.0866 15.8767 9.99514 15.9997 9.9068C16.1732 9.78376 16.3499 9.67019 16.5329 9.55977C16.7127 9.45251 16.8957 9.35471 17.085 9.26322C17.2616 9.17804 17.4415 9.09917 17.6276 9.02661C17.7317 8.9856 17.8326 8.94774 17.9399 8.91304C17.9935 8.89411 18.044 8.87834 18.0977 8.86256C17.6276 7.00439 16.7632 5.3008 15.5991 3.84959C15.3719 3.56566 15.0249 3.40161 14.6589 3.40161H5.0084C4.83489 3.40161 4.76233 3.6256 4.90114 3.72656C8.18528 6.13997 10.9236 9.24114 12.9017 12.825C12.908 12.8187 12.9175 12.8124 12.9238 12.8029Z" fill="#00D6B9" />
          <path d="M9.09696 21.2986C14.0815 21.2986 18.4225 18.5476 20.6877 14.4843C20.7666 14.3423 20.8454 14.1972 20.918 14.052C6.45324 13.1592 3.80321 11.1717 1.54438 8.76145C1.43081 8.64157 1.23206 8.72044 1.23206 8.88449L1.23836 18.0933C1.23836 18.494 1.43712 18.8726 1.77153 19.0934C3.86631 20.4878 6.38699 21.2986 9.09696 21.2986Z" fill="#3370FF" />
          <path d="M23.7322 9.29488C22.7226 8.79642 21.5838 8.5188 20.3818 8.5188C17.8 8.52 15.2 10.1 12.7409 12.9765C11.9143 13.7368 10.9931 14.3899 9.99304 14.923C14.6 17.1 18.7 17.3 20.9118 14.0586L22.2084 11.4748C22.5807 10.6578 23.1012 9.91953 23.7322 9.29488Z" fill="#133C9A" />
        </svg>
        <svg v-else-if="item.provider === 'dingtalk'" class="h-4 w-4 shrink-0" viewBox="0 0 1024 1024" fill="none" aria-hidden="true">
          <path d="M703.04 479.36c-0.896 3.776-3.136 9.248-6.304 15.872h0.064l-0.384 0.64c-18.464 38.304-66.72 113.472-66.72 113.472l-0.256-0.448-14.08 23.776h67.936L553.536 800l29.44-113.824h-53.44l18.56-75.264c-15.04 3.52-32.8 8.32-53.824 14.912 0 0-28.48 16.16-81.984-31.104 0 0-36.128-30.816-15.168-38.528 8.896-3.296 43.2-7.456 70.208-10.976 36.48-4.8 58.944-7.328 58.944-7.328s-112.512 1.632-139.2-2.432c-26.688-4.064-60.544-47.264-67.744-85.216 0 0-11.168-20.8 24-10.976 35.104 9.888 180.576 38.4 180.576 38.4s-189.184-56.192-201.76-69.92c-12.576-13.728-37.056-74.88-33.856-112.48 0 0 1.376-9.344 11.296-6.848 0 0 139.84 61.952 235.456 95.872 95.616 33.92 178.752 51.2 168 95.104zM512 64C264.576 64 64 264.576 64 512c0 247.456 200.576 448 448 448s448-200.544 448-448c0-247.424-200.576-448-448-448" fill="#0089FF" />
        </svg>
        <svg v-else-if="item.provider === 'wecom'" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 1C18.0751 1 23 5.92487 23 12C23 18.0751 18.0751 23 12 23C5.92487 23 1 18.0751 1 12C1 5.92487 5.92487 1 12 1ZM15.5195 16.4902C15.4298 16.4904 15.3402 16.5301 15.2803 16.5898C15.1403 16.7198 15.1198 16.9301 15.2998 17.1201L15.3701 17.1904C15.8099 17.6303 16.1097 18.18 16.2197 18.7598C16.2197 18.7798 16.2598 18.9902 16.2598 18.9902C16.3098 19.1802 16.4098 19.3603 16.5498 19.4902C16.7598 19.7002 17.0601 19.8301 17.3701 19.8301C17.6701 19.83 17.96 19.7099 18.1699 19.5C18.6099 19.06 18.6099 18.3396 18.1699 17.8896C18.02 17.7398 17.8296 17.6298 17.6396 17.5898C17.5868 17.5782 17.4944 17.5604 17.4902 17.5596C16.8803 17.4496 16.3201 17.1501 15.8701 16.7002C15.8401 16.6702 15.7995 16.6298 15.7695 16.5898C15.7104 16.5157 15.6094 16.4902 15.5195 16.4902ZM11 4.75C8.88258 4.75 6.73582 5.52082 5.25 7.05957C4.11121 8.24581 3.5 9.71906 3.5 11.2402C3.50004 12.3001 3.8 13.3599 4.37988 14.2998C4.8495 14.9955 5.37274 15.6714 6.04004 16.1904L5.65625 17.8145C5.53941 18.3109 6.05656 18.7177 6.51172 18.4873L8.63965 17.4102C9.17067 17.5761 9.71962 17.6436 10.2695 17.71C10.8538 17.7587 11.3928 17.7475 11.9697 17.6797L12.3496 17.6299C12.5384 17.6008 12.7275 17.562 12.9141 17.5176C12.8254 17.4508 12.7397 17.3793 12.6602 17.2998C12.2731 16.9127 12.0519 16.4208 11.9941 15.9131L11.7402 15.9502C11.1199 16.0167 10.5079 15.9802 9.88965 15.9102C9.46089 15.853 9.05184 15.7251 8.63965 15.5996L7.62012 16.0996L7.84961 15.4297L7.11035 14.8301C6.59688 14.4289 6.19275 13.8965 5.83008 13.3604C5.43008 12.7104 5.21973 11.98 5.21973 11.25C5.21973 10.1705 5.67577 9.13096 6.48047 8.28027C7.63804 7.08239 9.33372 6.5 10.9805 6.5C12.5194 6.5001 14.0878 7.01253 15.2197 8.08008C15.5847 8.44506 15.9267 8.83053 16.1699 9.29004C16.3469 9.64404 16.5077 10.0116 16.5938 10.3965C16.8352 10.3141 17.0895 10.2696 17.3496 10.2695C17.7209 10.2695 18.0813 10.357 18.4053 10.5205C18.3303 9.80374 18.0748 9.11923 17.7402 8.48047C17.4113 7.85912 16.9642 7.32456 16.4697 6.83008C15.0022 5.44891 12.9989 4.75 11 4.75ZM20.3701 14.5195C20.0703 14.5195 19.7803 14.6398 19.5703 14.8496C19.4203 14.9996 19.3095 15.1899 19.2695 15.3799C19.2612 15.4296 19.2402 15.5303 19.2402 15.5303C19.1202 16.1502 18.8298 16.7102 18.3799 17.1602C18.34 17.1901 18.3095 17.2298 18.2695 17.2598C18.1297 17.3897 18.1298 17.61 18.2695 17.75C18.3395 17.81 18.4403 17.8496 18.5303 17.8496H18.54C18.61 17.8496 18.6898 17.8297 18.7998 17.7197L18.8701 17.6504C19.3101 17.2104 19.8604 16.9098 20.4404 16.7998C20.4627 16.7993 20.667 16.7603 20.6699 16.7598C20.8699 16.6998 21.0399 16.6 21.1699 16.46C21.6099 16.02 21.6099 15.2896 21.1699 14.8496C20.96 14.6398 20.67 14.5196 20.3701 14.5195ZM16.1602 13.4502C16.0802 13.4502 15.9996 13.4798 15.8896 13.5898L15.8203 13.6602C15.3803 14.1001 14.83 14.3998 14.25 14.5098C14.23 14.5098 14.0195 14.5498 14.0195 14.5498C13.8197 14.6098 13.6494 14.7097 13.5195 14.8496C13.0797 15.2895 13.0798 16.0199 13.5195 16.46C13.7295 16.6699 14.0299 16.7998 14.3398 16.7998C14.6398 16.7998 14.9297 16.6797 15.1396 16.4697C15.2895 16.3099 15.3896 16.1303 15.4297 15.9404C15.4588 15.8919 15.4599 15.7863 15.46 15.7803C15.57 15.1703 15.8703 14.6004 16.3203 14.1504C16.3503 14.1204 16.3799 14.0896 16.4199 14.0596C16.5661 13.9449 16.5498 13.7003 16.4199 13.5703C16.35 13.4904 16.2601 13.4502 16.1602 13.4502ZM17.3398 11.4805C17.04 11.4805 16.75 11.5998 16.54 11.8096C16.1 12.2496 16.1001 12.9699 16.54 13.4199C16.69 13.5699 16.8803 13.6797 17.0703 13.7197C17.1237 13.7261 17.2143 13.7487 17.2197 13.75C17.8297 13.87 18.3898 14.1604 18.8398 14.6104C18.8698 14.6403 18.9105 14.6798 18.9404 14.7197C19.0199 14.8004 19.1005 14.8203 19.1904 14.8203C19.2902 14.8202 19.35 14.7798 19.4199 14.71C19.5398 14.5801 19.56 14.3903 19.4004 14.1904L19.3203 14.1104C18.8803 13.6704 18.5797 13.12 18.4697 12.54C18.4697 12.52 18.4297 12.3096 18.4297 12.3096C18.3796 12.1197 18.2795 11.9395 18.1396 11.8096C17.9297 11.5998 17.6397 11.4805 17.3398 11.4805Z" fill="#0082EF" />
        </svg>
        <svg v-else-if="item.provider === 'oidc'" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M14.54 0.889L10.91 2.662V20.832C6.76 20.312 3.64 18.052 3.64 15.332C3.64 12.752 6.44 10.582 10.27 9.922V7.612C4.42 8.322 0 11.502 0 15.332C0 19.292 4.74 22.572 10.91 23.112L14.54 21.402V0.889Z" fill="#F78C40" />
          <path d="M15.18 7.612V9.922C16.61 10.172 17.89 10.622 18.94 11.232L16.97 12.342L24 13.872L23.5 8.662L21.63 9.722C19.89 8.662 17.67 7.912 15.18 7.612Z" fill="#64748B" />
        </svg>
        <svg v-else-if="item.provider === 'saml'" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 2.2L4.2 5.4V11.3C4.2 16.3 7.5 20.8 12 22C16.5 20.8 19.8 16.3 19.8 11.3V5.4L12 2.2Z" fill="#4F46E5" />
          <path d="M9.4 9.6L7.2 12L9.4 14.4M14.6 9.6L16.8 12L14.6 14.4M12.8 8.8L11.2 15.2" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <svg v-else-if="item.provider === 'ldap'" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="8.5" y="2.6" width="7" height="4.8" rx="1.3" fill="#0F766E" />
          <rect x="2.2" y="16.4" width="5.2" height="4.8" rx="1.2" fill="#14B8A6" />
          <rect x="9.4" y="16.4" width="5.2" height="4.8" rx="1.2" fill="#0D9488" />
          <rect x="16.6" y="16.4" width="5.2" height="4.8" rx="1.2" fill="#14B8A6" />
          <path d="M12 7.4V16.4M4.8 16.4V12H19.2V16.4" stroke="#0F766E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <svg v-else-if="item.provider === 'cas'" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2.4" y="5.2" width="19.2" height="13.6" rx="2.6" fill="#7C3AED" />
          <circle cx="9.2" cy="12" r="2.7" stroke="#FFFFFF" stroke-width="1.8" />
          <path d="M11.9 12H17.6M15.4 12V14.3M17.3 12V13.7" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" />
        </svg>
        <span>
          {{
            redirectingId === item.id
              ? t('login.sso.redirecting')
              : t('login.sso.continue_with').replace('{name}', item.name)
          }}
        </span>
      </button>

      <div
        v-if="activeLdapConnector?.id === item.id"
        class="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5"
      >
        <input
          v-model="ldapUsername"
          type="text"
          autocomplete="username"
          class="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none focus:border-slate-400"
          :placeholder="t('login.sso.ldap_username')"
          @keydown.enter.prevent="submitLdap"
        />
        <input
          v-model="ldapPassword"
          type="password"
          autocomplete="current-password"
          class="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none focus:border-slate-400"
          :placeholder="t('login.sso.ldap_password')"
          @keydown.enter.prevent="submitLdap"
        />
        <button
          type="button"
          class="min-h-[40px] w-full rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
          :disabled="disabled || ldapSubmitting || !ldapUsername.trim() || !ldapPassword"
          @click="submitLdap"
        >
          {{ ldapSubmitting ? t('phase.verifying') : t('login.sso.ldap_submit') }}
        </button>
      </div>
    </div>
  </div>
</template>
