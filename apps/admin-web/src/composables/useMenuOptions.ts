import { allowed } from '@/access/session';
import type { MenuOption } from 'naive-ui';
import { NIcon } from 'naive-ui';
import type { RouteRecordRaw } from 'vue-router';
import { computed, h, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { OrganizationUsersIcon } from '@/icons/OrganizationUsersIcon';
import { KnowledgeDocumentsIcon } from '@/icons/KnowledgeDocumentsIcon';
import { Analytics, LinkOutline, ServerOutline, SparklesOutline } from '@vicons/ionicons5';
import { appRoutes } from '@/router/routes';
import { useLocale, translateSourceText } from '@/composables/i18n';
import adminProductUiExtension from '@movo-admin-product-extension';
import { useAuthStore } from '@/stores/auth';
import type { AdminProductMenuGroup } from '@/product/contracts';

const builtInGroups: AdminProductMenuGroup[] = [
  { key: 'capabilities', label: 'nav.group.capabilities', icon: SparklesOutline, order: 20 },
  { key: 'knowledge', label: 'nav.group.knowledge', icon: KnowledgeDocumentsIcon, order: 30 },
  { key: 'analytics', label: 'nav.group.analytics', icon: Analytics, order: 40 },
  { key: 'organizations', label: 'legacy.organizations_users', icon: OrganizationUsersIcon, order: 50 },
  { key: 'integrations', label: 'nav.group.integrations', icon: LinkOutline, order: 60 },
  { key: 'operations', label: 'nav.group.operations', icon: ServerOutline, order: 80 },
];

interface ResolvedRouteEntry {
  path: string;
  title: string;
  icon: unknown;
  groupKey: string;
  order: number;
}

interface BuiltMenuState {
  options: MenuOption[];
  routeToGroupKey: Map<string, string>;
}

function renderMenuIcon(icon: unknown) {
  if (typeof icon === 'string') {
    return h('span', { class: 'menu-symbol', 'aria-hidden': 'true' }, icon);
  }
  if (icon) {
    return h(NIcon, { class: 'menu-symbol' }, { default: () => h(icon as any) });
  }
  return null;
}

function resolveActiveMenuPath(path: string): string {
  if (path.startsWith('/settings/')) return '/settings';
  if (path.startsWith('/skills/')) return '/skills';
  if (path.startsWith('/tools/')) return '/tools';
  if (path.startsWith('/knowledge/documents/')) return '/knowledge/documents';
  if (path.startsWith('/automation/')) return '/automation';
  return path;
}

function buildMenuState(): BuiltMenuState {
  const canOperate = useAuthStore().profile?.groupCode === 'system_admin';
  const root = appRoutes.find((route) => route.path === '/');
  const children = (root?.children ?? []) as RouteRecordRaw[];
  const overrides = adminProductUiExtension.menuRouteOverrides ?? {};

  const visibleRoutes: ResolvedRouteEntry[] = children
    .filter((route) => !route.meta?.hideInMenu && allowed(route.path) && route.path && (!route.meta?.systemOperatorOnly || canOperate))
    .map((route, idx) => {
      const path = route.path as string;
      const ov = overrides[path];
      const rawGroup = ov?.menuGroup ?? (typeof route.meta?.menuGroup === 'string' ? route.meta.menuGroup : '');
      const rawOrder = ov?.menuOrder ?? (typeof route.meta?.menuOrder === 'number' ? route.meta.menuOrder : 100 + idx);
      return {
        path,
        title: translateSourceText((route.meta?.title as string) || path),
        icon: route.meta?.icon,
        groupKey: rawGroup,
        order: rawOrder,
      };
    });

  const groupDefs = [...builtInGroups, ...(adminProductUiExtension.menuGroups ?? [])];
  const groupDefMap = new Map<string, AdminProductMenuGroup>();
  for (const g of groupDefs) {
    groupDefMap.set(g.key, g);
  }

  const bucketed = new Map<string, ResolvedRouteEntry[]>();
  const standalone: Array<{ order: number; option: MenuOption }> = [];

  for (const item of visibleRoutes) {
    if (item.groupKey && groupDefMap.has(item.groupKey)) {
      const list = bucketed.get(item.groupKey) ?? [];
      list.push(item);
      bucketed.set(item.groupKey, list);
      continue;
    }
    standalone.push({
      order: item.order,
      option: {
        key: item.path,
        label: item.title,
        icon: () => renderMenuIcon(item.icon),
      },
    });
  }

  const topEntries: Array<{ order: number; option: MenuOption }> = [...standalone];
  const routeToGroupKey = new Map<string, string>();

  for (const [gKey, items] of bucketed.entries()) {
    if (!items.length) continue;
    items.sort((a, b) => a.order - b.order);
    const def = groupDefMap.get(gKey)!;
    const gOrder = typeof def.order === 'number' ? def.order : 75;

    if (items.length === 1) {
      const single = items[0];
      topEntries.push({
        order: gOrder,
        option: {
          key: single.path,
          label: single.title,
          icon: () => renderMenuIcon(single.icon || def.icon),
        },
      });
      continue;
    }

    const menuGroupKey = `/${gKey}-group`;
    for (const child of items) {
      routeToGroupKey.set(child.path, menuGroupKey);
    }
    topEntries.push({
      order: gOrder,
      option: {
        key: menuGroupKey,
        label: translateSourceText(def.label),
        icon: () => renderMenuIcon(def.icon),
        children: items.map((child) => ({
          key: child.path,
          label: child.title,
          icon: () => renderMenuIcon(child.icon),
        })),
      },
    });
  }

  topEntries.sort((a, b) => a.order - b.order);
  return {
    options: topEntries.map((entry) => entry.option),
    routeToGroupKey,
  };
}

export function useMenuOptions() {
  const route = useRoute();
  const router = useRouter();
  const { locale } = useLocale();

  const builtState = computed(() => {
    // eslint-disable-next-line no-unused-expressions
    locale.value;
    return buildMenuState();
  });

  const selectedKey = computed(() => resolveActiveMenuPath(route.path));
  const expandedKeys = ref<string[]>([]);

  watch(
    [selectedKey, builtState],
    ([activePath, state]) => {
      const groupKey = state.routeToGroupKey.get(activePath);
      if (groupKey && !expandedKeys.value.includes(groupKey)) {
        expandedKeys.value = [...expandedKeys.value, groupKey];
      }
    },
    { immediate: true },
  );

  return {
    menuOptions: computed(() => builtState.value.options),
    selectedKey,
    expandedKeys,
    handleUpdate: (key: string) => {
      router.push(key);
    },
    handleExpandedKeysUpdate: (keys: string[]) => {
      expandedKeys.value = keys;
    },
  };
}
