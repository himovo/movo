<script setup lang="ts">
import { displayName as productName } from '../product/displayName'
import { vRailHints } from './sidebar/railHints'
import { computed, ref } from 'vue'
import { t, useLocale } from '../composables/i18n'
import { desktopChromeMessages } from '../locales/desktopChromeMessages'

const props = defineProps<{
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

const storageKey = 'movo.web.sidebar.collapsed'
const { locale } = useLocale()
const web = computed(() => !props.desktop && !props.mobile)
const preference = ref(false)
if (web.value) {
  try { preference.value = localStorage.getItem(storageKey) === '1' } catch { /* Storage is optional. */ }
}
const collapsed = computed(() => web.value && preference.value)
const toggleLabel = computed(() => desktopChromeMessages[collapsed.value ? 'showSidebar' : 'hideSidebar'][locale.value])
function toggleSidebar() {
  preference.value = !preference.value
  try { localStorage.setItem(storageKey, preference.value ? '1' : '0') } catch { /* Keep in-memory state. */ }
}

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
    v-rail-hints="collapsed"
    class="app-sidebar w-[260px] bg-[#f8fafc] flex flex-col border-r border-slate-200/85 shadow-[1px_0_0_rgba(15,23,42,0.02)]"
    :class="{ 'is-mobile-drawer-open': mobile && mobileDrawerOpen, 'web-rail': collapsed }"
  >
    <div v-if="!desktop" class="sidebar-brand flex h-14 items-center justify-between gap-2.5 px-4" :aria-label="productName">
      <div class="flex min-w-0 items-center gap-2.5">
        <img :title="collapsed ? productName : undefined" src="/movo-logo.png" :alt="collapsed ? productName : ''" class="h-8 object-contain" :class="collapsed ? 'w-8' : 'w-10'" />
        <span v-show="!collapsed" class="truncate text-[15px] font-extrabold tracking-[0.14em] text-slate-800">{{ productName }}</span>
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
      <button
        v-else
        type="button"
        class="sidebar-quick-icon-btn flex h-9 w-9 items-center justify-center rounded-[10px]"
        :title="toggleLabel"
        :aria-label="toggleLabel"
        :aria-expanded="!collapsed"
        aria-controls="web-sidebar-navigation"
        @click="toggleSidebar"
      >
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M9 4v16" />
          <path :d="collapsed ? 'M14 9l3 3-3 3' : 'M17 9l-3 3 3 3'" />
        </svg>
      </button>
    </div>

    <div class="sidebar-quick-actions flex items-center gap-1.5 px-2.5 pb-2 pt-2">
      <button
        v-for="item in items.filter(action => action.icon === 'plus')"
        :key="item.label"
        type="button"
        :aria-label="item.label"
        :title="collapsed ? item.label : undefined"
        class="sidebar-new-chat-btn group flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] font-medium transition-all active:scale-[0.98]"
        @click="emit('action', item.icon)"
      >
        <span class="sidebar-new-chat-icon flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition-colors">
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-7-7v14"/></svg>
        </span>
        <span v-show="!collapsed" class="truncate">{{ item.label }}</span>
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

    <div id="web-sidebar-navigation" class="sidebar-navigation">
      <slot name="history" />
    </div>
    <div class="sidebar-resources">
      <slot name="features" :compact="collapsed" />
    </div>

    <div :class="desktop ? 'desktop-account-menu-host' : 'p-3 border-t border-slate-200/80 bg-white/60'" data-user-menu>
      <button
        v-if="collapsed"
        type="button"
        class="flex h-9 w-9 items-center justify-center rounded-xl hover:bg-slate-200/60"
        :title="loggedIn ? displayName : t('app.sidebar.login_register')"
        :aria-label="loggedIn ? displayName : t('app.sidebar.login_register')"
        @click.stop="loggedIn ? emit('account') : emit('login')"
      >
        <span class="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-xs font-bold text-white">
          <img v-if="loggedIn && avatarUrl" :src="avatarUrl" alt="" class="h-full w-full object-cover" @error="emit('avatar-error', $event)" />
          <span v-else>{{ loggedIn ? avatarText : '?' }}</span>
        </span>
      </button>
      <div
        v-else-if="!desktop && mobile && loggedIn"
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
.sidebar-navigation, .sidebar-resources { display: contents; }
.web-rail .sidebar-resources {
  display: block;
  margin-top: auto;
  min-height: 0;
  overflow: auto;
  scrollbar-width: none;
}
.web-rail > [data-user-menu] { flex: none; display: flex; justify-content: center; padding: 10px 0; }
.web-rail > .sidebar-brand, .web-rail .sidebar-quick-actions { flex-shrink: 0; }
.web-rail .sidebar-navigation { display: none; }
.app-sidebar.web-rail { width: 52px; flex: 0 0 52px; }
.web-rail > .sidebar-brand { height: auto; flex-direction: column; gap: 8px; padding: 12px 0 0; }
.web-rail .sidebar-quick-actions { flex-direction: column; padding-inline: 0; }
.web-rail .sidebar-new-chat-btn { flex: none; width: 36px; justify-content: center; padding: 0; }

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
