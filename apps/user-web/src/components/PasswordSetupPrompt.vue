<script setup lang="ts">
import { ref } from 'vue'
import { NButton, NModal } from 'naive-ui'
import { t } from '../composables/i18n'
import type { PasswordStatus } from '../api/accountPassword'
import ChangePasswordForm from './ChangePasswordForm.vue'

defineProps<{ login: PasswordStatus; token: string }>()
const emit = defineEmits<{ dismiss: [] }>()
const editing = ref(false)
</script>

<template>
  <aside v-if="!editing" role="status" class="fixed right-4 top-12 z-50 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-lg">
    <h3 class="text-base font-semibold">{{ t('password.prompt') }}</h3>
    <p class="mt-2 text-sm leading-5 text-slate-600">{{ t('password.promptHint') }}</p>
    <div class="mt-4 flex justify-end gap-3">
      <n-button quaternary @click="emit('dismiss')">{{ t('password.later') }}</n-button>
      <n-button type="primary" @click="editing = true">{{ t('password.setup') }}</n-button>
    </div>
  </aside>
  <n-modal v-else :show="true" preset="card" :title="t('password.setup')" :closable="false"
    :mask-closable="false" :close-on-esc="false" style="width: min(420px, calc(100vw - 32px))">
    <ChangePasswordForm :token="token" :setup-status="login" initial @cancel="emit('dismiss')" @changed="emit('dismiss')" />
  </n-modal>
</template>
