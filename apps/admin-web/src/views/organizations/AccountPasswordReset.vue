<template>
  <n-collapse>
    <n-collapse-item :title="t('accountReset.title')" name="password">
      <n-space vertical>
        <span class="section-muted">{{ t('accountReset.hint') }}</span>
        <n-input v-model:value="password" type="password" show-password-on="click"
          :input-props="{ autocomplete: 'new-password' }" :placeholder="t('accountReset.new')" />
        <n-input v-model:value="repeat" type="password" :input-props="{ autocomplete: 'new-password' }"
          :placeholder="t('accountReset.repeat')" />
        <n-popconfirm @positive-click="reset">
          <template #trigger>
            <n-button secondary type="primary" :loading="busy" :disabled="!password || !repeat">
              {{ t('accountReset.title') }}
            </n-button>
          </template>
          {{ t('accountReset.confirm', { name: username }) }}
        </n-popconfirm>
      </n-space>
    </n-collapse-item>
  </n-collapse>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { NCollapse, NCollapseItem, NPopconfirm, useMessage } from 'naive-ui'
import { apiClient } from '@/api/client'
import { t } from '@/composables/i18n'

const props = defineProps<{ id: string; username: string }>()
const message = useMessage()
const password = ref('')
const repeat = ref('')
const busy = ref(false)

async function reset() {
  if (busy.value) return
  const value = password.value
  if (!value.trim() || Array.from(value).length < 10 || Array.from(value).length > 128)
    return message.warning(t('accountReset.new'))
  if (value !== repeat.value) return message.warning(t('accountReset.mismatch'))
  busy.value = true
  try {
    await apiClient.put('/api/organizations/accounts/' + props.id + '/password', { newPassword: value })
    password.value = repeat.value = ''
    message.success(t('accountReset.done'))
  } catch {
    message.error(t('accountReset.failed'))
  } finally {
    busy.value = false
  }
}
</script>
