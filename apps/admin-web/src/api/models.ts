import { apiClient } from './client';
import { expireAdminSession } from './adminSessionExpiry';
import { useAuthStore } from '@/stores/auth';
import { t, useLocale } from '@/composables/i18n';

export type ModelStatus = 'active' | 'disabled';
export type HealthStatus = 'unknown' | 'healthy' | 'failed';
export type ImageRuntimeKind = 'openai_images' | 'azure_openai_images' | 'dashscope_image' | 'custom_images';
export interface ModelPricing { currency: 'CNY' | 'USD'; inputPerMillion: number; outputPerMillion: number }

const IMAGE_MODEL_TEST_TIMEOUT_MS = 10 * 60 * 1000;

export interface ImageModelSettings {
  size?: string;
  quality?: string;
  outputFormat?: string;
  responseFormat?: string;
  n?: number | null;
  ratio?: string;
  requestPath?: string;
  editRequestFormat?: 'json' | 'multipart' | '';
  editRequestPath?: string;
  editImageField?: string;
  responseUrlPath?: string;
  responseBase64Path?: string;
  extraParamsJson?: string;
  apiStyle?: 'v1' | 'deployment';
  includeApiVersion?: boolean;
}

export interface ModelProviderItem {
  id: string;
  name: string;
  code: string;
  providerType: 'openai_compatible' | 'azure_openai';
  defaultBaseUrl: string;
  authType: string;
  status: ModelStatus;
  updatedAt: string;
}

export interface ReasoningRow {
  id: string; label: string; field: string; kind: 'string' | 'boolean' | 'number'; value: string
}
export interface ReasoningChoice { rows?: ReasoningRow[]; preset: string; level: string; allowOverride?: boolean }
export interface ReasoningPreset { rows: ReasoningRow[]; preset: string; pattern: string; levels: string[]; balanced: string }
let presets: Promise<ReasoningPreset[]> | undefined;
export function fetchReasoningPresets() {
  return presets ??= apiClient.get<ReasoningPreset[]>('/api/models/reasoning-presets')
    .then(response => response.data).catch(error => { presets = undefined; throw error; });
}

export interface ModelInstanceItem {
  media?: import('@/components/models/media').Media;
  id: string;
  groupId: string;
  mainId: string;
  providerId: string;
  providerName: string;
  providerCode: string;
  providerType: string;
  orgId: string;
  displayName: string;
  modelName: string;
  baseUrl: string;
  apiVersion: string;
  apiKeyMasked: string;
  apiSecretMasked: string;
  capabilities: string[];
  runtimeKind: ImageRuntimeKind | '';
  imageSettings: ImageModelSettings;
  reasoning?: ReasoningChoice | null;
  maxContextTokens: number;
  status: ModelStatus;
  healthStatus: HealthStatus;
  lastError: string;
  isDefault: boolean;
  priority: number;
  updatedAt: string;
  pricing: ModelPricing | null;
}

export interface ModelInstancePayload {
  media?: import('@/components/models/media').Media;
  providerId: string;
  groupId?: string;
  orgId: string;
  displayName: string;
  modelName: string;
  baseUrl: string;
  apiVersion: string;
  apiKey: string;
  apiSecret?: string;
  capabilities: string[];
  runtimeKind?: ImageRuntimeKind | '';
  imageSettings?: ImageModelSettings;
  reasoning?: ReasoningChoice | null;
  maxContextTokens?: number;
  status: ModelStatus;
  isDefault: boolean;
  priority?: number;
  pricing?: ModelPricing | null;
}

export interface ModelGroupItem {
  id: string;
  name: string;
  providerId: string;
  baseUrl: string;
  apiVersion: string;
  apiKeyMasked: string;
  status: ModelStatus;
}

export interface ModelGroupPayload {
  name: string;
  providerId: string;
  baseUrl: string;
  apiVersion: string;
  apiKey: string;
  status: ModelStatus;
}

