<script setup lang="ts">
import MemoryPanel from "./settings/MemoryPanel.vue"
import { onMounted, ref } from 'vue'
import {
  NAlert,
  NButton,
  NCard,
  NFormItem,
  NInput,
  NSelect,
  NSpace,
  NTag,
} from 'naive-ui'
import {
  capabilities,
  connectEnterpriseServer,
  getSettings,
  updateSettings,
  hasNativeDesktopAutomation,
  type Settings,
} from '../platform'
import { setLocale, t } from '../composables/i18n'
import DesktopUpdateCard from './desktop/DesktopUpdateCard.vue'
import CuaSystemPermissionsCard from './settings/desktop-automation/CuaSystemPermissionsCard.vue'

const showNativeAutomationSettings = hasNativeDesktopAutomation()

const settings = ref<Settings | null>(null)
const saving = ref(false)
const error = ref('')
const serviceAddress = ref('')

const languageOptions = [
  { label: () => t('settings.language.zh'), value: 'zh' },
  { label: () => t('settings.language.en'), value: 'en' },
]

async function refresh() {
  try {
    settings.value = await getSettings()
    serviceAddress.value = settings.value.service_url
  } catch (e: any) {
    error.value = String(e?.message || e)
  }
}

onMounted(refresh)

async function save() {
  if (!settings.value) return
  saving.value = true
  error.value = ''
  try {
    if (capabilities.isDesktop && serviceAddress.value.trim() !== settings.value.service_url) {
      if (!window.confirm(t('settings.server_change_confirm'))) return
      const result = await connectEnterpriseServer(serviceAddress.value)
      await updateSettings({
        ...result.settings,
        language: settings.value.language,
        timezone: settings.value.timezone,
      })
      for (const key of ['auth_token', 'auth_account', 'auth_users', 'auth_user_profile']) localStorage.removeItem(key)
      window.location.reload()
      return
    }
    settings.value = await updateSettings(settings.value)
    setLocale(settings.value.language)
  } catch (e: any) {
    error.value = String(e?.message || e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="settings-panel max-w-xl mx-auto p-6 space-y-6 text-sm">
    <div class="flex items-center gap-2">
      <h2 class="text-lg font-semibold text-slate-800">{{ t('ui.settings') }}</h2>
      <n-tag size="small" :bordered="false" type="default">
        {{ capabilities.isDesktop ? t('settings.platform.desktop') : t('settings.platform.web') }}
      </n-tag>
    </div>

    <n-alert v-if="error" type="error" :show-icon="true">{{ error }}</n-alert>

    <n-card
      v-if="settings"
      :title="t('settings.enterprise_service')"
      :bordered="false"
      size="small"
      class="!rounded-xl"
    >
      <n-space vertical :size="14">
        <n-form-item :label="t('settings.language')" :show-feedback="false">
          <n-select v-model:value="settings.language" :options="languageOptions" />
        </n-form-item>
        <n-form-item v-if="capabilities.isDesktop" :label="t('settings.service_url')" :show-feedback="false">
          <n-input
            v-model:value="serviceAddress"
            placeholder="https://movo.company.com"
            :input-props="{ spellcheck: false, autocomplete: 'off' }"
            style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px"
          />
        </n-form-item>
        <n-alert v-if="capabilities.isDesktop" type="info" :show-icon="true">
          {{ t('settings.service_url_help') }}
        </n-alert>
        <div>
          <n-button type="primary" :loading="saving" :disabled="saving" @click="save">
            {{ t('ui.save') }}
          </n-button>
        </div>
      </n-space>
    </n-card>

    <MemoryPanel />
    <CuaSystemPermissionsCard v-if="showNativeAutomationSettings" />

    <DesktopUpdateCard v-if="capabilities.desktopUpdates" />
  </div>
</template>
