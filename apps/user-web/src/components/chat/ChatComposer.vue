<script setup lang="ts">
import { useSteering } from '../../features/steering/context'
import { useSteeringDraft } from '../../features/steering/useSteeringDraft'
import SteeringActions from '../../features/steering/SteeringActions.vue'
import KnowledgeMentionPicker from './knowledge/KnowledgeMentionPicker.vue'
import KnowledgeReferenceChips from './knowledge/KnowledgeReferenceChips.vue'
import { useKnowledgeMentions } from './knowledge/useKnowledgeMentions'
import type { KnowledgeReference } from '../../api/knowledgeReferences'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ChatModelOption } from '../../api/models'
import { useComposerSkillPicker } from './useComposerSkillPicker'
import { loadSource, type KnowledgeSourceSummary } from '../../api/knowledgeSource'
import { t, useLocale } from '../../composables/i18n'
import type { PendingDocument } from './types'
import { fileAccept } from './attachments/files'
import { useComposerAttachments } from './useComposerAttachments'
import { NModal, useMessage } from 'naive-ui'
import SkillFeedbackPanel from '../skills/SkillFeedbackPanel.vue'
import ComposerActionButton from './ComposerActionButton.vue'
import ComposerAttachmentPreviews from './ComposerAttachmentPreviews.vue'
import ComposerSkillPicker from './ComposerSkillPicker.vue'
import { useReasoningLevel } from './useReasoningLevel'
import ComposerModelPicker from './ComposerModelPicker.vue'
import ComposerContextUsage from './ComposerContextUsage.vue'
import { useContextUsage } from './useContextUsage'
import ComposerAttachmentMenu from './ComposerAttachmentMenu.vue'
import ComposerSelections from './ComposerSelections.vue'
import { useComposerAutofocus } from '../../composables/useComposerAutofocus'

const props = defineProps<{
  videoLabel?: string
  sessionId?: string
  running: boolean
  codeAttachments?: boolean
  blocked?: boolean
  stopping?: boolean
  active: boolean
  isNewSessionView: boolean
  welcomeTitle: string
  chatModels: ChatModelOption[]
  selectedModelId: string
  modelSelectorLabel: string
  modelLoadError?: string
  docIcon: (type: string) => string
  userId?: string
  authToken?: string
  mainId?: string
  allowKnowledge?: boolean
  allowSkills?: boolean
}>()

const emit = defineEmits<{
  (e: 'video'): void
  (e: 'send', payload: { text: string; images: File[]; documents: PendingDocument[]; knowledgeQaEnabled: boolean; knowledgeReferences?: KnowledgeReference[]; selectedSkillId?: string; modelId?: string; onReasoningSession?: (id: string) => void; reasoningLevel?: string; onRejected?: () => void }): void
  (e: 'stop'): void
  (e: 'select-model', modelId: string): void
  (e: 'image-preview', payload: { src: string; alt: string }): void
  (e: 'document-preview', document: PendingDocument): void
  (e: 'knowledge-source', source: KnowledgeSourceSummary): void
}>()

const { locale } = useLocale()
const message = useMessage()
const { usage: contextUsage, loading: contextUsageLoading, refresh: refreshContextUsage } = useContextUsage({
  sessionId: () => props.sessionId, modelId: () => props.selectedModelId,
  active: () => props.active && !props.isNewSessionView, running: () => props.running,
})

const userInput = ref('')
const composerInputRef = ref<HTMLTextAreaElement | null>(null)
const autofocusEnabled = computed(() => props.active && !props.running && !props.blocked && !document.documentElement.classList.contains('platform-mobile'))
useComposerAutofocus(composerInputRef, autofocusEnabled)
const attachmentMenuOpen = ref(false)
const attachmentMenuRef = ref<InstanceType<typeof ComposerAttachmentMenu> | null>(null)
const knowledgeQaEnabled = ref(false)
const knowledgeSource = ref<KnowledgeSourceSummary>({ mode: 'movo', displayName: '' })
const knowledgeLabel = computed(() => knowledgeSource.value.mode === 'external'
  ? t('chat.external_knowledge_name', { name: knowledgeSource.value.displayName })
  : t('chat.knowledge_qa'))
