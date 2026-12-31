import { apiClient } from './client';

export interface DepartmentNode {
  id: string;
  name: string;
  code: string;
  status: 'active' | 'disabled';
  source?: string;
  sourceDeptId?: string;
  connectorId?: string;
  parentId: string | null;
  userCount: number;
  leaderUserIds?: string[];
  leaderNames?: string[];
  children: DepartmentNode[];
}

export interface UserIdentityBrief {
  id: string;
  provider: string;
  connectorId: string;
  connectorName: string;
  providerUserId: string;
  externalName: string;
  bindStatus: string;
}

export interface DirectoryUserItem {
  id: string;
  name: string;
  mobile: string;
  email: string;
  employeeNo?: string;
  status: 'active' | 'disabled';
  source: string;
  sourceUserId: string;
  loginName: string;
  primaryDepartmentId: string;
  primaryDepartmentName: string;
  departmentIds?: string[];
  customFields: Record<string, unknown>;
  identities?: UserIdentityBrief[];
  updatedAt: string;
  positionRoles: Array<{ id: string; name: string; isPrimary: boolean }>;
  pendingPositionRole: boolean;
}

export interface UserFieldDef {
  id: string;
  fieldKey: string;
  label: string;
  fieldType: 'text' | 'textarea' | 'select' | 'multiselect';
  required: boolean;
  options: string[];
  rows: number;
  masked: boolean;
  enabled: boolean;
  sort: number;
  updatedAt: string;
}

export interface UserIdentity {
  id: string;
  provider: string;
  connectorId?: string;
  connectorName?: string;
  providerUserId: string;
  externalName?: string;
  unionId: string;
  corpId: string;
  tenantKey: string;
  isPrimary: boolean;
  bindStatus: 'bound' | 'pending' | 'conflict' | 'inactive';
  lastSyncAt: string;
}

export interface UserInviteLinkResult {
  inviteUrl: string;
  token: string;
  purpose: 'register' | 'set_password';
  expiresAt: string;
}

export interface InviteHistoryItem {
  id: string;
  token: string;
  inviteUrl: string;
  status: 'active' | 'expired' | 'used' | 'revoked';
  createdAt: string;
  expiresAt: string;
  acceptedCount: number;
  defaultDepartmentId: string | null;
  primaryRoleId: string;
  roleIds: string[];
}

export interface InviteMemberItem {
  userId: string;
  name: string;
  loginName: string;
  email: string;
  status: string;
  joinedAt: string;
}
export interface InviteMemberPage {
  items: InviteMemberItem[];
  total: number;
  unattributedCount: number;
}
export interface InviteHistoryPage { items: InviteHistoryItem[]; total: number }

export interface InviteLinkDetail {
  purpose: 'register' | 'set_password';
  expiresAt: string;
  orgName?: string;
  defaultDepartmentId?: string | null;
  primaryRoleId?: string;
  roleIds?: string[];
  user: {
    name: string;
    mobile: string;
    email: string;
    loginName: string;
  };
}

export async function fetchDepartmentTree() {
  const { data } = await apiClient.get<DepartmentNode[]>('/api/directory/departments/tree');
  return data;
}

export interface DepartmentImportPreview {
  digest: string;
  createCount: number;
  skipCount: number;
  items: Array<{ row: number; path: string; action: 'create' | 'skip' }>;
  errors: Array<{ row: number; path: string; code: string }>;
}

export async function downloadDepartmentImportTemplate() {
  const { data } = await apiClient.get<Blob>('/api/directory/departments/import-template', { responseType: 'blob' });
  return data;
}

export async function previewDepartmentImport(file: File) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await apiClient.post<DepartmentImportPreview>('/api/directory/departments/import-preview', form, { timeout: 30000 });
  return data;
}

export async function commitDepartmentImport(file: File, digest: string) {
  const form = new FormData();
  form.append('file', file);
  form.append('digest', digest);
  const { data } = await apiClient.post<{ created: number; skipped: number }>('/api/directory/departments/import-commit', form, { timeout: 60000 });
  return data;
}

export async function createDepartment(payload: { name: string; parentId?: string | null; status: 'active' | 'disabled'; leaderUserIds?: string[] }) {
  const { data } = await apiClient.post('/api/directory/departments', payload);
  return data;
}

export async function updateDepartment(id: string, payload: { name: string; status: 'active' | 'disabled'; leaderUserIds?: string[] }) {
  const { data } = await apiClient.put(`/api/directory/departments/${id}`, payload);
  return data;
}

export async function fetchLeaderCandidates(keyword = '') {
  const { data } = await apiClient.get<Array<{ value: string; label: string }>>('/api/directory/leader-candidates', {
    params: { keyword },
  });
  return data;
}

export async function moveDepartment(id: string, payload: { parentId?: string | null }) {
  const { data } = await apiClient.post(`/api/directory/departments/${id}/move`, payload);
  return data;
}

export async function deleteDepartment(id: string) {
  const { data } = await apiClient.delete(`/api/directory/departments/${id}`);
  return data;
}

export async function fetchUsers(params: {
  departmentId?: string;
  keyword?: string;
  statusFilter?: string;
  sourceFilter?: string;
}) {
  const { data } = await apiClient.get<DirectoryUserItem[]>('/api/directory/users', { params });
  return data;
}

