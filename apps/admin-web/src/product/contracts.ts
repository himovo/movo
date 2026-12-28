import type { Component } from 'vue'
import type { RouteRecordRaw } from 'vue-router'

export interface AdminProductMenuGroup {
  key: string
  label: string
  icon?: Component
  order?: number
}

export interface AdminProductMenuRouteOverride {
  menuGroup?: string
  menuOrder?: number
}

export interface AdminProductSettingsLink {
  path: string
  label: { zh: string; en: string }
  icon?: Component
}

export interface ModelAccessUiExtension {
  component: Component
  createValue: (grouped?: boolean) => unknown
  load: (modelId: string) => Promise<unknown>
  save: (modelId: string, value: unknown) => Promise<void>
  validate?: (value: unknown) => string | null
}

export interface ResourceAccessUiExtension {
  component: Component
  createValue: () => unknown
  load: (resourceId: string) => Promise<unknown>
  save: (resourceId: string, value: unknown) => Promise<void>
  validate?: (value: unknown) => string | null
}

export interface TopicRuleAudienceUiExtension {
  component: Component
  createValue: () => unknown
  load: (ruleId: string) => Promise<unknown>
  save: (ruleId: string, value: unknown) => Promise<void>
  validate?: (value: unknown) => string | null
  loadSummaries?: (ruleIds: string[]) => Promise<Record<string, unknown>>
  summarize?: (value: unknown) => { key: string; count?: number }
}

export interface InviteAccessPolicyUiExtension {
  component: Component
  createValue: () => unknown
  validate?: (value: unknown) => string | null
}

export interface UserLoginAccessPolicyUiExtension {
  component: Component
  createValue: () => unknown
  load: (userId: string) => Promise<unknown>
  save: (userId: string, value: unknown) => Promise<void>
  validate?: (value: unknown) => string | null
}

export interface AdminProductUiExtension {
  accountFields?: () => {
    load: () => Promise<void>
    planTitle: () => string
    planLabel: (id:string) => string
    validate: () => string
    label: (id:string) => string
    open: (id:string) => void
    editor: (id:string) => import('vue').VNode
    payload: (id:string) => Record<string,unknown>
  }
  managementDrawer?: Component
  restrictedDashboard?: Component
  trafficDepartmentQuotaPanel?: Component
  extensionId: string
  messages?: Record<string, { 'zh-CN': string; 'en-US': string }>
  productEditionLabel?: string
  productEditionTagType?: 'default' | 'error' | 'info' | 'success' | 'warning'
  dashboardEditionBadge?: Component
  dashboardBillingActions?: Component
  dashboardSixthKpi?: Component
  dashboardTodoPanel?: Component
  headerActions?: Component
  knowledgeDirectoryPermissions?: Component
  knowledgeDocumentVersions?: Component
  knowledgeDocumentPublication?: Component
  knowledgeDocumentPublicationColumn?: {
    titleKey: string
    width?: number
    component: Component
  }
  knowledgeDocumentPermissions?: Component
  derivedKnowledgePermissions?: Component
  knowledgeUploadVersioning?: { confirmation: string; title: string; confirm: string }
  positionRoleAction?: Component
  shortcutSettingsExtension?: Component
  runtimeSettingsExtension?: Component
  topicRuleAudience?: TopicRuleAudienceUiExtension
  topicRuleAudienceBadge?: Component
  modelAccess?: ModelAccessUiExtension
  modelGroupAccess?: ModelAccessUiExtension
  skillAccess?: ResourceAccessUiExtension
  toolAccess?: ResourceAccessUiExtension
  pluginAccess?: ResourceAccessUiExtension
  inviteAccessPolicy?: InviteAccessPolicyUiExtension
  userLoginAccessPolicy?: UserLoginAccessPolicyUiExtension
  menuGroups?: AdminProductMenuGroup[]
  menuRouteOverrides?: Record<string, AdminProductMenuRouteOverride>
  routes?: RouteRecordRaw[]
  settingsLinks?: AdminProductSettingsLink[]
}