let sourceRevision = 0
async function refreshKnowledgeSource(force = false) {
  const current = ++sourceRevision
  if (!props.userId) return
  try {
    const source = await loadSource(props.userId, props.mainId || 'default', props.authToken || '', force)
    if (current !== sourceRevision) return
    knowledgeSource.value = source
    emit('knowledge-source', source)
  } catch { /* retain the last known source label during a transient request failure */ }
}
const { level: reasoningLevel, choose: chooseReasoning, markSent, ready: reasoningReady } = useReasoningLevel(props)
const modelDropdownOpen = ref(false)
const modelSelectorRef = ref<InstanceType<typeof ComposerModelPicker> | null>(null)
const organizationFeedbackVisible = ref(false)
const skillPickerRef = ref<InstanceType<typeof ComposerSkillPicker> | null>(null)
const isComposingText = ref(false)
const {
  open: skillPickerOpen, loading: skillPickerLoading, loadingMore: skillPickerLoadingMore,
  businessTags, tagId, setTag,
  scope: skillPickerScope, hasMore: skillPickerHasMore, items: skillPickerItems,
  view: skillPickerView, backToCommands: backToComposerCommands,
  activeIndex: activeSkillIndex, selectedSkill, close: closeSkillPicker,
  openPicker: openSkillPicker, handleInput: handleComposerInput,
  load: loadSelectableSkills, setScope: setSkillPickerScope, select: selectSkill,
  moveActive: moveActiveSkill, selectActive: selectActiveSkill,
  onScroll: onSkillPickerScroll, selectShortcutSkill,
} = useComposerSkillPicker({
  userId: () => props.userId, mainId: () => props.mainId,
  allowSkills: () => props.allowSkills,
  allowPluginEntries: () => true,
  running: () => props.running,
  input: userInput, inputElement: composerInputRef,
  pickerElement: () => skillPickerRef.value?.root,
  closeAttachmentMenu, resizeInput: autoResizeComposerInput,
})
const steering = useSteering()
const steeringActive = computed(() => !!steering?.target.value && !props.blocked)
const filesBlocked = computed(() => steeringActive.value && !steering?.features.value.files)
const inputLocked = ref(false)
const disabled = computed(() => !!(props.blocked || (props.running && !steeringActive.value) || inputLocked.value))
const inputPlaceholder = computed(() => {
  if (disabled.value || props.running || !props.userId) return t('chat.composer.placeholder')
  return props.allowKnowledge === false ? t('chat.composer.actions') : t('chat.composer.shortcuts')
})
const mentions = useKnowledgeMentions({
  input: userInput, element: composerInputRef, userId: () => props.userId, mainId: () => props.mainId,
  allowed: () => props.allowKnowledge !== false && !disabled.value,
  onOpen: () => { closeSkillPicker(); closeAttachmentMenu() }, resize: autoResizeComposerInput, onLimit: () => message.warning(t('knowledgeMention.limit')),
})
function onComposerInput() {
  handleComposerInput()
  if (!isComposingText.value) mentions.handleInput()
}
const {
  importing, dropFiles, folderInputRef,
  pendingImages, pendingDocuments, fileInputRef, validate: validateAttachments,
  revokePendingImage, removePendingImage, removePendingDocument,
  onFilesSelected, onComposerPaste,
} = useComposerAttachments({
  disabled: () => disabled.value || filesBlocked.value,
  context: () => [props.userId, props.mainId, props.sessionId, steering?.target.value?.run],
  code: () => !!props.codeAttachments,
  pasteDocuments: () => steeringActive.value,
  warn: (key, params) => message.warning(t(key, params)),
  onAttach: () => {
    closeSkillPicker()
    closeAttachmentMenu()
  },
  focusInput: () => composerInputRef.value?.focus(),
})

