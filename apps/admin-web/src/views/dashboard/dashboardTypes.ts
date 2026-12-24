import type {
  AdaptiveTimeSeries,
  DailyTrendPoint,
  TrendTotals,
  ModelAnalyticsItem,
  SkillAnalyticsItem,
  ToolAnalyticsItem,
  UsageWindowSummary,
} from '@/api/capability-analytics';

export type HealthStatus = 'healthy' | 'warning' | 'critical';
export type AlertSeverity = 'critical' | 'warning' | 'notice';

export interface DashboardGradedAlert {
  id: string;
  severity: AlertSeverity;
  code: string;
  count: number;
  route: string;
}

export interface DashboardResourceCard {
  key: 'users' | 'knowledgeDocs' | 'wikiGraph' | 'skills' | 'plugins' | 'tools' | 'models';
  total: number;
  sub: number;
  recent7d: number;
  route: string;
}

export interface DashboardAuditItem {
  id: string;
  category: string;
  module: string;
  action: string;
  actor: string;
  target: string;
  result: string;
  occurredAt: string;
}

export interface DashboardFailureRankItem {
  name: string;
  kind: string;
  calls: number;
  failedCalls: number;
  successRate: number | null;
}

export interface DashboardRankings {
  skills: SkillAnalyticsItem[];
  tools: ToolAnalyticsItem[];
  models: ModelAnalyticsItem[];
  failures: DashboardFailureRankItem[];
}

export interface DashboardRuntimeSlot {
  sandboxEnabled: boolean;
  sandboxHealthy: boolean;
  sandboxRunning: number;
  sandboxCapacity: number;
  activeBackgroundJobs: number;
}

export interface DashboardWorkbenchInsights {
  periodDays: number;
  windowSummary: UsageWindowSummary;
  trend: DailyTrendPoint[];
  trendTotals?: TrendTotals;
  timeSeries?: AdaptiveTimeSeries;
  alerts: DashboardGradedAlert[];
  alertCounts: {
    total: number;
    critical: number;
    warning: number;
    notice: number;
  };
  resources: DashboardResourceCard[];
  recentOperations: DashboardAuditItem[];
  rankings: DashboardRankings;
  runtimeSlot: DashboardRuntimeSlot;
}

export interface DashboardBillingInfo {
  orgName: string;
  edition: 'community' | 'cloud';
  tier: string;
  billingEnabled: boolean;
  currentMembersCount: number;
  userLimit: number | null;
  totalPoints: number;
  usedPoints: number;
  remainingPoints: number;
  isOwnModel: boolean;
}

export interface DashboardOverviewResponse {
  billing: DashboardBillingInfo;
  health: { status: HealthStatus; warnings: string[] };
  assets: {
    users: { total: number; disabled: number; departments: number };
    models: { total: number; active: number; failedHealth: number };
    skills: { total: number; enabled: number; workflow: number; writingStyle: number };
    tools: { total: number; active: number; mcp: number; failed: number; untested: number };
  };
  insights?: DashboardWorkbenchInsights;
}
