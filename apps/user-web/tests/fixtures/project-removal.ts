import { createApp, h, computed, ref } from 'vue'
import { NMessageProvider } from 'naive-ui'
import SessionHistorySidebar from '../../src/components/SessionHistorySidebar.vue'
import { projectHistoryVisibility } from '../../src/composables/code/projectHistoryVisibility'
import { setLocale } from '../../src/composables/i18n'
import type { SessionSummary } from '../../src/api/sessions'
import '../../src/style.css'

const session = { id: 'saved-chat', user_id: 'test', title: 'Saved project conversation', created_at: '1', updated_at: '2', message_count: 1, code_project: { workspace_id: 'project-one', git_branch: 'main', worktree: false } } as SessionSummary
const remoteSession = { ...session, id: 'remote-chat', title: 'Other device conversation', code_project: { ...session.code_project!, workspace_id: 'other-project' } }
const removed = ref(new Set<string>())
const groups = computed(() => projectHistoryVisibility([session, remoteSession], [{ workspace_id: 'project-one', title: 'Example project', path: '/unavailable-test-folder', status: 'missing-dir', session_ids: ['saved-chat'], created_at: '1', updated_at: '2' }], { 'project-one': 'Example project' }, removed.value).projects)
const noop = () => {}
const props = {
  desktop: true, pinnedSessions: [], historyItems: [], sharedSessions: [], projectWorkspacesLoading: false,
  currentSessionId: null, currentView: 'chat', sessionsLoading: false, sessionsLoadingMore: false,
  sessionsHasMore: false, sharedSessionsLoading: false, sharedSessionsLoadingMore: false, sharedSessionsHasMore: false,
  sessionPageSize: 30, trimmedSessionSearchQuery: '', editingSessionId: null, renamingSessionId: null, deletingSessionId: null,
  canUseCode: true, supportsLocalCodeProjects: true, localWorkspacePicker: true,
  isSessionPinned: () => false, isUnavailableProjectHistory: () => false, sessionNeedsHumanAssistance: () => false,
  sessionScheduledIsRunning: () => false, sessionIsRunning: () => false, sessionIsUnread: () => false,
  displaySessionTitle: (item: SessionSummary) => item.title, compactSessionTitle: (item: SessionSummary) => item.title,
  selectSession: noop, toggleSessionPin: noop, startEditSessionTitle: noop, commitSessionTitleEdit: noop, cancelSessionTitleEdit: noop,
  handleDeleteSession: noop, loadSessions: noop, loadSharedSessions: noop, projectHistoryExpanded: () => true,
  toggleProjectHistory: noop, createProject: noop,
  removeProject: async (id: string) => { removed.value = new Set([id]) },
  pinnedExpanded: true, normalExpanded: true, sharedExpanded: true, editingTitle: '',
}
createApp({ render: () => h(NMessageProvider, {}, () => h(SessionHistorySidebar, { ...props, projectHistoryGroups: groups.value })) }).mount('#project-fixture')
Object.assign(window, { projectHarness: { setLocale, restore: () => { removed.value = new Set() } } })
