import { apiClient } from './client';

export type ConnectorCapability = 'sso' | 'directory' | 'bot';
export type MergeMatchKey = 'employee_no' | 'mobile' | 'email' | 'login_name';

export interface ConnectorFieldOption {
  value: string;
  labelKey: string;
}

export interface ConnectorFieldSchema {
  key: string;
  fieldType: 'text' | 'secret' | 'url' | 'select' | 'number' | 'boolean';
  labelKey: string;
  required: boolean;
  default: unknown;
  placeholderKey: string;
  helpKey: string;
  options: ConnectorFieldOption[];
}

export interface ConnectorDefinition {
  provider: string;
  category: 'collaboration' | 'iam' | 'custom';
  titleKey: string;
  descriptionKey: string;
  icon: string;
  capabilities: ConnectorCapability[];
  fields: ConnectorFieldSchema[];
  supportsMultiInstance: boolean;
}

export interface ConnectorSsoSettings {
  enabled: boolean;
  workbenchAutoLogin: boolean;
  showOnLoginPage: boolean;
  autoProvision: boolean;
  syncProfileOnLogin: boolean;
  defaultDepartmentId: string;
  defaultRoleIds: string[];
  primaryRoleId: string;
}

export interface ConnectorDirectorySettings {
  enabled: boolean;
  rootExternalDeptId: string;
  syncIntervalMinutes: number;
  deactivateMissingUsers: boolean;
  syncDepartmentLeaders: boolean;
  defaultRoleIds: string[];
  primaryRoleId: string;
  lastSyncAt?: string;
  lastSyncStatus?: string;
  lastSyncSummary?: Record<string, number>;
  lastSyncError?: string;
}

export interface ConnectorBotRuntimeStatus {
  state: string;
  connectedAt: string;
  lastHeartbeatAt: string;
  lastEventAt: string;
  lastError: string;
  botName: string;
}

export interface ConnectorBotSettings {
  enabled: boolean;
  transportMode: 'websocket' | 'webhook';
  streamingCard: boolean;
  openInMovoButton: boolean;
  groupReplyMode: 'mention_only' | 'all';
  groupSessionScope: 'thread' | 'chat' | 'per_message';
  knowledgeQaEnabled: boolean;
  runtimeStatus?: ConnectorBotRuntimeStatus;
}

export interface ConnectorItem {
  id: string;
  mainId: string;
  provider: string;
  name: string;
  enabled: boolean;
  capabilities: ConnectorCapability[];
  config: Record<string, unknown>;
  secretState: Record<string, { configured: boolean; masked: string }>;
  sso: ConnectorSsoSettings;
  directory: ConnectorDirectorySettings;
  bot: ConnectorBotSettings;
  urls: {
    workbenchUrl: string;
    oauthRedirectUri: string;
    webhookUrl: string;
    samlAcsUrl?: string;
    samlMetadataUrl?: string;
    scimBaseUrl?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorUpsertPayload {
  provider: string;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  sso: ConnectorSsoSettings;
  directory: Omit<ConnectorDirectorySettings, 'lastSyncAt' | 'lastSyncStatus' | 'lastSyncSummary' | 'lastSyncError'>;
  bot: Omit<ConnectorBotSettings, 'runtimeStatus'>;
}

export interface ConnectionTestResponse {
  ok: boolean;
  summaryCode: string;
  details: Record<string, unknown>;
}

export interface SyncRunItem {
  id: string;
  trigger: string;
  operator: string;
  status: string;
  error: string;
  stats: Record<string, unknown>;
  startedAt: string;
  finishedAt: string;
}

export interface IdentityPolicy {
  mainId: string;
  mergeMatchOrder: MergeMatchKey[];
  autoLinkOnMatch: boolean;
  allowPasswordLogin: boolean;
  autoRedirectSso: boolean;
  defaultSsoConnectorId: string;
  portalBaseUrl: string;
  updatedAt: string;
}

export async function fetchConnectorCatalog() {
  const { data } = await apiClient.get<ConnectorDefinition[]>('/api/connectors/catalog');
  return data;
}

export async function fetchConnectors() {
  const { data } = await apiClient.get<ConnectorItem[]>('/api/connectors');
  return data;
}

export async function createConnector(payload: ConnectorUpsertPayload) {
  const { data } = await apiClient.post<ConnectorItem>('/api/connectors', payload);
  return data;
}

export async function updateConnector(id: string, payload: ConnectorUpsertPayload) {
  const { data } = await apiClient.put<ConnectorItem>(`/api/connectors/${id}`, payload);
  return data;
}

export async function deleteConnector(id: string) {
  const { data } = await apiClient.delete<{ success: boolean }>(`/api/connectors/${id}`);
  return data;
}

export async function testDraftConnector(provider: string, config: Record<string, unknown>, secrets: Record<string, string>) {
  const { data } = await apiClient.post<ConnectionTestResponse>(
    '/api/connectors/test',
    { provider, config, secrets },
    { timeout: 30000 },
  );
  return data;
}

export async function testSavedConnector(id: string, config: Record<string, unknown>, secrets: Record<string, string>) {
  const { data } = await apiClient.post<ConnectionTestResponse>(
    `/api/connectors/${id}/test`,
    { provider: '', config, secrets },
    { timeout: 30000 },
  );
  return data;
}

export async function triggerConnectorSync(id: string) {
  const { data } = await apiClient.post<SyncRunItem>(`/api/connectors/${id}/sync`, undefined, {
    timeout: 120000,
  });
  return data;
}

export async function fetchConnectorSyncRuns(id: string) {
  const { data } = await apiClient.get<SyncRunItem[]>(`/api/connectors/${id}/sync-runs`);
  return data;
}

export async function fetchIdentityPolicy() {
  const { data } = await apiClient.get<IdentityPolicy>('/api/connectors/policy');
  return data;
}

export async function updateIdentityPolicy(payload: Omit<IdentityPolicy, 'mainId' | 'updatedAt'>) {
  const { data } = await apiClient.put<IdentityPolicy>('/api/connectors/policy', payload);
  return data;
}
