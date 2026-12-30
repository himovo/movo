<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../composables/i18n'
import type { QuotaNotice } from '../../composables/useQuotaNotice'

const props = defineProps<{ kind: Exclude<QuotaNotice, null>; interrupted?: boolean; running?: boolean }>()
const title = computed(() => t(`chat.quota.${props.kind}_title`))
const detail = computed(() => {
  const group = props.kind === 'personal' ? 'personal' : 'enterprise'
  if (props.running && props.kind !== 'enterprise' && props.kind !== 'personal') return t('chat.quota.enterprise_action')
  return t(`chat.quota.${group}_${props.interrupted ? 'interrupted' : props.running ? 'running' : 'action'}`)
})
</script>

<template>
  <div class="quota-notice" role="alert">
    <span class="quota-notice__icon" aria-hidden="true">!</span>
    <div>
      <strong>{{ title }}</strong>
      <p>{{ detail }}</p>
    </div>
  </div>
</template>

<style scoped>
.quota-notice { display:flex; align-items:flex-start; gap:12px; margin:0 auto 10px; width:min(100%, 880px); padding:13px 16px; border:1px solid #f3d18b; border-radius:14px; background:#fffbeb; color:#78350f; box-shadow:0 3px 14px #78350f0b; }
.quota-notice__icon { display:grid; place-items:center; flex:none; width:20px; height:20px; border-radius:50%; background:#f59e0b; color:white; font-size:13px; font-weight:700; }
strong { display:block; font-size:13px; line-height:20px; }
p { margin:2px 0 0; color:#92400e; font-size:12px; line-height:18px; }
</style>
