<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useMessage } from 'naive-ui'
import { t } from '../composables/i18n'
import { changePassword } from '../api/accountPassword'
import { notifyAuthExpired } from '../api/authExpiry'

const props = defineProps<{ token: string }>()
const emit = defineEmits<{ changed: []; cancel: [] }>()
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
  if (Array.from(values.new).length < 10 || Array.from(values.new).length > 128) { error.value = t('password.length'); return }
  if (values.new !== values.confirm) { error.value = t('password.mismatch'); return }
  if (values.new === values.current) { error.value = t('password.unchanged'); return }
  busy.value = true
  try {
    await changePassword(props.token, values.current, values.new)
    values.current = values.new = values.confirm = ''
    message.success(t('password.success'))
    emit('changed')
    notifyAuthExpired()
  } catch (cause: any) {
    const codes: Record<string, string> = {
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
    <p class="text-sm text-slate-500">{{ t('password.hint') }}</p>
    <p class="text-xs text-slate-500">{{ t('password.recovery') }}</p>
    <div v-for="field in fields" :key="field.id" class="space-y-1">
      <label :for="`account-password-${field.id}`" class="block text-sm font-medium text-slate-700">{{ t(field.label) }}</label>
      <input :id="`account-password-${field.id}`" v-model="values[field.id]" type="password" :autocomplete="field.autocomplete" required :minlength="field.id === 'current' ? 1 : 10" maxlength="128" :disabled="busy" class="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-slate-900 outline-none focus:border-blue-500" />
    </div>
    <p class="text-xs text-slate-500">{{ t('password.length') }}</p>
    <p v-if="error" role="alert" class="text-sm text-red-500">{{ error }}</p>
    <div class="flex gap-2">
      <button type="button" class="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm text-slate-700" :disabled="busy" @click="emit('cancel')">{{ t('password.cancel') }}</button>
      <button type="submit" class="min-h-[44px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white disabled:opacity-50" :disabled="busy">{{ t(busy ? 'password.saving' : 'password.save') }}</button>
    </div>
  </form>
</template>
<style scoped>
input { background:#fff; }
:global(html.theme-dark .change-password-form input) { background:#182131; border-color:#334155; color:#e2e8f0; }
</style>