export async function fetchModelGroups() {
  const { data } = await apiClient.get<ModelGroupItem[]>('/api/models/groups');
  return data;
}

export async function createModelGroup(payload: ModelGroupPayload) {
  const { data } = await apiClient.post<ModelGroupItem>('/api/models/groups', payload);
  return data;
}

export async function updateModelGroup(id: string, payload: ModelGroupPayload) {
  const { data } = await apiClient.put<ModelGroupItem>(`/api/models/groups/${id}`, payload);
  return data;
}

export async function deleteModelGroup(id: string) {
  await apiClient.delete(`/api/models/groups/${id}`);
}

export async function fetchModelProviders() {
  const { data } = await apiClient.get<ModelProviderItem[]>('/api/models/providers');
  return data;
}

export async function fetchModelInstances() {
  const { data } = await apiClient.get<ModelInstanceItem[]>('/api/models/instances');
  return data;
}

export async function createModelInstance(payload: ModelInstancePayload) {
  const { data } = await apiClient.post<ModelInstanceItem>('/api/models/instances', payload);
  return data;
}

export async function updateModelInstance(id: string, payload: ModelInstancePayload) {
  const { data } = await apiClient.put<ModelInstanceItem>(`/api/models/instances/${id}`, payload);
  return data;
}

export async function deleteModelInstance(id: string) {
  const { data } = await apiClient.delete<{ success: boolean }>(`/api/models/instances/${id}`);
  return data;
}

export async function setDefaultModelInstance(id: string, reasoning?: ReasoningChoice | null) {
  const { data } = await apiClient.post<{ success: boolean }>(`/api/models/instances/${id}/default`, { reasoning });
  return data;
}

export async function testModelInstance(id: string) {
  const { data } = await apiClient.post<{ success: boolean; status: string; message: string }>(
    `/api/models/instances/${id}/test`,
  );
  return data;
}

export async function testModelVision(id: string): Promise<boolean> {
  const { data } = await apiClient.post<{ supported: boolean }>(`/api/models/instances/${id}/test-vision`);
  return data.supported === true;
}

export async function enableModelVision(id: string): Promise<void> {
  await apiClient.post(`/api/models/instances/${id}/enable-vision`);
}

export async function testImageModelInstance(id: string, prompt: string) {
  const { data } = await apiClient.post<{
    success: boolean;
    status: string;
    message: string;
    imageUrl?: string;
    providerType?: string;
    runtimeKind?: string;
  }>(`/api/models/instances/${id}/test-image`, { prompt }, { timeout: IMAGE_MODEL_TEST_TIMEOUT_MS });
  return data;
}

export async function testKnowledgeModelInstance(id: string, capability: 'embedding' | 'rerank') {
  const { data } = await apiClient.post<{
    success: boolean;
    status: string;
    message: string;
    capability: 'embedding' | 'rerank';
    dimension?: number;
  }>(`/api/models/instances/${id}/test-knowledge`, { capability });
  return data;
}

export async function streamModelInstanceTest(
  id: string,
  prompt: string,
  onEvent: (event: { type: string; content?: string; message?: string }) => void,
  reasoning?: ReasoningChoice | null,
) {
  const authStore = useAuthStore();
  const baseURL = import.meta.env.VITE_ADMIN_API_BASE_URL || '/admin-api';
  const response = await fetch(`${baseURL}/api/models/instances/${id}/test/stream`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${authStore.token}`,
      'Content-Type': 'application/json',
      'Accept-Language': useLocale().locale.value,
    },
    body: JSON.stringify({ prompt, reasoning }),
  });
  if (response.status === 401) {
    expireAdminSession();
    throw new Error(t('models.sessionExpired'));
  }
  if (!response.ok || !response.body) {
    const text = await response.text();
    throw new Error(text || `HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const line = part
        .split('\n')
        .find((item) => item.startsWith('data:'));
      if (!line) {
        continue;
      }
      onEvent(JSON.parse(line.slice(5).trim()));
    }
  }
}
