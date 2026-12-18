import { computed, type Ref } from 'vue'
import { capabilities } from '../platform'
import type { AppSidebarBindings } from '../components/AppSidebarContent.vue'

type Layout = AppSidebarBindings['layout']
type History = AppSidebarBindings['history']
type Features = AppSidebarBindings['features']
type Account = AppSidebarBindings['account']

export interface AppSidebarSources {
  desktopSecondaryNavigationVisible: Ref<boolean>
  isMobile?: Ref<boolean>
  mobileDrawerOpen?: Ref<boolean>
  hideMobileLogout?: Ref<boolean>
  closeMobileDrawer?: () => void
  sidebarItems: Ref<Layout['items']>
  sessionSearchOpen: Ref<boolean>
  isLoggedIn: Ref<boolean>
  requireLogin: () => boolean
  displayAvatar: () => string
  displayAvatarText: () => string
  displayName: () => string
  accountTierLabel: Ref<string>
  handleSidebarAction: NonNullable<Layout['onAction']>
  toggleUserMenu: NonNullable<Layout['onAccount']>
  openLogin: NonNullable<Layout['onLogin']>
  handleAvatarError: (event: Event) => void
  pinnedHistoryExpanded: Ref<boolean>
  normalHistoryExpanded: Ref<boolean>
  sharedHistoryExpanded: Ref<boolean>
  editingSessionTitle: Ref<string>
  pinnedSessions: Ref<History['pinnedSessions']>
  historyItems: Ref<History['historyItems']>
  conversationGroups: Ref<NonNullable<History['conversationGroups']>>
  ungroupedHistoryItems: Ref<NonNullable<History['ungroupedHistoryItems']>>
  sharedSessions: Ref<History['sharedSessions']>
  projectHistoryGroups: Ref<History['projectHistoryGroups']>
  projectWorkspacesLoading: Ref<boolean>
  currentSessionId: Ref<History['currentSessionId']>
  currentView: Ref<Features['currentView']>
  sessionsLoading: Ref<boolean>
  sessionsLoadingMore: Ref<boolean>
  sessionsHasMore: Ref<boolean>
  sharedSessionsLoading: Ref<boolean>
  sharedSessionsLoadingMore: Ref<boolean>
  sharedSessionsHasMore: Ref<boolean>
  sessionPageSize: number
  trimmedSessionSearchQuery: Ref<string>
  editingSessionId: Ref<History['editingSessionId']>
  renamingSessionId: Ref<History['renamingSessionId']>
  deletingSessionId: Ref<History['deletingSessionId']>
  canUseCode: Ref<boolean>
  supportsLocalCodeProjects: boolean
  isSessionPinned: History['isSessionPinned']
  isUnavailableProjectHistory: History['isUnavailableProjectHistory']
  sessionNeedsHumanAssistance: History['sessionNeedsHumanAssistance']
  sessionScheduledIsRunning: History['sessionScheduledIsRunning']
  sessionIsRunning: History['sessionIsRunning']
  sessionIsUnread: History['sessionIsUnread']
  displaySessionTitle: History['displaySessionTitle']
  compactSessionTitle: History['compactSessionTitle']
  selectSession: History['selectSession']
  toggleSessionPin: History['toggleSessionPin']
  startEditSessionTitle: History['startEditSessionTitle']
  commitSessionTitleEdit: History['commitSessionTitleEdit']
  cancelSessionTitleEdit: History['cancelSessionTitleEdit']
  handleDeleteSession: History['handleDeleteSession']
  loadSessions: History['loadSessions']
  loadSharedSessions: History['loadSharedSessions']
  projectHistoryExpanded: History['projectHistoryExpanded']
  toggleProjectHistory: History['toggleProjectHistory']
  createProject: History['createProject']
  createProjectSession: NonNullable<History['createProjectSession']>
  relocateProject: (workspaceId: string) => Promise<void>
  removeProject: (workspaceId: string) => Promise<void>
  createConversationGroup: NonNullable<History['createConversationGroup']>
  renameConversationGroup: NonNullable<History['renameConversationGroup']>
  setConversationGroupColor: NonNullable<History['setConversationGroupColor']>
  deleteConversationGroup: NonNullable<History['deleteConversationGroup']>
  assignSessionToGroup: NonNullable<History['assignSessionToGroup']>
  sessionGroupId: NonNullable<History['sessionGroupId']>
  conversationGroupExpanded: NonNullable<History['conversationGroupExpanded']>
  toggleConversationGroup: NonNullable<History['toggleConversationGroup']>
  createGroupSession: NonNullable<History['createGroupSession']>
  canUseSkills: Ref<boolean>
  canUseTools: Ref<boolean>
  pendingSkillShareCount: Ref<number>
  personalKnowledgeUnreadCount: Ref<number>
  openSkillsPage: NonNullable<Features['onSkills']>
  navigateTo: (view: 'plugins' | 'inbox' | 'team-spaces') => unknown
  openToolsPage: NonNullable<Features['onTools']>
  openKnowledgePage: NonNullable<Features['onKnowledge']>
  userMenuOpen: Ref<boolean>
  maskedPhone: () => string
  billingSummary: Ref<unknown>
  billingSummaryLoading: Ref<boolean>
  billingSummaryLoaded: Ref<boolean>
  quotaRemaining: Ref<number>
  quotaTotal: Ref<number>
  quotaTotalLabel: Ref<string>
  quotaUsedPercent: Ref<number>
  quotaUsedPercentLabel: Ref<string>
  availableTenants: Ref<Account['availableTenants']>
  getMainId: () => string
  getUserId: () => string | null
  switchingTenant: Ref<boolean>
  adminSsoStarting: Ref<boolean>
  canCreateOrganization: Ref<boolean>
  canUpgradePlan: Ref<boolean>
  userProfile: Ref<{ orgName?: string } | null>
  locale: Ref<Account['locale']>
  canAccessAdmin: Account['canAccessAdmin']
  isEnterpriseTenant: Account['isEnterpriseTenant']
  openProfileEditor: NonNullable<Account['onProfile']>
  openTokenUsagePage: NonNullable<Account['onUsage']>
  handleSwitchTenant: NonNullable<Account['onSwitchTenant']>
  openAdminConsole: NonNullable<Account['onAdmin']>
  openCreateOrganization: NonNullable<Account['onCreateOrganization']>
  openBilling: NonNullable<Account['onBilling']>
  openPersonalization: NonNullable<Account['onPersonalization']>
  openSettingsPanel: NonNullable<Account['onSettings']>
  logout: NonNullable<Account['onLogout']>
}

