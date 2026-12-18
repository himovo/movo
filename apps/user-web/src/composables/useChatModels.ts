import { computed, ref } from 'vue'
import { resolveChatModel } from './resolveChatModel'
import { fetchChatModels, type ChatModelOption } from '../api/models'
import { t, type Locale } from './i18n'
import { chatChromeMessages } from '../locales/chatChromeMessages'

import { viewerLookup } from './viewerLookup'

const loadCatalog = viewerLookup(fetchChatModels)

export function useChatModels(options: {
  getMainId: () => string
  getUserId: () => string
  getToken: () => string
  getLocale: () => Locale
  getPreferredModelId?: () => string
}) {
  const chatModels = ref<ChatModelOption[]>([])
  const selectedModelId = ref(options.getPreferredModelId?.() || '')
  let revision = 0
  let manualModelId = ''
  let viewer = ''
  const modelLoadError = ref('')
  const modelsLoading = ref(false)

  const selectedModel = computed(() => chatModels.value.find((item) => item.id === selectedModelId.value) || null)
  const modelSelectorLabel = computed(() => {
    if (modelsLoading.value) return t('chat.models_loading')
    if (modelLoadError.value) return t('chat.models_load_failed')
    if (selectedModel.value) return selectedModel.value.displayName || selectedModel.value.modelName
    const fallback = chatChromeMessages.noModel[options.getLocale()]
    if (chatModels.value.length) return chatModels.value[0]?.displayName || chatModels.value[0]?.modelName || fallback
    return fallback
  })

  async function loadChatModels() {
    const request = ++revision
    const scope = JSON.stringify([options.getMainId(), options.getUserId()])
    if (viewer !== scope) manualModelId = ''
    viewer = scope
    try {
      modelsLoading.value = true
      modelLoadError.value = ''
      const items = await loadCatalog(options.getUserId(), options.getMainId() || 'default', options.getToken())
      if (request !== revision) return
      chatModels.value = items
      const preferredModelId = options.getPreferredModelId?.() || ''
      selectedModelId.value = resolveChatModel(items, manualModelId, preferredModelId)
    } catch (error: any) {
      if (request !== revision) return
      chatModels.value = []
      selectedModelId.value = ''
      modelLoadError.value = String(error?.message || t('chat.models_load_failed'))
    } finally {
      if (request === revision) modelsLoading.value = false
    }
  }

  function selectChatModel(modelId: string) {
    manualModelId = modelId
    selectedModelId.value = resolveChatModel(chatModels.value, manualModelId, options.getPreferredModelId?.())
  }

  function restoreChatModel(modelId: string) {
    if (!chatModels.value.length) return
    selectedModelId.value = resolveChatModel(chatModels.value, manualModelId, modelId)
  }

  return {
    chatModels,
    selectedModelId,
    modelLoadError,
    modelsLoading,
    selectedModel,
    modelSelectorLabel,
    loadChatModels,
    selectChatModel,
    restoreChatModel,
  }
}