const guide = useSteeringDraft({
  text: userInput, images: pendingImages, documents: pendingDocuments, references: mentions.selected,
  focus: () => { autoResizeComposerInput(); composerInputRef.value?.focus() },
  blocked: () => !!(props.blocked || props.stopping || importing.value || !props.active),
  owner: () => JSON.stringify([props.mainId, props.userId, props.sessionId]),
  reset: () => { mentions.close(); closeSkillPicker(); closeAttachmentMenu(); resetComposerInputHeight() },
})
const sendingToRun = computed(() => props.running && steeringActive.value && guide.hasContent.value && !props.stopping)
function activateComposer() {
  if (!props.running) return sendMessage()
  if (!sendingToRun.value) return emit('stop')
  if (!disabled.value && !importing.value && validateAttachments()) guide.send()
}

watch([guide.busy, guide.pending], () => {
  inputLocked.value = guide.busy.value || !!guide.pending.value
}, { flush: 'sync' })

function autoResizeComposerInput() {
  const el = composerInputRef.value
  if (!el) return
  el.style.height = ''
  el.style.height = `${el.scrollHeight}px`
}

function resetComposerInputHeight() {
  const el = composerInputRef.value
  if (!el) return
  el.style.height = ''
}

function closeAttachmentMenu() {
  attachmentMenuOpen.value = false
}

function toggleAttachmentMenu() {
  attachmentMenuOpen.value = !attachmentMenuOpen.value
}

function pickAttachments(folder: boolean) {
  closeAttachmentMenu()
  if (disabled.value || importing.value) return
  const input = folder ? folderInputRef : fileInputRef
  input.value?.click()
}

function toggleKnowledgeQa() {
  if (props.allowKnowledge === false) return
  void refreshKnowledgeSource(true)
  knowledgeQaEnabled.value = !knowledgeQaEnabled.value
  closeAttachmentMenu()
}

function disableKnowledgeQa() {
  knowledgeQaEnabled.value = false
}

function enableKnowledgeQa() {
  if (props.allowKnowledge === false) return
  knowledgeQaEnabled.value = true
  closeAttachmentMenu()
}

function toggleModelDropdown() {
  modelDropdownOpen.value = !modelDropdownOpen.value
}

function selectChatModel(modelId: string) {
  emit('select-model', modelId)
  modelDropdownOpen.value = false
}

function onGlobalPointerDown(event: Event) {
  const target = event.target as Node | null
  if (!target) return
  const attachmentRoot = attachmentMenuRef.value?.root
  if (attachmentMenuOpen.value && attachmentRoot && !attachmentRoot.contains(target)) {
    closeAttachmentMenu()
  }
  const modelRoot = modelSelectorRef.value?.root
  if (modelDropdownOpen.value && modelRoot && !modelRoot.contains(target)) {
    modelDropdownOpen.value = false
  }
  const pickerRoot = skillPickerRef.value?.root
  const inputRoot = composerInputRef.value
  if (
    skillPickerOpen.value &&
    pickerRoot &&
    !pickerRoot.contains(target) &&
    !(target instanceof Element && target.closest('.skill-tag-options')) &&
    inputRoot &&
    !inputRoot.contains(target)
  ) {
    closeSkillPicker()
  }
}

function onComposerCompositionStart() {
  isComposingText.value = true
}

function onComposerCompositionEnd() {
  isComposingText.value = false
  mentions.handleInput()
}

function isImeCompositionKey(event: KeyboardEvent) {
  return isComposingText.value || event.isComposing || event.key === 'Process' || event.keyCode === 229
}

function clearSelectedSkill() {
  selectedSkill.value = null
}

