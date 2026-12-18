<script setup lang="ts">
import { NButton } from 'naive-ui'
import type { CuaApplicationDecision } from '../../../platform'
import { t } from '../../../composables/i18n'

defineProps<{
  allowedApps: CuaApplicationDecision[]
  blockedApps: CuaApplicationDecision[]
  busy: boolean
}>()

const emit = defineEmits<{
  (event: 'revoke', id: string): void
  (event: 'retry', id: string): void
}>()
</script>

<template>
  <div class="rounded-lg border border-slate-200 p-3 space-y-3">
    <div class="font-medium text-slate-800">{{ t('desktopAutomation.appConsentTitle') }}</div>

    <div
      v-if="!allowedApps.length && !blockedApps.length"
      class="text-xs text-slate-400"
    >
      {{ t('desktopAutomation.noAppsYet') }}
    </div>

    <div v-if="allowedApps.length" class="space-y-1.5">
      <div class="text-xs font-medium text-emerald-700">{{ t('desktopAutomation.allowedApps') }}</div>
      <div
        v-for="app in allowedApps"
        :key="app.id"
        class="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1.5"
      >
        <div class="min-w-0">
          <div class="text-xs font-medium text-slate-800 truncate">{{ app.name || app.id }}</div>
          <div v-if="app.bundleId" class="text-[11px] text-slate-400 font-mono truncate">
            {{ app.bundleId }}
          </div>
        </div>
        <n-button size="tiny" :disabled="busy" @click="emit('revoke', app.id)">
          {{ t('desktopAutomation.revokeApp') }}
        </n-button>
      </div>
    </div>

    <div v-if="blockedApps.length" class="space-y-1.5">
      <div class="text-xs font-medium text-amber-700">{{ t('desktopAutomation.blockedApps') }}</div>
      <div
        v-for="app in blockedApps"
        :key="app.id"
        class="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1.5"
      >
        <div class="min-w-0">
          <div class="text-xs font-medium text-slate-800 truncate">{{ app.name || app.id }}</div>
          <div v-if="app.bundleId" class="text-[11px] text-slate-400 font-mono truncate">
            {{ app.bundleId }}
          </div>
        </div>
        <n-button size="tiny" :disabled="busy" @click="emit('retry', app.id)">
          {{ t('desktopAutomation.retryApp') }}
        </n-button>
      </div>
    </div>
  </div>
</template>