export function useAppSidebarBindings(sources: AppSidebarSources) {
  const {
    desktopSecondaryNavigationVisible, isMobile, mobileDrawerOpen, hideMobileLogout, closeMobileDrawer,
    sidebarItems, sessionSearchOpen, isLoggedIn,
    displayAvatar, displayAvatarText, displayName, accountTierLabel,
    handleSidebarAction, toggleUserMenu, openLogin, handleAvatarError,
    pinnedHistoryExpanded, normalHistoryExpanded, sharedHistoryExpanded,
    editingSessionTitle, pinnedSessions, historyItems, conversationGroups, ungroupedHistoryItems, sharedSessions,
    projectHistoryGroups, projectWorkspacesLoading, currentSessionId, currentView, sessionsLoading,
    sessionsLoadingMore, sessionsHasMore, sharedSessionsLoading,
    sharedSessionsLoadingMore, sharedSessionsHasMore, sessionPageSize,
    trimmedSessionSearchQuery, editingSessionId, renamingSessionId,
    deletingSessionId, canUseCode, supportsLocalCodeProjects,
    isSessionPinned, isUnavailableProjectHistory, sessionNeedsHumanAssistance,
    sessionScheduledIsRunning, sessionIsRunning, sessionIsUnread,
    displaySessionTitle, compactSessionTitle, selectSession, toggleSessionPin,
    startEditSessionTitle, commitSessionTitleEdit, cancelSessionTitleEdit,
    handleDeleteSession, loadSessions, loadSharedSessions,
    projectHistoryExpanded, toggleProjectHistory, createProject, createProjectSession, removeProject, relocateProject,
    createConversationGroup, renameConversationGroup, setConversationGroupColor, deleteConversationGroup,
    assignSessionToGroup, sessionGroupId, conversationGroupExpanded, toggleConversationGroup, createGroupSession,
    canUseSkills, canUseTools, pendingSkillShareCount, personalKnowledgeUnreadCount,
    openSkillsPage, navigateTo, openToolsPage, openKnowledgePage,
    userMenuOpen, maskedPhone, billingSummary, billingSummaryLoading,
    billingSummaryLoaded, quotaRemaining, quotaTotal, quotaTotalLabel,
    quotaUsedPercent, quotaUsedPercentLabel, availableTenants, getMainId, getUserId,
    switchingTenant, adminSsoStarting, canCreateOrganization, canUpgradePlan,
    userProfile, locale, canAccessAdmin, isEnterpriseTenant,
    openProfileEditor, openTokenUsagePage, handleSwitchTenant,
    openAdminConsole, openCreateOrganization, openBilling,
    openPersonalization, openSettingsPanel, logout,
  } = sources
  const sidebarBindings = computed<AppSidebarBindings>(() => {
    const mobile = Boolean(isMobile?.value)
    const filteredItems = mobile
      ? sidebarItems.value.filter(item => item.icon !== 'clock')
      : sidebarItems.value
    const onMobileAwareAction: NonNullable<Layout['onAction']> = (icon) => {
      if (mobile) closeMobileDrawer?.()
      handleSidebarAction(icon)
    }
    const onMobileAwareSelectSession: History['selectSession'] = (id) => {
      if (mobile) closeMobileDrawer?.()
      return selectSession(id)
    }
    return {
  visible: !capabilities.isDesktop || desktopSecondaryNavigationVisible.value,
  layout: {
    desktop: capabilities.isDesktop,
    mobile,
    mobileDrawerOpen: Boolean(mobileDrawerOpen?.value),
    hideMobileLogout: Boolean(hideMobileLogout?.value),
    items: filteredItems,
    searchOpen: sessionSearchOpen.value,
    loggedIn: isLoggedIn.value,
    avatarUrl: displayAvatar(),
    avatarText: displayAvatarText(),
    displayName: displayName(),
    accountTierLabel: accountTierLabel.value,
    onAction: onMobileAwareAction,
    onAccount: toggleUserMenu,
    onLogin: () => {
      if (mobile) closeMobileDrawer?.()
      openLogin()
    },
    onLogout: () => {
      if (mobile) closeMobileDrawer?.()
      logout()
    },
    onCloseMobileDrawer: () => closeMobileDrawer?.(),
    onAvatarError: handleAvatarError,
  },
  history: {
    requireLogin: sources.requireLogin,
    loggedIn: isLoggedIn.value,
    desktop: capabilities.isDesktop,
    pinnedExpanded: pinnedHistoryExpanded.value,
    normalExpanded: normalHistoryExpanded.value,
    sharedExpanded: sharedHistoryExpanded.value,
    editingTitle: editingSessionTitle.value,
    'onUpdate:pinnedExpanded': value => { pinnedHistoryExpanded.value = value },
    'onUpdate:normalExpanded': value => { normalHistoryExpanded.value = value },
    'onUpdate:sharedExpanded': value => { sharedHistoryExpanded.value = value },
    'onUpdate:editingTitle': value => { editingSessionTitle.value = value },
    pinnedSessions: pinnedSessions.value,
    historyItems: historyItems.value,
    conversationGroups: conversationGroups.value,
    ungroupedHistoryItems: ungroupedHistoryItems.value,
    sharedSessions: sharedSessions.value,
    projectHistoryGroups: projectHistoryGroups.value,
    projectWorkspacesLoading: projectWorkspacesLoading.value,
    currentSessionId: currentSessionId.value,
    currentView: currentView.value,
    sessionsLoading: sessionsLoading.value,
    sessionsLoadingMore: sessionsLoadingMore.value,
    sessionsHasMore: sessionsHasMore.value,
    sharedSessionsLoading: sharedSessionsLoading.value,
    sharedSessionsLoadingMore: sharedSessionsLoadingMore.value,
    sharedSessionsHasMore: sharedSessionsHasMore.value,
    sessionPageSize,
    trimmedSessionSearchQuery: trimmedSessionSearchQuery.value,
    editingSessionId: editingSessionId.value,
    renamingSessionId: renamingSessionId.value,
    deletingSessionId: deletingSessionId.value,
    canUseCode: canUseCode.value,
    supportsLocalCodeProjects,
    localWorkspacePicker: capabilities.localWorkspacePicker,
    isSessionPinned,
    isUnavailableProjectHistory,
    sessionNeedsHumanAssistance,
    sessionScheduledIsRunning,
    sessionIsRunning,
    sessionIsUnread,
    displaySessionTitle,
    compactSessionTitle,
    selectSession: onMobileAwareSelectSession,
    toggleSessionPin,
    startEditSessionTitle,
    commitSessionTitleEdit,
    cancelSessionTitleEdit,
    handleDeleteSession,
    loadSessions,
    loadSharedSessions,
    projectHistoryExpanded,
    toggleProjectHistory,
    createProject,
    createProjectSession,
    removeProject, relocateProject,
    createConversationGroup,
    renameConversationGroup,
    setConversationGroupColor,
    deleteConversationGroup,
    assignSessionToGroup,
    sessionGroupId,
    conversationGroupExpanded,
    toggleConversationGroup,
    createGroupSession,
  },
  showFeatures: !mobile && !capabilities.isDesktop && (canUseSkills.value || canUseTools.value),
  pluginShortcuts: {
    mainId: getMainId(),
    userId: getUserId() || '',
    loggedIn: isLoggedIn.value,
    currentView: currentView.value,
  },
  openInbox: () => navigateTo('inbox'),
  features: {
    currentView: currentView.value,
    canUseSkills: canUseSkills.value,
    canUseTools: canUseTools.value,
    pendingSkillShareCount: pendingSkillShareCount.value,
    personalKnowledgeUnreadCount: personalKnowledgeUnreadCount.value,
    onSkills: openSkillsPage,
    onPlugins: () => navigateTo('plugins'),
    onTools: openToolsPage,
    onKnowledge: openKnowledgePage,
    onTeamSpaces: () => navigateTo('team-spaces'),
  },
  account: {
    open: userMenuOpen.value,
    loggedIn: isLoggedIn.value,
    desktop: capabilities.isDesktop,
    avatarUrl: displayAvatar(),
    avatarText: displayAvatarText(),
    displayName: displayName(),
    maskedPhone: maskedPhone(),
    accountTierLabel: accountTierLabel.value,
    billingSummary: billingSummary.value,
    billingSummaryLoading: billingSummaryLoading.value,
    billingSummaryLoaded: billingSummaryLoaded.value,
    quotaRemaining: quotaRemaining.value,
    quotaTotal: quotaTotal.value,
    quotaTotalLabel: quotaTotalLabel.value,
    quotaUsedPercent: quotaUsedPercent.value,
    quotaUsedPercentLabel: quotaUsedPercentLabel.value,
    availableTenants: availableTenants.value,
    mainId: getMainId(),
    switchingTenant: switchingTenant.value,
    adminSsoStarting: adminSsoStarting.value,
    canCreateOrganization: canCreateOrganization.value,
    canUpgradePlan: canUpgradePlan.value,
    orgName: userProfile.value?.orgName,
    locale: locale.value,
    canAccessAdmin,
    isEnterpriseTenant,
    onAvatarError: handleAvatarError,
    onProfile: openProfileEditor,
    onUsage: openTokenUsagePage,
    onSwitchTenant: handleSwitchTenant,
    onAdmin: openAdminConsole,
    onCreateOrganization: openCreateOrganization,
    onBilling: openBilling,
    onPersonalization: openPersonalization,
    onSettings: openSettingsPanel,
    onLogout: logout,
  },
  }
  })
  return sidebarBindings
}