function onComposerKeydown(event: KeyboardEvent) {
  if (isImeCompositionKey(event)) {
    return
  }
  if (mentions.keydown(event)) return
  if (skillPickerOpen.value) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveActiveSkill(1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveActiveSkill(-1)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      if (skillPickerView.value === 'skills') backToComposerCommands()
      else closeSkillPicker()
      return
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (skillPickerOpen.value) {
      selectActiveSkill()
      return
    }
    if (props.running) {
      if (sendingToRun.value && !event.repeat) activateComposer()
      return
    }
    sendMessage()
  }
}

let awaitingPreference = false
async function sendMessage() {
  if (props.blocked || importing.value) return
  if (props.running) return
  if (awaitingPreference) return
  const session = props.sessionId
  const model = props.selectedModelId
  const user = props.userId
  awaitingPreference = true
  try { await reasoningReady() } finally { awaitingPreference = false }
  if (user !== props.userId || session !== props.sessionId || model !== props.selectedModelId || props.running || props.blocked || importing.value) return
  const hasText = !!userInput.value.trim()
  if (!validateAttachments()) return
  const hasImages = pendingImages.value.length > 0
  const hasDocuments = pendingDocuments.value.length > 0
  const hasSelectedSkill = !!selectedSkill.value
  if (!hasText && !hasImages && !hasDocuments && !hasSelectedSkill) return

  const rawText = userInput.value
  const knowledgeRefs = [...mentions.selected.value]
  const imageFiles = pendingImages.value.map((item) => item.file)
  const documentFiles = pendingDocuments.value.map((item) => ({ ...item }))
  const skill = selectedSkill.value
  const text = skill?.entryKind === 'command'
    ? `/${skill.name}${rawText.trim() ? ` ${rawText.trim()}` : ''}`
    : rawText
  if (!props.codeAttachments && !text.trim() && (hasImages || hasDocuments)) {
    message.warning(t('composer.attachmentPrompt'))
    return
  }
  mentions.close()
  mentions.selected.value = []
  const knowledgeEnabled = knowledgeQaEnabled.value
  closeAttachmentMenu()
  userInput.value = ''
  await nextTick()
  resetComposerInputHeight()
  for (const item of pendingImages.value) {
    revokePendingImage(item.previewUrl)
  }
  pendingImages.value = []
  pendingDocuments.value = []
  selectedSkill.value = null
  emit('send', {
    onReasoningSession: markSent(),
    text,
    knowledgeReferences: knowledgeRefs,
    images: imageFiles,
    documents: documentFiles,
    knowledgeQaEnabled: knowledgeQaEnabled.value,
    selectedSkillId: skill?.id || undefined,
    modelId: props.selectedModelId || undefined,
    reasoningLevel: reasoningLevel.value || undefined,
    onRejected: () => {
      userInput.value = userInput.value ? `${rawText}\n\n${userInput.value}` : rawText
      pendingImages.value.push(...imageFiles.map((file) => ({ file, previewUrl: URL.createObjectURL(file) })))
      pendingDocuments.value.push(...documentFiles)
      mentions.selected.value = [...knowledgeRefs, ...mentions.selected.value]
      if (!selectedSkill.value) selectedSkill.value = skill
      knowledgeQaEnabled.value = knowledgeEnabled
      void nextTick(() => { autoResizeComposerInput(); composerInputRef.value?.focus() })
    },
  })
}

function openPendingImagePreview(src: string, alt: string) {
  emit('image-preview', { src, alt })
}

async function setTextAndFocus(text: string) {
  userInput.value = text
  await nextTick()
  autoResizeComposerInput()
  composerInputRef.value?.focus()
}

const canDropFiles = computed(() => props.active && !disabled.value && !filesBlocked.value && !importing.value)

defineExpose({
  canDropFiles,
  dropFiles,
  enableKnowledgeQa,
  setTextAndFocus,
  selectShortcutSkill,
})

onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown)
  void refreshKnowledgeSource()
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown)
})

watch([() => props.userId, () => props.mainId, () => props.authToken], () => {
  knowledgeSource.value = { mode: 'movo', displayName: '' }
  void refreshKnowledgeSource()
})

watch(() => props.allowKnowledge, (allowed) => {
  if (allowed === false) {
    knowledgeQaEnabled.value = false
    for (const item of [...mentions.selected.value]) mentions.remove(item)
    mentions.close()
  }
})


</script>

<template>
  <input ref="fileInputRef" type="file" :accept="fileAccept" multiple class="hidden" @change="onFilesSelected" />
  <input ref="folderInputRef" type="file" webkitdirectory multiple class="hidden" @change="onFilesSelected" />

  <div
    class="composer-dock"
    :class="isNewSessionView
      ? 'composer-dock--new absolute inset-x-0 top-1/2 -translate-y-1/2 w-full px-4 z-10'
      : 'composer-dock--active shrink-0 w-full bg-white pt-2 pb-6 px-4 border-t border-gray-100'"
  >
    <div class="max-w-4xl mx-auto">
      <div v-if="isNewSessionView" class="composer-welcome-title mb-6 text-center text-4xl font-semibold text-slate-800">
        {{ welcomeTitle }}
      </div>
      <button v-if="guide.saved.value && !running" type="button" class="mb-1 text-xs text-blue-600"
        @click="guide.restore">{{ t('steer.restore') }}</button>
      <KnowledgeReferenceChips :items="mentions.selected.value" :removable="!inputLocked" @remove="mentions.remove" />
      <ComposerSelections v-if="!steeringActive"
        :knowledge-qa-enabled="knowledgeQaEnabled"
        :knowledge-label="knowledgeLabel"
        :selected-skill="selectedSkill"
        @disable-knowledge="disableKnowledgeQa"
        @clear-skill="clearSelectedSkill"
        @show-feedback="organizationFeedbackVisible = true"
      />
      <div class="composer-context-slot"><slot name="context" /></div>
      <div class="composer-card relative flex w-full flex-col border border-gray-200 bg-white px-3 pb-1.5 pt-2.5 rounded-2xl shadow-xl focus-within:ring-1 focus-within:ring-black/5 focus-within:border-gray-300 transition-all duration-300">
        <div v-if="importing" role="status" class="mb-1 text-sm text-blue-600">{{ t('composer.loading') }}</div>
        <SteeringActions v-if="steeringActive" v-model:approval="guide.approval.value" v-model:replaces="guide.replaces.value"
          :editing="!!guide.editing.value" :busy="guide.busy.value" :unknown="!!guide.pending.value"
          @cancel="guide.cancel" @check="guide.check" />
        <ComposerAttachmentPreviews
          :images="pendingImages"
          :documents="pendingDocuments"
          :doc-icon="docIcon"
          @image-preview="openPendingImagePreview"
          @document-preview="emit('document-preview', $event)"
          @remove-image="!inputLocked && removePendingImage($event)"
          @remove-document="!inputLocked && removePendingDocument($event)"
        />
        <ComposerSkillPicker
          v-if="skillPickerOpen"
          ref="skillPickerRef"
          :items="skillPickerItems"
          :view="skillPickerView"
          :scope="skillPickerScope" :business-tags="businessTags" :tag-id="tagId" @tag="setTag"
          :loading="skillPickerView === 'skills' && skillPickerLoading"
          :loading-more="skillPickerLoadingMore"
          :has-more="skillPickerHasMore"
          @back="backToComposerCommands"
          :active-index="activeSkillIndex"
          @scope="setSkillPickerScope"
          @select="selectSkill"
          @active-index="activeSkillIndex = $event"
          @scroll="onSkillPickerScroll"
          @load-more="loadSelectableSkills(false)"
        />
        <div v-if="mentions.open.value" :ref="element => { mentions.root.value = element as HTMLElement | null }" class="knowledge-picker-root">
          <KnowledgeMentionPicker :items="mentions.items.value" :scope="mentions.scope.value" :loading="mentions.loading.value" :failed="mentions.failed.value" :active="mentions.active.value" :has-more="mentions.cursor.value !== null" :trail="mentions.trail.value" @scope="mentions.setScope" @select="mentions.select" @browse="mentions.browse" @back="mentions.back" @more="mentions.load(true)" @retry="mentions.load()" @close="mentions.close" />
        </div>
        <textarea
          ref="composerInputRef"
          data-chat-composer-input="true"
          v-model="userInput"
          @input="onComposerInput"
          @keydown="onComposerKeydown"
          @paste="onComposerPaste"
          @compositionstart="onComposerCompositionStart"
          @compositionend="onComposerCompositionEnd"
          rows="1"
          data-testid="chat-composer-input"
          :placeholder="inputPlaceholder"
          :disabled="disabled"
          :aria-expanded="skillPickerOpen || mentions.open.value"
          aria-haspopup="listbox"
          :aria-activedescendant="skillPickerOpen && activeSkillIndex >= 0 ? `skill-picker-option-${activeSkillIndex}` : undefined"
          class="w-full max-h-[200px] resize-none border-0 bg-transparent px-1 py-1.5 focus:ring-0 outline-none text-slate-800 placeholder:text-slate-400 leading-6"
          style="min-height: 36px;"
        ></textarea>
        <div class="composer-footer flex min-h-8 items-center gap-1.5">
        <ComposerAttachmentMenu
          ref="attachmentMenuRef"
          :open="attachmentMenuOpen"
          :video-label="steeringActive ? undefined : videoLabel"
          @video="attachmentMenuOpen = false; emit('video')"
          :running="running && !steeringActive"
          :blocked="disabled || importing || filesBlocked"
          :allow-knowledge="!steeringActive && allowKnowledge"
          :knowledge-qa-enabled="knowledgeQaEnabled"
          :knowledge-label="knowledgeLabel"
          @toggle="toggleAttachmentMenu"
          @file="pickAttachments(false)"
          @folder="pickAttachments(true)"
          @knowledge="toggleKnowledgeQa"
        />
        <slot name="model-actions" />
        <div class="flex-1"></div>
        <ComposerContextUsage
          :usage="contextUsage"
          :loading="contextUsageLoading"
          :selected-model-id="selectedModelId"
          @refresh="refreshContextUsage"
        />
        <ComposerModelPicker
          ref="modelSelectorRef"
          :level="reasoningLevel"
          @effort="chooseReasoning"
          :models="chatModels"
          :selected-model-id="selectedModelId"
          :model-selector-label="modelSelectorLabel"
          :model-load-error="modelLoadError"
          :running="running"
          :blocked="blocked"
          :open="modelDropdownOpen"
          @toggle="toggleModelDropdown"
          @select="selectChatModel"
        />
        <ComposerActionButton
          :running="running && !sendingToRun"
          :stopping="stopping"
          :disabled="sendingToRun ? disabled || importing : (!running && importing) || blocked || stopping || (!userInput.trim() && pendingImages.length === 0 && pendingDocuments.length === 0 && !selectedSkill && !running)"
          :locale="locale"
          @activate="activateComposer"
        />
        </div>
      </div>
      <slot name="prompt-guide" />
    </div>
  </div>
  <n-modal v-model:show="organizationFeedbackVisible" preset="card" :title="selectedSkill?.name || 'Skill'" style="width:620px">
    <SkillFeedbackPanel v-if="selectedSkill?.sourceScope === 'organization'" resource-type="organization_skill" :resource-id="selectedSkill.id" />
  </n-modal>
</template>

<style scoped>
.composer-context-slot:empty {
  display: none;
}

.composer-context-slot:not(:empty) + .composer-card {
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}

</style>
