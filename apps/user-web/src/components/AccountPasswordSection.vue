<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '../composables/i18n'
import { getPasswordStatus, type PasswordStatus } from '../api/accountPassword'
import PasswordRecoveryButton from './PasswordRecoveryButton.vue'
import ChangePasswordForm from './ChangePasswordForm.vue'

const props = defineProps<{ token: string }>()
defineEmits<{ changed: [] }>()
const status = ref<PasswordStatus>()
const editing = ref(false)
const failed = ref(false)
const retry = ref(0)

watch([() => props.token, retry], async ([token], _, cleanup) => {
  let active = true
  cleanup(() => { active = false })
  editing.value = failed.value = false
  status.value = undefined
  try {
    const result = await getPasswordStatus(token)
    if (active) status.value = result
  } catch {
    if (active) failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <div class="mt-5 border-t border-slate-200 pt-4 text-sm">
    <button v-if="failed" type="button" class="text-blue-600" @click="retry++">{{ t('password.retry') }}</button>
    <template v-else-if="status">
      <p v-if="status.login && !status.chooseLogin && !editing" class="mb-2 break-all text-slate-600">{{ t('password.login') }} <strong>{{ status.login }}</strong></p>
      <template v-if="status.mode === 'setup' || status.mode === 'change'">
        <button v-if="!editing" type="button" class="font-medium text-blue-600" @click="editing = true">
          {{ t(status.mode === 'setup' ? 'password.setup' : 'password.title') }}
        </button>
        <template v-else>
          <h3 class="font-semibold text-slate-900">{{ t(status.mode === 'setup' ? 'password.setup' : 'password.title') }}</h3>
          <ChangePasswordForm :token="token" :setup-status="status" :initial="status.mode === 'setup'" @cancel="editing = false" @changed="$emit('changed')" />
        </template>
        <PasswordRecoveryButton v-if="status.resetConnectorId" class="mt-3 block" :connector="status.resetConnectorId" :login="status.login" />
      </template>
      <p v-else class="text-slate-500">{{ t('password.' + status.mode) }}</p>
    </template>
  </div>
</template>