export async function createUser(payload: {
  name: string;
  mobile: string;
  email: string;
  employeeNo?: string;
  status: 'active' | 'disabled';
  source: string;
  sourceUserId: string;
  primaryDepartmentId: string;
  departmentIds: string[];
  loginName: string;
  initialPassword: string;
  primaryRoleId: string;
  roleIds: string[];
}) {
  const { data } = await apiClient.post('/api/directory/users', payload);
  return data;
}

export async function updateUser(
  id: string,
  payload: {
    name: string;
    mobile: string;
    email: string;
    employeeNo?: string;
    status: 'active' | 'disabled';
    source: string;
    sourceUserId: string;
    primaryDepartmentId?: string;
    departmentIds?: string[];
    loginName: string;
    resetPassword: string;
    primaryRoleId?: string;
    roleIds?: string[];
  },
) {
  const { data } = await apiClient.put(`/api/directory/users/${id}`, payload);
  return data;
}

export async function deleteUser(id: string) {
  const { data } = await apiClient.delete(`/api/directory/users/${id}`);
  return data;
}

export async function disableUser(id: string) {
  const { data } = await apiClient.post(`/api/directory/users/${id}/disable`);
  return data;
}

export async function enableUser(id: string) {
  const { data } = await apiClient.post(`/api/directory/users/${id}/enable`);
  return data;
}

export async function createOrgInviteLink(payload: { defaultDepartmentId?: string | null; expiresHours?: number; primaryRoleId: string; accessPolicy?: unknown }) {
  const { data } = await apiClient.post<UserInviteLinkResult>('/api/directory/invites', payload || {});
  return data;
}

export async function fetchOrgInviteHistory(page = 1, pageSize = 20, departmentId?: string, statusFilter?: string) {
  const { data } = await apiClient.get<InviteHistoryPage>('/api/directory/invites', { params: { page, pageSize, departmentId, statusFilter } });
  return data;
}

export async function fetchInviteMembers(id: string, page = 1, pageSize = 25) {
  const { data } = await apiClient.get<InviteMemberPage>(`/api/directory/invites/${id}/members`, { params: { page, pageSize } });
  return data;
}

export async function revokeOrgInvite(id: string) {
  await apiClient.post(`/api/directory/invites/${id}/revoke`);
}

export async function fetchInviteLinkDetail(token: string) {
  const { data } = await apiClient.get<InviteLinkDetail>(`/api/directory/invite-links/${token}`);
  return data;
}

export async function acceptInviteLink(
  token: string,
  payload: { name?: string; mobile?: string; email?: string; loginName: string; password: string },
) {
  const { data } = await apiClient.post<{ success: boolean }>(`/api/directory/invite-links/${token}/accept`, payload);
  return data;
}

export async function fetchUserFieldDefs() {
  const { data } = await apiClient.get<UserFieldDef[]>('/api/directory/user-fields');
  return data;
}

export async function createUserFieldDef(payload: {
  fieldKey: string;
  label: string;
  fieldType: UserFieldDef['fieldType'];
  required: boolean;
  options: string[];
  rows: number;
  masked: boolean;
  enabled: boolean;
  sort: number;
}) {
  const { data } = await apiClient.post('/api/directory/user-fields', payload);
  return data;
}

export async function updateUserFieldDef(id: string, payload: {
  fieldKey: string;
  label: string;
  fieldType: UserFieldDef['fieldType'];
  required: boolean;
  options: string[];
  rows: number;
  masked: boolean;
  enabled: boolean;
  sort: number;
}) {
  const { data } = await apiClient.put(`/api/directory/user-fields/${id}`, payload);
  return data;
}

export async function deleteUserFieldDef(id: string) {
  const { data } = await apiClient.delete(`/api/directory/user-fields/${id}`);
  return data;
}

export async function fetchUserCustomFields(userId: string) {
  const { data } = await apiClient.get<{ fields: Array<UserFieldDef & { value: unknown }> }>(`/api/directory/users/${userId}/custom-fields`);
  return data;
}

export async function updateUserCustomFields(userId: string, values: Record<string, unknown>) {
  const { data } = await apiClient.put(`/api/directory/users/${userId}/custom-fields`, { values });
  return data;
}

export async function fetchUserIdentities(userId: string) {
  const { data } = await apiClient.get<UserIdentity[]>(`/api/directory/users/${userId}/identities`);
  return data;
}

export async function addUserIdentity(
  userId: string,
  payload: {
    provider: string;
    connectorId?: string;
    connectorName?: string;
    providerUserId: string;
    externalName?: string;
    unionId: string;
    corpId: string;
    tenantKey: string;
    isPrimary: boolean;
    bindStatus: UserIdentity['bindStatus'];
  },
) {
  const { data } = await apiClient.post(`/api/directory/users/${userId}/identities`, payload);
  return data;
}

export async function deleteUserIdentity(identityId: string) {
  const { data } = await apiClient.delete(`/api/directory/user-identities/${identityId}`);
  return data;
}

export async function fetchAuditLogs(page = 1, pageSize = 20) {
  const { data } = await apiClient.get<{
    page: number;
    pageSize: number;
    total: number;
    items: Array<{
      id: string;
      operator: string;
      action: string;
      targetType: string;
      targetId: string;
      payload: Record<string, unknown>;
      createdAt: string;
    }>;
  }>('/api/directory/audit-logs', { params: { page, pageSize } });
  return data;
}

export async function fetchMemberPage(params: {
  page: number; pageSize: number; keyword: string; departmentId?: string; statusFilter?: string; sourceFilter?: string;
}) {
  const { data } = await apiClient.get<{ items: DirectoryUserItem[]; total: number }>('/api/directory/users', { params });
  return data;
}
