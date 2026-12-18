<script setup lang="ts">
import { t } from '../composables/i18n'

defineProps<{
  desktop: boolean
  mobile?: boolean
  mobileDrawerOpen?: boolean
  hideMobileLogout?: boolean
  items: { icon: string; label: string }[]
  searchOpen: boolean
  loggedIn: boolean
  avatarUrl: string
  avatarText: string
  displayName: string
  accountTierLabel: string
}>()

const emit = defineEmits<{
  (event: 'action', icon: string): void
  (event: 'account'): void
  (event: 'login'): void
  (event: 'logout'): void
  (event: 'close-mobile-drawer'): void
  (event: 'avatar-error', value: Event): void
}>()
</script>

<template>
  <aside
    class="app-sidebar w-[260px] bg-[#f8fafc] flex flex-col border-r border-slate-200/85 shadow-[1px_0_0_rgba(15,23,42,0.02)]"
    :class="{ 'is-mobile-drawer-open': mobile && mobileDrawerOpen }"
  >
    <div v-if="!desktop" class="flex h-14 items-center justify-between gap-2.5 px-4" aria-label="MOVO">
      <div class="flex items-center gap-2.5">
        <img src="/movo-logo.png" alt="" class="h-8 w-10 object-contain" />
        <span class="text-[15px] font-extrabold tracking-[0.14em] text-slate-800">MOVO</span>
      </div>
      <button
        v-if="mobile"
        type="button"
        class="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 active:bg-slate-200/70"
        :aria-label="t('ui.close')"
        @click="emit('close-mobile-drawer')"
      >
        <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>

    <div class="sidebar-quick-actions flex items-center gap-1.5 px-2.5 pb-2 pt-2">
      <button
        v-for="item in items.filter(action => action.icon === 'plus')"
        :key="item.label"
        type="button"
        class="sidebar-new-chat-btn group flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] font-medium transition-all active:scale-[0.98]"
        @click="emit('action', item.icon)"
      >
        <span class="sidebar-new-chat-icon flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition-colors">
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-7-7v14"/></svg>
        </span>
        <span class="truncate">{{ item.label }}</span>
      </button>

      <button
        v-for="item in items.filter(action => action.icon !== 'plus')"
        :key="item.label"
        type="button"
        class="sidebar-quick-icon-btn flex h-9 w-8 shrink-0 items-center justify-center rounded-[10px] transition-all active:scale-95"
        :class="item.icon === 'search' && searchOpen ? 'is-active' : ''"
        :title="item.label"
        :aria-label="item.label"
        @click="emit('action', item.icon)"
      >
        <svg v-if="item.icon === 'clock'" xmlns="http://www.w3.org/2000/svg" width="16.5" height="16.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        <svg v-else-if="item.icon === 'search'" xmlns="http://www.w3.org/2000/svg" width="16.5" height="16.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
      </button>
      <slot name="quick-actions" />
    </div>

    <slot name="history" />
    <slot name="features" />

    <div :class="desktop ? 'desktop-account-menu-host' : 'p-3 border-t border-slate-200/80 bg-white/60'" data-user-menu>
      <div
        v-if="!desktop && mobile && loggedIn"
        class="flex items-center gap-2.5 p-2 rounded-xl"
      >
        <div class="w-8 h-8 rounded-lg overflow-hidden bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-xs font-bold shadow-sm shrink-0">
          <img v-if="avatarUrl" :src="avatarUrl" alt="" class="w-full h-full object-cover" @error="emit('avatar-error', $event)" />
          <span v-else>{{ avatarText }}</span>
        </div>
        <div class="flex-1 min-w-0">
          <div class="text-xs font-semibold text-gray-900 truncate">{{ displayName }}</div>
        </div>
        <button
          v-if="!hideMobileLogout"
          type="button"
          class="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 active:bg-red-100"
          @click.stop="emit('logout')"
        >
          {{ t('app.account.logout') }}
        </button>
      </div>
      <div
        v-else-if="!desktop && loggedIn"
        class="flex items-center gap-3 p-2 rounded-xl hover:bg-slate-200/60 cursor-pointer transition-colors"
        @click.stop="emit('account')"
      >
        <div class="w-8 h-8 rounded-lg overflow-hidden bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-xs font-bold shadow-sm">
          <img v-if="avatarUrl" :src="avatarUrl" alt="" class="w-full h-full object-cover" @error="emit('avatar-error', $event)" />
          <span v-else>{{ avatarText }}</span>
        </div>
        <div class="flex-1 min-w-0">
          <div class="text-xs font-semibold text-gray-900 truncate">{{ displayName }}</div>
        </div>
        <svg class="w-3.5 h-3.5 text-gray-400 shrink-0" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
      </div>
      <div v-else-if="!desktop && (!mobile || !hideMobileLogout)" class="flex items-center gap-3 p-2 rounded-xl hover:bg-slate-200/60 cursor-pointer transition-colors" @click="emit('login')">
        <div class="w-8 h-8 rounded-lg bg-gray-200 flex items-center justify-center text-gray-400 font-bold border border-gray-300 border-dashed">?</div>
        <div class="text-sm font-semibold text-gray-700">{{ t('app.sidebar.login_register') }}</div>
      </div>
      <slot v-if="!mobile" name="account-menu" />
    </div>
  </aside>
