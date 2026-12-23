<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { loginWithPassword, selectTenantAndLogin, type TenantCandidate, type UserProfile } from '../../api/auth'
import { recoveredLogin } from '../../composables/passwordRecovery'
import { takeEnrolledLogin } from '../../api/accountPassword'
import { capabilities } from '../../platform'
import { t } from '../../composables/i18n'
import SsoConnectorButtons from './SsoConnectorButtons.vue'

const props = defineProps<{
  suggestedUsername?: string
}>()

const emit = defineEmits<{
  (event: 'busy', value: boolean): void
  (event: 'login-success', payload: { token: string; username: string; profile?: UserProfile; sso?: boolean }): void
}>()

const username = ref(takeEnrolledLogin())
const password = ref('')
const errorMessage = ref('')
const isSubmitting = ref(false)
const challengeToken = ref('')
const tenantCandidates = ref<TenantCandidate[]>([])
const selectedMainId = ref('')
const allowPasswordLogin = ref<boolean | null>(capabilities.isDesktop ? null : true)
const ssoBusy = ref(false)
const hasRecovery = ref(false)
watch(() => isSubmitting.value || ssoBusy.value, busy => emit('busy', busy), { flush: 'sync' })
watch(recoveredLogin, value => {
  if (!value) return
  username.value = value
  password.value = challengeToken.value = selectedMainId.value = errorMessage.value = ''
  tenantCandidates.value = []
  recoveredLogin.value = ''
}, { immediate: true })
const pendingSelection = computed(() => Boolean(challengeToken.value) && tenantCandidates.value.length > 0)

watch(
  () => props.suggestedUsername,
  (value) => {
    if (!username.value) username.value = value || ''
  },
  { immediate: true },
)

function resetError() {
  errorMessage.value = ''
}

async function submit() {
  if (!allowPasswordLogin.value || ssoBusy.value || isSubmitting.value) return
  resetError()
  const normalizedUsername = username.value.trim()
  if (!normalizedUsername) {
    errorMessage.value = t('login.username_empty')
    return
  }
  if (!password.value) {
    errorMessage.value = t('login.password_empty')
    return
  }

  isSubmitting.value = true
  try {
    const result = pendingSelection.value
      ? await selectTenantAndLogin(challengeToken.value, selectedMainId.value)
      : await loginWithPassword(normalizedUsername, password.value)

    if (result.requiresTenantSelection) {
      challengeToken.value = result.challengeToken || ''
      tenantCandidates.value = result.tenantCandidates || []
      selectedMainId.value = tenantCandidates.value[0]?.mainId || ''
      errorMessage.value = result.message || t('api.auth.select_org')
      return
    }
    if (!result.ok || !result.token) {
      errorMessage.value = result.message || t('api.auth.login_failed')
      return
    }
    emit('login-success', { token: result.token, username: normalizedUsername, profile: result.profile })
  } catch (error: any) {
    console.error('[auth] password login completion failed', error)
    errorMessage.value = error?.message || t('api.auth.login_failed')
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="submit">
    <template v-if="allowPasswordLogin">
    <div class="space-y-2">
      <label for="movo-login-username" class="text-sm font-medium text-slate-700">{{ t('login.username_label') }}</label>
      <input
        id="movo-login-username"
        v-model="username"
        type="text"
        autocomplete="username"
        class="min-h-[44px] w-full rounded-2xl border border-slate-200 px-4 text-slate-900 outline-none transition-colors focus:border-slate-400 focus-visible:ring-2 focus-visible:ring-slate-200"
        :placeholder="t('login.username_placeholder')"
        :disabled="pendingSelection"
        @input="resetError"
      />
    </div>

    <div class="space-y-2">
      <label for="movo-login-password" class="text-sm font-medium text-slate-700">{{ t('login.password_label') }}</label>
      <input
        id="movo-login-password"
        v-model="password"
        type="password"
        autocomplete="current-password"
        class="min-h-[44px] w-full rounded-2xl border border-slate-200 px-4 text-slate-900 outline-none transition-colors focus:border-slate-400 focus-visible:ring-2 focus-visible:ring-slate-200"
        :placeholder="t('login.password_placeholder')"
        :disabled="pendingSelection"
        @input="resetError"
      />
    </div>

    <div v-if="pendingSelection" class="space-y-2">
      <label for="movo-login-tenant" class="text-sm font-medium text-slate-700">{{ t('login.select_org_label') }}</label>
      <select
        id="movo-login-tenant"
        v-model="selectedMainId"
        class="min-h-[44px] w-full rounded-2xl border border-slate-200 px-4 text-slate-900 outline-none focus:border-slate-400 focus-visible:ring-2 focus-visible:ring-slate-200"
        @change="resetError"
      >
        <option v-for="tenant in tenantCandidates" :key="tenant.mainId" :value="tenant.mainId">
          {{ tenant.orgName || tenant.mainId }}
        </option>
      </select>
    </div>

    <p v-if="errorMessage" role="alert" class="rounded-2xl bg-rose-50 px-3 py-2 text-sm text-rose-600">
      {{ errorMessage }}
    </p>

    <button
      type="submit"
      class="min-h-[44px] w-full rounded-2xl bg-slate-900 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
      :disabled="isSubmitting || ssoBusy || (pendingSelection && !selectedMainId)"
    >
      {{ isSubmitting ? t('phase.verifying') : pendingSelection ? t('login.btn_enter_org') : t('login.password_submit') }}
    </button>
    </template>

    <p v-else-if="allowPasswordLogin === false" class="rounded-2xl bg-slate-50 px-3 py-2.5 text-xs leading-5 text-slate-600">
      {{ t('login.sso.password_disabled') }}
    </p>

    <p v-if="!allowPasswordLogin && errorMessage" role="alert" class="rounded-2xl bg-rose-50 px-3 py-2 text-sm text-rose-600">
      {{ errorMessage }}
    </p>

    <SsoConnectorButtons
      :disabled="isSubmitting"
      @busy="ssoBusy = $event"
      @recovery-available="hasRecovery = $event"
      @password-policy="allowPasswordLogin = $event"
      @sso-error="errorMessage = $event"
      @sso-login-success="emit('login-success', { ...$event, sso: true })"
    />

    <p v-if="allowPasswordLogin && (pendingSelection || !hasRecovery)" class="rounded-2xl bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-500">
      {{ pendingSelection ? t('login.multiple_org_notice') : t('login.password_help') }}
    </p>
  </form>
</template>
