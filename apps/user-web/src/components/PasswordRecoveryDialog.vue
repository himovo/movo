<script setup lang="ts">
import { watch } from 'vue'
import { NButton, NModal } from 'naive-ui'
import { t } from '../composables/i18n'
import { recovery, recoveryError, resetPassword } from '../composables/passwordRecovery'
import ChangePasswordForm from './ChangePasswordForm.vue'
const props = defineProps<{ profileOpen: boolean }>()
const emit = defineEmits<{ closeProfile: [] }>()
watch(recovery, proof => {
  if (proof && props.profileOpen) emit('closeProfile')
})
</script>

<template>
  <n-modal v-if="recovery || recoveryError" :show="true" preset="card" :title="t('password.reset')"
    :closable="false" :mask-closable="false" :close-on-esc="false" style="width: min(420px, calc(100vw - 32px))">
    <template v-if="recovery">
      <p class="break-all text-sm">{{ t('password.login') }} <strong>{{ recovery.login }}</strong></p>
      <ChangePasswordForm token="" :reset="resetPassword" @cancel="recovery = undefined" />
    </template>
    <template v-else>
      <p role="alert" class="mb-4 text-sm">{{ t('password.recoveryFailed') }}</p>
      <n-button @click="recoveryError = false">{{ t('ui.close') }}</n-button>
    </template>
  </n-modal>
</template>