</template>

<style scoped>
.sidebar-new-chat-btn {
  border: 1px solid rgba(203, 213, 225, 0.85);
  background: #ffffff;
  color: #1e293b;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}

.sidebar-new-chat-btn:hover {
  border-color: #93c5fd;
  background: #f8fbff;
  color: #1d4ed8;
  box-shadow: 0 2px 5px rgba(37, 99, 235, 0.08);
}

.sidebar-new-chat-icon {
  background: #eff6ff;
  color: #2563eb;
}

.sidebar-new-chat-btn:hover .sidebar-new-chat-icon {
  background: #dbeafe;
  color: #1d4ed8;
}

.sidebar-quick-icon-btn {
  border: 1px solid transparent;
  background: transparent;
  color: #64748b;
}

.sidebar-quick-icon-btn:hover {
  background: rgba(226, 232, 240, 0.65);
  color: #1e293b;
}

.sidebar-quick-icon-btn.is-active {
  border-color: #bfdbfe;
  background: #ffffff;
  color: #2563eb;
  box-shadow: 0 1px 2px rgba(37, 99, 235, 0.08);
}

.sidebar-quick-actions :deep(.enterprise-inbox-icon-btn) {
  width: 32px;
  height: 36px;
  border-radius: 10px;
}

:global(html.theme-dark .sidebar-new-chat-btn) {
  border-color: #29384f;
  background: #152033;
  color: #e2e8f0;
  box-shadow: 0 1px 2px rgba(2, 6, 23, 0.35);
}

:global(html.theme-dark .sidebar-new-chat-btn:hover) {
  border-color: #3b6094;
  background: #1b2a42;
  color: #bfdbfe;
}

:global(html.theme-dark .sidebar-new-chat-icon) {
  background: rgba(37, 99, 235, 0.22);
  color: #60a5fa;
}

:global(html.theme-dark .sidebar-new-chat-btn:hover .sidebar-new-chat-icon) {
  background: rgba(59, 130, 246, 0.3);
  color: #93c5fd;
}

:global(html.theme-dark .sidebar-quick-icon-btn) {
  color: #94a3b8;
}

:global(html.theme-dark .sidebar-quick-icon-btn:hover) {
  background: rgba(37, 48, 68, 0.75);
  color: #f1f5f9;
}

:global(html.theme-dark .sidebar-quick-icon-btn.is-active) {
  border-color: #3b6094;
  background: #1b2e4b;
  color: #93c5fd;
}
</style>
