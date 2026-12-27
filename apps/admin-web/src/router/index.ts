import { createRouter, createWebHistory } from 'vue-router';
import { allowed, refreshAccess, settingsTarget } from '@/access/session';
import { appRoutes } from './routes';
import { useAuthStore } from '@/stores/auth';
import { useSetupStore } from '@/stores/setup';
import { pinia } from '@/stores/pinia';

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: appRoutes,
});

router.beforeEach(async (to) => {
  const setupStore = useSetupStore(pinia);
  if (to.path !== '/invite/accept') {
    try {
      await setupStore.ensureStatus();
      if (!setupStore.completed && to.path !== '/setup') {
        return '/setup';
      }
      if (setupStore.completed && to.path === '/setup') {
        return '/login';
      }
    } catch {
      if (!setupStore.completed && to.path !== '/setup') return '/setup';
    }
  }
  const authStore = useAuthStore(pinia);
  if (to.meta.public) {
    return true;
  }
  await authStore.initializeSession();
  if (to.path === '/login') {
    if (authStore.isAuthenticated) {
      return '/dashboard';
    }
    return true;
  }
  if (!authStore.isAuthenticated) {
    return '/login';
  }
  try {
    await refreshAccess(to.path);
  } catch {
    authStore.clearSession();
    return '/login';
  }
  if (to.meta.systemOperatorOnly && authStore.profile?.groupCode !== 'system_admin') return '/profile';
  if (to.path === '/settings' && settingsTarget()) return settingsTarget();
  if (allowed(to.path)) return true;
  const routes = appRoutes.find(route => route.path === '/')?.children ?? [];
  return routes.find(r => r.path && !r.redirect && !r.meta?.hideInMenu && allowed(r.path))?.path || '/profile';
});
