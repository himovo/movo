<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { NAlert, NButton, NCard, NSpace, NTag } from 'naive-ui'
import { readCuaPermissionGranted } from '../../../composables/desktop-native/cuaPermissionState'
import { useCuaPermissionSettings } from '../../../composables/desktop-native/useCuaPermissionSettings'
import { t } from '../../../composables/i18n'
import CuaAppConsentCard from './CuaAppConsentCard.vue'

const cua = useCuaPermissionSettings()

onMounted(() => {
  void cua.refresh()
})

const accessibilityGranted = computed(() => readCuaPermissionGranted(cua.snapshot.value, 'accessibility'))
const screenRecordingGranted = computed(() => readCuaPermissionGranted(cua.snapshot.value, 'screenRecording'))

function confirmClearBrowser(): void {
  if (!window.confirm(t('desktopAutomation.clearBrowserConfirm'))) return
  void cua.clearBrowserProfile(t('desktopAutomation.clearBrowserDone'))
}
</script>

<template>
  <n-card
    :title="t('desktopAutomation.settingsTitle')"
    :bordered="false"
    size="small"
    class="!rounded-xl"
  >
    <n-space vertical :size="14">
      <div class="flex items-center justify-between gap-3">
        <span class="text-xs text-slate-500">{{ t('desktopAutomation.settingsSubtitle') }}</span>
        <div class="flex items-center gap-2 shrink-0">
          <n-tag
            v-if="cua.polling.value"
            size="small"
            :bordered="false"
            type="info"
          >
            {{ t('desktopAutomation.pollingStatus') }}
          </n-tag>
          <n-tag
            v-if="cua.snapshot.value"
            size="small"
            :bordered="false"
            :type="cua.snapshot.value.ptcPersistent ? 'success' : 'warning'"
          >
            {{
              cua.snapshot.value.ptcPersistent
                ? t('desktopAutomation.ptcPersistentReady')
                : t('desktopAutomation.ptcNotPersistent')
            }}
          </n-tag>
          <n-button size="tiny" :loading="cua.loading.value" @click="cua.refresh()">
            {{ t('desktopAutomation.refresh') }}
          </n-button>
        </div>
      </div>

      <n-alert v-if="cua.error.value" type="error" :show-icon="true">
        {{ cua.error.value }}
      </n-alert>
      <n-alert v-if="cua.notice.value" type="success" :show-icon="true">
        {{ cua.notice.value }}
      </n-alert>

      <template v-if="cua.snapshot.value && !cua.snapshot.value.supported">
        <n-alert type="info" :show-icon="true">
          {{ t('desktopAutomation.platformUnsupported') }}
        </n-alert>
      </template>

      <template v-else-if="cua.snapshot.value?.platform === 'darwin'">
        <div class="rounded-lg border border-slate-200 p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div>
              <div class="font-medium text-slate-800">{{ t('desktopAutomation.accessibility') }}</div>
              <div class="text-xs text-slate-500">{{ t('desktopAutomation.accessibilityDesc') }}</div>
            </div>
            <n-tag size="small" :bordered="false" :type="accessibilityGranted ? 'success' : 'warning'">
              {{ accessibilityGranted ? t('desktopAutomation.statusGranted') : t('desktopAutomation.statusDenied') }}
            </n-tag>
          </div>
          <n-space v-if="!accessibilityGranted" :size="8">
            <n-button
              size="tiny"
              type="primary"
              :disabled="cua.actionBusy.value"
              @click="cua.authorizePermission('accessibility')"
            >
              {{ t('desktopAutomation.enablePermission') }}
            </n-button>
            <n-button
              size="tiny"
              :disabled="cua.actionBusy.value"
              @click="cua.openSettings('accessibility')"
            >
              {{ t('desktopAutomation.openSystemSettings') }}
            </n-button>
          </n-space>
        </div>

        <div class="rounded-lg border border-slate-200 p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div>
              <div class="font-medium text-slate-800">{{ t('desktopAutomation.screenRecording') }}</div>
              <div class="text-xs text-slate-500">{{ t('desktopAutomation.screenRecordingDesc') }}</div>
            </div>
            <n-tag size="small" :bordered="false" :type="screenRecordingGranted ? 'success' : 'warning'">
              {{ screenRecordingGranted ? t('desktopAutomation.statusGranted') : t('desktopAutomation.statusDenied') }}
            </n-tag>
          </div>
          <n-space v-if="!screenRecordingGranted" :size="8">
            <n-button
              size="tiny"
              type="primary"
              :disabled="cua.actionBusy.value"
              @click="cua.authorizePermission('screenRecording')"
            >
              {{ t('desktopAutomation.enablePermission') }}
            </n-button>
            <n-button
              size="tiny"
              :disabled="cua.actionBusy.value"
              @click="cua.openSettings('screenRecording')"
            >
              {{ t('desktopAutomation.openSystemSettings') }}
            </n-button>
          </n-space>
        </div>

        <n-alert v-if="cua.needsRestartHint.value" type="info" :show-icon="true">
          <div class="flex items-center justify-between gap-3">
            <span class="text-xs">{{ t('desktopAutomation.restartHint') }}</span>
            <n-button size="tiny" type="primary" secondary :disabled="cua.actionBusy.value" @click="cua.relaunchApp()">
              {{ t('desktopAutomation.restartNow') }}
            </n-button>
          </div>
        </n-alert>
      </template>

      <CuaAppConsentCard
        v-if="cua.snapshot.value?.supported"
        :allowed-apps="cua.snapshot.value.applications.allowedApps"
        :blocked-apps="cua.snapshot.value.applications.blockedApps"
        :busy="cua.actionBusy.value"
        @revoke="cua.revokeApp"
        @retry="cua.retryApp"
      />

      <div class="rounded-lg border border-slate-200 p-3 flex items-center justify-between gap-3">
        <div>
          <div class="font-medium text-slate-800">{{ t('desktopAutomation.browserProfileTitle') }}</div>
          <div class="text-xs text-slate-500">{{ t('desktopAutomation.browserProfileDesc') }}</div>
        </div>
        <n-button size="tiny" secondary type="warning" :disabled="cua.actionBusy.value" @click="confirmClearBrowser">
          {{ t('desktopAutomation.clearBrowserProfile') }}
        </n-button>
      </div>
    </n-space>
  </n-card>
</template>
