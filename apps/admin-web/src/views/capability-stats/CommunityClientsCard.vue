<template>
  <n-card class="panel-card clients-card" :bordered="false">
    <template #header>
      <div class="panel-header">
        <span class="panel-title">
          <span class="sec-icon" aria-hidden="true"><n-icon :component="LaptopOutline" /></span>
          <span>{{ t('capStats.clients.title') }}</span>
        </span>
      </div>
    </template>

    <div class="client-sections">
      <section class="client-block">
        <div class="block-head">
          <span class="block-title">{{ t('stats.locations') }}</span>
        </div>

        <template v-if="clients.channels.length">
          <div class="stacked-track">
            <div
              v-for="ch in clients.channels"
              :key="ch.key"
              class="stack-seg"
              :class="`ch-${ch.key}`"
              :style="{ width: `${ch.sharePct}%` }"
            />
          </div>
          <div class="dist-list">
            <div v-for="ch in clients.channels" :key="ch.key" class="dist-row">
              <span class="dist-label">
                <i class="dot" :class="`ch-${ch.key}`" />
                {{ channelLabel(ch.key) }}
              </span>
              <span class="dist-meta">
                <small>{{ t('capStats.clients.sessionsUsers', { sessions: ch.sessions, users: ch.users }) }}</small>
                <strong>{{ ch.sharePct.toFixed(1) }}%</strong>
              </span>
            </div>
          </div>
        </template>
        <div v-else class="empty-inline">{{ t('capStats.clients.emptyChannels') }}</div>
      </section>

      <section v-if="clients.loginChannels?.length" class="client-block">
        <strong class="block-title">{{ t('stats.logins') }}</strong>
        <div v-for="ch in clients.loginChannels" :key="ch.key" class="dist-row">
          <span>{{ channelLabel(ch.key) }}</span>
          <span>{{ t('capStats.clients.sessionsUsers', { sessions: ch.sessions, users: ch.users }) }} · {{ ch.sharePct }}%</span>
        </div>
      </section>
      <section class="client-block">
        <div class="block-head">
          <span class="block-title">{{ t('capStats.clients.osTitle') }}</span>
          <span v-if="clients.osTelemetry.coveragePct !== null" class="cov-tag">
            {{ t('capStats.clients.osCoverage', { rate: `${clients.osTelemetry.coveragePct}%` }) }}
          </span>
        </div>

        <p class="telemetry-note">{{ t('stats.samples', {
          n: clients.osTelemetry.recordedSessions, total: clients.osTelemetry.totalLoginSessions,
          users: clients.osTelemetry.identifiedActiveUsers ?? '—', active: clients.osTelemetry.activeUsers ?? '—'
        }) }}</p>
        <template v-if="clients.operatingSystems.length">
          <div class="dist-list">
            <div v-for="osItem in clients.operatingSystems" :key="osItem.key" class="os-row">
              <div class="dist-row">
                <span class="dist-label">
                  <i class="dot" :class="`os-${osItem.key}`" />
                  {{ osLabel(osItem.key) }}
                </span>
                <span class="dist-meta">
                  <small>{{ t('capStats.clients.sessionsUsers', { sessions: osItem.sessions, users: osItem.users }) }}</small>
                  <strong>{{ osItem.sharePct.toFixed(1) }}%</strong>
                </span>
              </div>
              <div class="os-bar">
                <div class="os-fill" :class="`os-${osItem.key}`" :style="{ width: `${Math.max(4, osItem.sharePct)}%` }" />
              </div>
            </div>
          </div>
          <p v-if="clients.osTelemetry.unrecordedSessions > 0" class="telemetry-note">
            {{ t('capStats.clients.unrecordedHint', { count: clients.osTelemetry.unrecordedSessions }) }}
          </p>
        </template>

        <div v-else-if="clients.osTelemetry.unrecordedSessions > 0" class="unrecorded-banner">
          {{ t('capStats.clients.unrecordedHint', { count: clients.osTelemetry.unrecordedSessions }) }}
        </div>
        <div v-else class="empty-inline">{{ t('capStats.clients.emptyOs') }}</div>
      </section>
    </div>
  </n-card>
