import { ref } from 'vue'
import { apiClient } from '@/api/client'
import { useAuthStore } from '@/stores/auth'
import { pinia } from '@/stores/pinia'
import product from '@movo-admin-product-extension'

interface Access {
  departments?: string[]
  maintain?: string[]
  full: boolean
  allOrg?: boolean
  permissions: string[]
  actions?: Record<string, Record<string, string[]>>
}
const active = ref<Access>({ full: false, permissions: [] })
let current = ''
export async function refreshAccess(page: string) {
  const token = useAuthStore(pinia).token
  if (token !== current) active.value = { full: false, permissions: [] }
  const { data } = await apiClient.get<Access>('/api/auth/permissions', { params: { page } })
  if (token === useAuthStore(pinia).token) {
    active.value = data
    current = token
  }
}
export function can(module: string, action = 'view', id?: string) {
  const { full, permissions, actions } = active.value
  if (full) return true
  const key = module === 'directory' ? 'knowledge/documents' : module === 'instances' ? 'models' : module
  if (!permissions.includes(key + '.' + action)) return false
  if (module === 'organizations/users' && action !== 'view' && id && active.value.maintain)
    return active.value.maintain.includes(id)
  if (!id || !actions?.[module]) return true
  return !!actions[module][id]?.includes(action)
}
export function canDepartment(action: string, id?: string) {
  const scope = active.value.departments
  return can('organizations/users', action) && (!scope || (!!id && scope.includes(id)))
}
export const unrestricted = () => active.value.full
export const canGrantAllEmployees = () => active.value.full || !!active.value.allOrg
export function accessLink(kind: string, id: string) {
  return !!(kind && id && product.managementDrawer && active.value.full)
}
export function settingsTarget() {
  if (active.value.full || can('settings/general')) return ''
  const first = active.value.permissions.find((p) => p.startsWith('settings/') && p.endsWith('.view'))
  return first ? '/' + first.slice(0, -5) : ''
}
export function allowed(path: string) {
  if (path === '/profile' || active.value.full) return true
  if (path === '/settings') return active.value.permissions.some((p) => p.startsWith('settings/'))
  if (path === '/tools/new' || path === '/automation/new') return can(path.split('/')[1], 'create')
  if (path.startsWith('/tools/')) return can('tools', 'edit', path.split('/')[2])
  if (path.startsWith('/skills/')) return can('skills', 'view', path.split('/')[2])
  if (path.startsWith('/knowledge/documents/')) return can('knowledge/documents')
  if (path.startsWith('/automation/')) return can('automation', 'edit', path.split('/')[2])
  return can(path.slice(1).replace('shortcuts/default', 'shortcuts'))
}
