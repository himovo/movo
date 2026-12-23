<script setup lang="ts">
import { ref } from 'vue'
import { beginRecovery } from '../composables/passwordRecovery'
import { t } from '../composables/i18n'

const props = defineProps<{ connector: string; login?: string; name?: string; disabled?: boolean }>()
const emit = defineEmits<{ busy: [value: boolean] }>()
const pending = ref(false)

async function verify() {
  if (pending.value || props.disabled) return
  pending.value = true
  emit('busy', true)
  try {
    await beginRecovery(props.connector, props.login)
  } finally {
    pending.value = false
    emit('busy', false)
  }
}
</script>

<template>
  <button type="button" class="text-sm font-medium text-blue-600 disabled:opacity-50"
    :disabled="pending || disabled" @click="verify">
    {{ pending ? t('phase.verifying') : name ? t('password.verifyWith').replace('{name}', name) : t('password.forgotSso') }}
  </button>
</template>
