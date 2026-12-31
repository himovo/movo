import { fetchChatMessageEvents } from '../../composables/useChatStream'
import { ref } from 'vue'
import { sourceViewerSelection } from './knowledgeSourceSelection'
import type { EvidenceBundleItem, EvidenceSourceItem } from '../../features/execution-v3/domain/delivery'
import type { ExecutionStoreV3 } from '../../features/execution-v3/stores/executionStore'
import { evidenceSourceStats } from '../../features/execution-v3/domain/evidenceSourceGroups'
import { mergeEvidenceBundles } from '../../composables/evidenceBundles'
import { t, useLocale } from '../../composables/i18n'
import { chatChromeMessages } from '../../locales/chatChromeMessages'
import { answerEvidenceBundle, citationBundle, sourceMatchesCitation } from '../../features/execution-v3/domain/evidenceCitations'

export function useEvidenceViewer<Message extends { content: string; message_id?: string; evidence_bundles?: EvidenceBundleItem[]; evidenceBundles?: EvidenceBundleItem[] }>(options: {
  authToken?: () => string | undefined
  store: (message: Message) => ExecutionStoreV3
  isGenerating: (index: number, message: Message) => boolean
}) {
  const { locale } = useLocale()
  const activeEvidenceBundle = ref<EvidenceBundleItem | null>(null)
  const activeKnowledgeSourceBundle = ref<EvidenceBundleItem | null>(null)
  const evidenceDrawerOpen = ref(false)
  const knowledgeSourceViewerOpen = ref(false)

  function messageBundles(message: Message) {
    return [...options.store(message).state.evidenceBundles,
      ...(message.evidence_bundles ?? message.evidenceBundles ?? [])]
  }

  function latestEvidenceBundle(message: Message): EvidenceBundleItem | null {
    return answerEvidenceBundle(mergeEvidenceBundles(messageBundles(message)), message.content)
  }

  function shouldShowEvidenceTrigger(index: number, message: Message): boolean {
    return Boolean(
      latestEvidenceBundle(message) &&
      String(message.content || '').trim() &&
      !options.isGenerating(index, message),
    )
  }

  function evidenceTriggerTextForMessage(message: Message): string {
    const bundle = latestEvidenceBundle(message)
    if (!bundle) return t('evidence.view')
    const stats = evidenceSourceStats(bundle.sources)
    return chatChromeMessages.evidence[locale.value](stats.total, stats.fragments)
  }

  function openLatestEvidenceDrawer(message: Message): void {
    const bundle = latestEvidenceBundle(message)
    if (!bundle) return
    activeEvidenceBundle.value = bundle
    evidenceDrawerOpen.value = true
  }

  function closeEvidenceDrawer(): void {
    evidenceDrawerOpen.value = false
  }

  const citationError = ref(false)
  let selection = 0
  async function openCitation(message: Message, reference: string) {
    citationError.value = false
    const current = ++selection
    let bundle = citationBundle(messageBundles(message), reference)
    const id = message.message_id
    const authToken = options.authToken?.()
    // Desktop streams local tool output. Only its server snapshot carries trusted source IDs.
    if (id?.startsWith('desktop-msg-') && authToken && !bundle) {
      const valid = () => current === selection && id === message.message_id && authToken === options.authToken?.()
      for (const delay of [0, 350, 900]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay))
        if (!valid()) return
        const snapshot = await fetchChatMessageEvents(id, 0, { authToken }).catch(() => null)
        if (!valid()) return
        if (!snapshot) break
        for (const event of snapshot.events) {
          if (event.item_kind === 'evidence') options.store(message).applyEvent(event)
        }
        bundle = citationBundle(messageBundles(message), reference)
        if (bundle || !snapshot.live) break
      }
    }
    const source = bundle?.sources.find(item => sourceMatchesCitation(item, reference))
    if (!bundle || !source) { citationError.value = true; return }
    activeEvidenceBundle.value = bundle
    openKnowledgeSourceFromDrawer(source)
  }

  function closeKnowledgeSourceViewer(): void {
    knowledgeSourceViewerOpen.value = false
    activeKnowledgeSourceBundle.value = null
  }

  function openKnowledgeSourceFromDrawer(source: EvidenceSourceItem): void {
    const bundle = activeEvidenceBundle.value
    if (!bundle || !source.document_id || !source.chunk_id) return
    activeKnowledgeSourceBundle.value = {
      ...bundle,
      id: `${bundle.id}_${source.id || source.chunk_id}_${Date.now()}`,
      sources: sourceViewerSelection(bundle.sources, source),
    }
    knowledgeSourceViewerOpen.value = true
  }

  return {
    activeEvidenceBundle,
    activeKnowledgeSourceBundle,
    evidenceDrawerOpen,
    knowledgeSourceViewerOpen,
    shouldShowEvidenceTrigger,
    evidenceTriggerTextForMessage,
    openLatestEvidenceDrawer,
    openCitation, citationError,
    closeEvidenceDrawer,
    closeKnowledgeSourceViewer,
    openKnowledgeSourceFromDrawer,
  }
}
