import { apiClient } from '@/api/client';

export interface ExecutionCounts {
  tasks?: number;
  failedTasks?: number;
  cancelledTasks?: number;
  taskSuccessRate?: number | null;
}

export type TrendTotals = Record<number, ExecutionCounts & { activeUsers: number; sessions: number }>;

export interface UsageWindowSummary extends ExecutionCounts {
  taskSuccessRateDeltaPp?: number | null;
  windowStart?: string;
  windowEnd?: string;
  calls: number;
  callsDeltaPct: number | null;
  sessions?: number;
  sessionsDeltaPct?: number | null;
  failedCalls: number;
  totalTokens: number;
  tokensDeltaPct: number | null;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheHitRate: number | null;
  cacheCoverage?: number | null;
  coveredPromptTokens?: number;
  activeUsers: number;
  usersDeltaPct: number | null;
  activeDepartments: number;
  successRate: number | null;
  successRateDeltaPp?: number | null;
  avgDurationMs: number;
  costsByCurrency?: Record<'CNY' | 'USD', number>;
  pricedCallsByCurrency?: Record<'CNY' | 'USD', number>;
  unpricedCalls?: number;
  lastCalledAt: string | null;
}

export interface DailyTrendPoint extends ExecutionCounts {
  date: string;
  bucketStart?: string;
  bucketEnd?: string;
  calls: number;
  sessions?: number;
  failedCalls: number;
  successRate?: number | null;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  capabilityCalls?: number;
  activeUsers: number;
}

export type TimeSeriesGranularity = 'hour' | 'day' | 'month';

export interface AdaptiveTimeSeries {
  granularity: TimeSeriesGranularity;
  windowStart: string;
  windowEnd: string;
  points: DailyTrendPoint[];
}

export interface UsageBreakdownItem {
  key: string;
  calls: number;
  totalTokens: number;
  tokenShare: number;
}

export interface ModelAnalyticsItem {
  modelId: string;
  modelName: string;
  modality: string;
  healthStatus?: string;
  calls: number;
  failedCalls: number;
  successRate: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheHitRate: number | null;
  cacheCoverage?: number | null;
  coveredPromptTokens?: number;
  avgDurationMs: number;
  tokenShare: number;
  costsByCurrency?: Record<'CNY' | 'USD', number>;
  pricedCallsByCurrency?: Record<'CNY' | 'USD', number>;
  unpricedCalls?: number;
}

export interface SkillAnalyticsItem {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  calls: number;
  failedCalls: number;
  successRate: number | null;
  uniqueUsers: number;
}

export interface ToolAnalyticsItem {
  name: string;
  serverName: string;
  kind: string;
  healthStatus: string;
  calls: number;
  failedCalls: number;
  successRate: number | null;
  avgDurationMs: number;
}

export interface PluginAnalyticsItem {
  name: string;
  version: string;
  enabled: boolean;
  toolCount: number;
  calls: number;
  failedCalls: number;
  successRate: number | null;
  uniqueUsers: number;
}

export interface KnowledgeAnalyticsSummary {
  documents: {
    total: number;
    organization: number;
    personal: number;
    indexed: number;
    processing: number;
    failed: number;
  };
  retrievalCalls: number;
  indexTokens: number;
  wiki: {
    activePages: number;
    readyDocs: number;
    runningJobs: number;
    failedJobs: number;
    questionHits: number;
    views: number;
    generationCalls: number;
    generationTokens: number;
  };
  graph: {
    readyDocs: number;
    runningJobs: number;
    failedJobs: number;
    nodes: number;
    facts: number;
    questionHits: number;
    views: number;
    generationCalls: number;
    generationTokens: number;
  };
}

export interface SandboxAnalyticsSummary {
  enabled: boolean;
  healthy: boolean;
  running: number;
  pending: number;
  capacity: number;
  taskCapacity: number;
  residentContainers: number;
  pluginRuntimes: number;
  cleanReady: number;
  cleanHits: number;
  cleanMisses: number;
  skillBuilds: number;
  skillFailed: number;
  executionCalls: number;
  failedCalls: number;
  successRate: number | null;
}

export interface CommunityDepartmentUsageItem {
  departmentId: string;
  departmentName: string;
  isUnassigned: boolean;
  memberCount: number;
  activeUsers: number;
  penetrationRate: number | null;
  sessions: number;
  tasks: number;
  calls: number;
  totalTokens: number;
  tokenShare: number;
}

export interface CommunityTopUserItem {
  userId: string;
  name: string;
  departmentName: string;
  isUnassigned: boolean;
  sessions: number;
  tasks: number;
  calls: number;
  totalTokens: number;
  tokenShare: number;
}

export interface CommunityAdoptionSummary {
  totalUsers: number;
  enabledUsers: number;
  activeUsers: number;
  directoryActiveUsers: number;
  inactiveUsers: number;
  penetrationRate: number | null;
  totalDepartments: number;
  activeDepartments: number;
  departments: CommunityDepartmentUsageItem[];
  topUsers: CommunityTopUserItem[];
  backgroundUsage: {
    calls: number;
    totalTokens: number;
    tokenShare: number;
  };
}

export interface CommunityClientDistItem {
  key: string;
  sessions: number;
  users: number;
  sharePct: number;
}

export interface CommunityClientsSummary {
  totalChannelSessions: number;
  channels: CommunityClientDistItem[];
  loginChannels?: CommunityClientDistItem[];
  operatingSystems: CommunityClientDistItem[];
  osTelemetry: {
    identifiedActiveUsers?: number;
    activeUsers?: number;
    totalLoginSessions: number;
    recordedSessions: number;
    unrecordedSessions: number;
    coveragePct: number | null;
  };
}

export interface MediaUsageItem {
  modelId: string;
  model: string;
  kind: 'image' | 'video';
  resolution?: string | null;
  count: number;
  inputs: number;
  outputs: number | null;
  unit?: string;
  currency?: string | null;
  cost?: number;
  unpriced?: number;
}

export interface CapabilityAnalyticsResponse {
  mediaUsage?: MediaUsageItem[] | null;
  periodDays: number;
  permissions: { cost: boolean };
  summary: UsageWindowSummary;
  trend: DailyTrendPoint[];
  timeSeries?: AdaptiveTimeSeries;
  usageBreakdown: UsageBreakdownItem[];
  modalities: Array<{ modality: string; calls: number; totalTokens: number; models: number }>;
  models: ModelAnalyticsItem[];
  adoption?: CommunityAdoptionSummary;
  clients?: CommunityClientsSummary;
  skills: {
    total: number;
    enabled: number;
    workflow: number;
    writingStyle: number;
    invocations: number;
    activeCount: number;
    items: SkillAnalyticsItem[];
  };
  tools: {
    configuredTotal: number;
    active: number;
    mcpServers: number;
    failedHealth: number;
    untested: number;
    invocations: number;
    items: ToolAnalyticsItem[];
  };
  plugins: {
    installedTotal: number;
    enabled: number;
    invocations: number;
    items: PluginAnalyticsItem[];
  };
  knowledge: KnowledgeAnalyticsSummary;
  sandbox: SandboxAnalyticsSummary;
}

export async function fetchCapabilityAnalytics(days: 1 | 7 | 30 | 365 = 7): Promise<CapabilityAnalyticsResponse> {
  const { data } = await apiClient.get<CapabilityAnalyticsResponse>('/api/analytics/capabilities', {
    params: { days },
    timeout: 15000,
  });
  return data;
}
