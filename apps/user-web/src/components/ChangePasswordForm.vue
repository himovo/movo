<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useMessage } from 'naive-ui'
import { t } from '../composables/i18n'
import { changePassword, type PasswordStatus } from '../api/accountPassword'
import { notifyAuthExpired } from '../api/authExpiry'

const props = defineProps<{ token: string; initial?: boolean; setupStatus?: PasswordStatus; reset?: (password: string) => Promise<void> }>()
const emit = defineEmits<{ changed: []; cancel: [] }>()
const loginName = ref(props.setupStatus?.login || '')
const values = reactive({ current: '', new: '', confirm: '' })
const busy = ref(false)
const error = ref('')
const message = useMessage()
const fields = [
  { id: 'current', label: 'password.current', autocomplete: 'current-password' },
  { id: 'new', label: 'password.new', autocomplete: 'new-password' },
  { id: 'confirm', label: 'password.confirm', autocomplete: 'new-password' },
] as const
async function submit() {
  if (busy.value) return
  error.value = ''
  if (props.setupStatus?.chooseLogin && !/^[a-z0-9][a-z0-9._+@-]{2,63}$/i.test(loginName.value.trim())) {
    error.value = t('password.loginRules')
    return
  }
  if (Array.from(values.new).length < 10 || Array.from(values.new).length > 128) { error.value = t('password.length'); return }
  if (values.new !== values.confirm) { error.value = t('password.mismatch'); return }
  if (values.new === values.current) { error.value = t('password.unchanged'); return }
  busy.value = true
  try {
    if (props.reset) await props.reset(values.new)
    else await changePassword(props.token, props.initial ? null : values.current, values.new, loginName.value.trim() || undefined)
    values.current = values.new = values.confirm = ''
    message.success(t(props.initial ? 'password.created' : 'password.success'))
    emit('changed')
    if (!props.reset) notifyAuthExpired()
  } catch (cause: any) {
    const codes: Record<string, string> = {
      login_invalid: 'password.loginRules', login_taken: 'password.loginTaken', login_fixed: 'password.conflict',
      password_recovery_denied: 'password.recoveryFailed',
      password_setup_reauth: 'password.reauth', password_setup_disabled: 'password.disabled',
      password_setup_unavailable: 'password.unavailable',
      current_password_incorrect: 'password.incorrect', password_change_locked: 'password.locked',
      password_change_unavailable: 'password.unavailable', password_unchanged: 'password.unchanged',
      password_change_conflict: 'password.conflict',
    }
    error.value = t(codes[cause.message] || 'password.failed')
  } finally { busy.value = false }
}
</script>
<template>
  <form class="change-password-form mt-5 space-y-4" @submit.prevent="submit">
    <p class="text-sm text-slate-500">{{ t(reset ? 'password.resetHint' : initial ? 'password.setupHint' : 'password.hint') }}</p>
    <div v-if="setupStatus?.chooseLogin" class="space-y-1">
      <label for="password-login-name" class="block text-sm font-medium">{{ t('password.login') }}</label>
      <input id="password-login-name" v-model="loginName" required maxlength="64" autocomplete="username"
        :disabled="busy" class="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-slate-900" />
      <p class="text-xs text-slate-500">{{ t('password.loginRules') }}</p>
    </div>
    <p v-else-if="setupStatus?.login" class="break-all text-sm">{{ t('password.login') }} <strong>{{ setupStatus.login }}</strong></p>
    <p v-if="!initial && !reset && !setupStatus?.resetConnectorId" class="text-xs text-slate-500">{{ t('password.recovery') }}</p>
    <div v-for="field in (initial || reset) ? fields.slice(1) : fields" :key="field.id" class="space-y-1">
      <label :for="`account-password-${field.id}`" class="block text-sm font-medium text-slate-700">{{ t(field.label) }}</label>
      <input :id="`account-password-${field.id}`" v-model="values[field.id]" type="password" :autocomplete="field.autocomplete" required :minlength="field.id === 'current' ? 1 : 10" maxlength="128" :disabled="busy" class="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-slate-900 outline-none focus:border-blue-500" />
    </div>
    <p class="text-xs text-slate-500">{{ t('password.length') }}</p>
    <p v-if="error" role="alert" class="text-sm text-red-500">{{ error }}</p>
    <div class="flex gap-2">
      <button type="button" class="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm text-slate-700" :disabled="busy" @click="emit('cancel')">{{ t('password.cancel') }}</button>
      <button type="submit" class="min-h-[44px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white disabled:opacity-50" :disabled="busy">{{ t(busy ? 'password.saving' : reset ? 'password.reset' : initial ? 'password.setup' : 'password.save') }}</button>
    </div>
  </form>
</template>
<style scoped>
input { background:#fff; }
:global(html.theme-dark .change-password-form input) { background:#182131; border-color:#334155; color:#e2e8f0; }
</style>
