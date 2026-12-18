<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NTag } from 'naive-ui'
import {
  isCuaPermissionTriggerEvent,
  missingMacCuaPermissions,
  readCuaPermissionGranted,
} from '../../../composables/desktop-native/cuaPermissionState'
import { useCuaPermissionSettings } from '../../../composables/desktop-native/useCuaPermissionSettings'
import { t } from '../../../composables/i18n'
import { hasNativeDesktopAutomation } from '../../../platform'
import type { DshExecutionEvent } from '../../../platform/types'

const props = defineProps<{
  events?: DshExecutionEvent[]
  active: boolean
}>()

const cua = useCuaPermissionSettings()
const triggered = ref(false)
const dismissed = ref(false)
let checkedLength = 0

watch(
  () => [props.active, props.events?.length ?? 0] as const,
  ([active, len]) => {
    if (!active || !hasNativeDesktopAutomation() || len === 0) return
    const list = props.events ?? []
    const slice = len > checkedLength ? list.slice(checkedLength) : list
    checkedLength = len
    if (slice.some(isCuaPermissionTriggerEvent)) {
      triggered.value = true
      dismissed.value = false
      void cua.refresh(true)
    }
  },
  { immediate: true },
)

const missing = computed(() => missingMacCuaPermissions(cua.snapshot.value))
const accessibilityGranted = computed(() => readCuaPermissionGranted(cua.snapshot.value, 'accessibility'))
const screenRecordingGranted = computed(() => readCuaPermissionGranted(cua.snapshot.value, 'screenRecording'))
const allReadyAfterTrigger = computed(() => triggered.value && cua.snapshot.value?.platform === 'darwin' && missing.value.length === 0)
const visible = computed(() => {
  if (!triggered.value || dismissed.value) return false
  if (cua.snapshot.value?.platform !== 'darwin') return false
  return missing.value.length > 0 || cua.needsRestartHint.value || cua.polling.value
})
</script>

<template>
  <div v-if="visible" class="mx-auto mb-2 w-full max-w-4xl px-4 md:px-6">
    <div class="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-slate-700 shadow-sm">
      <div class="flex items-start justify-between gap-3">
        <div>
          <div class="font-semibold text-slate-900">
            {{ allReadyAfterTrigger ? t('desktopAutomation.guideAllReady') : t('desktopAutomation.guideTitle') }}
          </div>
          <div v-if="!allReadyAfterTrigger" class="mt-0.5 text-slate-600">
            {{ t('desktopAutomation.guideSubtitle') }}
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <n-tag v-if="cua.polling.value" size="small" :bordered="false" type="info">
            {{ t('desktopAutomation.pollingStatus') }}
          </n-tag>
          <n-button size="tiny" quaternary @click="dismissed = true">
            {{ t('desktopAutomation.guideDismiss') }}
          </n-button>
        </div>
      </div>

      <div v-if="!allReadyAfterTrigger" class="mt-2.5 grid gap-2 sm:grid-cols-2">
        <div class="flex items-center justify-between gap-2 rounded-lg border border-blue-100 bg-white px-3 py-2">
          <div class="min-w-0">
            <div class="font-medium text-slate-800">{{ t('desktopAutomation.accessibility') }}</div>
            <div class="truncate text-[11px] text-slate-500">{{ t('desktopAutomation.accessibilityDesc') }}</div>
          </div>
          <n-tag v-if="accessibilityGranted" size="small" :bordered="false" type="success">
            {{ t('desktopAutomation.statusGranted') }}
          </n-tag>
          <n-button
            v-else
            size="tiny"
            type="primary"
            :disabled="cua.actionBusy.value"
            @click="cua.authorizePermission('accessibility')"
          >
            {{ t('desktopAutomation.enablePermission') }}
          </n-button>
        </div>

        <div class="flex items-center justify-between gap-2 rounded-lg border border-blue-100 bg-white px-3 py-2">
          <div class="min-w-0">
            <div class="font-medium text-slate-800">{{ t('desktopAutomation.screenRecording') }}</div>
            <div class="truncate text-[11px] text-slate-500">{{ t('desktopAutomation.screenRecordingDesc') }}</div>
          </div>
          <n-tag v-if="screenRecordingGranted" size="small" :bordered="false" type="success">
            {{ t('desktopAutomation.statusGranted') }}
          </n-tag>
          <n-button
            v-else
            size="tiny"
            type="primary"
            :disabled="cua.actionBusy.value"
            @click="cua.authorizePermission('screenRecording')"
          >
            {{ t('desktopAutomation.enablePermission') }}
          </n-button>
        </div>
      </div>

      <div
        v-if="cua.needsRestartHint.value"
        class="mt-2.5 flex items-center justify-between gap-3 rounded-lg bg-white/80 px-3 py-2 text-[11px] text-slate-600"
      >
        <span>{{ t('desktopAutomation.restartHint') }}</span>
        <n-button size="tiny" type="primary" secondary :disabled="cua.actionBusy.value" @click="cua.relaunchApp()">
          {{ t('desktopAutomation.restartNow') }}
        </n-button>
      </div>
    </div>
  </div>
</template>