</template>

<script setup lang="ts">
import { LaptopOutline } from '@vicons/ionicons5';
import { t } from '@/composables/i18n';
import type { CommunityClientsSummary } from '@/api/capability-analytics';

defineProps<{
  clients: CommunityClientsSummary;
}>();

function channelLabel(key: string): string {
  const map: Record<string, () => string> = {
    unknown: () => t('stats.unknown'),
    server: () => t('stats.server'),
    web: () => t('capStats.clients.ch.web'),
    desktop: () => t('capStats.clients.ch.desktop'),
    mobile_web: () => t('capStats.clients.ch.mobile_web'),
    im_bot: () => t('capStats.clients.ch.im_bot'),
    remote_sandbox: () => t('capStats.clients.ch.remote_sandbox'),
  };
  return map[key] ? map[key]() : key;
}

function osLabel(key: string): string {
  const map: Record<string, () => string> = {
    Windows: () => t('capStats.clients.os.Windows'),
    macOS: () => t('capStats.clients.os.macOS'),
    Linux: () => t('capStats.clients.os.Linux'),
    iOS: () => t('capStats.clients.os.iOS'),
    Android: () => t('capStats.clients.os.Android'),
    HarmonyOS: () => t('capStats.clients.os.HarmonyOS'),
  };
  return map[key] ? map[key]() : key;
}
</script>

<style scoped>
.panel-card {
  height: 100%;
  border-radius: 12px;
  border: 1px solid #dfe7f3;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.panel-card :deep(.n-card-header) { padding: 12px 18px 8px; }
.panel-card :deep(.n-card__content) { padding: 0 18px 14px; }
.panel-title { color: #0f172a; font-size: 15px; font-weight: 700; display: inline-flex; align-items: center; gap: 7px; }
.sec-icon { width: 22px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; background: #eef4ff; color: #2563eb; }
.client-sections { display: flex; flex-direction: column; gap: 12px; }
.client-block {
  padding: 10px 12px; border-radius: 10px; border: 1px solid #e6edf7; background: #fafcff;
  display: flex; flex-direction: column; gap: 8px;
}
.block-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.block-title { color: #1e293b; font-size: 12.5px; font-weight: 700; }
.cov-tag {
  padding: 1px 7px; border-radius: 999px; background: #eef4ff; color: #2563eb;
  font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
}
.stacked-track {
  display: flex; height: 9px; border-radius: 999px; background: #e2e8f0; overflow: hidden; gap: 2px;
}
.stack-seg { height: 100%; }
.dist-list { display: flex; flex-direction: column; gap: 7px; }
.dist-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.dist-label { display: inline-flex; align-items: center; gap: 6px; color: #1e293b; font-weight: 600; }
.dist-meta { display: inline-flex; align-items: baseline; gap: 8px; font-variant-numeric: tabular-nums; }
.dist-meta small { color: #64748b; font-size: 11.5px; }
.dist-meta strong { color: #0f172a; font-weight: 700; min-width: 40px; text-align: right; }
.os-row { display: flex; flex-direction: column; gap: 3px; }
.os-bar { height: 5px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
.os-fill { height: 100%; border-radius: 999px; }
.dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; flex: 0 0 auto; }
.ch-web { background: #2563eb; }
.ch-desktop { background: #7c3aed; }
.ch-mobile_web { background: #0891b2; }
.ch-im_bot { background: #10b981; }
.ch-remote_sandbox { background: #f59e0b; }
.os-Windows { background: #2563eb; }
.os-macOS { background: #0f172a; }
.os-Linux { background: #d97706; }
.os-iOS { background: #0891b2; }
.os-Android, .os-HarmonyOS { background: #10b981; }
.telemetry-note, .unrecorded-banner {
  margin: 0; color: #64748b; font-size: 11.5px; line-height: 1.45;
}
.unrecorded-banner {
  padding: 8px 10px; border-radius: 8px; background: #f1f5f9;
}
.empty-inline { color: #94a3b8; font-size: 12px; padding: 8px 0; }
</style>
