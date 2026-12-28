import { computed, ref, provide, inject, type InjectionKey } from 'vue'
import { useMessage } from 'naive-ui'
import { apiClient } from '@/api/client'
import { t } from '@/composables/i18n'

export interface Tag { id: string; name: string; color?: string; skillIds: string[] }
export interface Catalog { revision: number; tags: Tag[]; editable: boolean }
const endpoint = '/api/skills/business-tags'
type Operation = 'create' | 'edit' | 'delete' | 'order' | 'assign' | 'members'
interface Change { ids?: string[]; skills?: string[]; name?: string; color?: string; add?: string[]; remove?: string[] }
const key: InjectionKey<ReturnType<typeof createState>> = Symbol('skill-tags')
export function useSkillTags() {
  const state = createState()
  provide(key, state)
  return state
}
export const useTagState = () => inject(key)!

function createState() {
  const message = useMessage()
  const managing = ref(false)
  const busy = ref(false)
  const filters = ref<string[]>([])
  const batch = ref(false)
  const selected = ref(new Set<string>())
  const draft = ref<string[]>([])
  const catalog = ref<Catalog>({ revision: 0, tags: [], editable: false })
  const options = computed(() => catalog.value.tags.map(tag => ({ label: tag.name, value: tag.id })))
  const index = computed(() => {
    const map = new Map<string, Tag[]>()
    for (const tag of catalog.value.tags) {
      for (const id of tag.skillIds) {
        if (!map.has(id)) map.set(id, [])
        map.get(id)!.push(tag)
      }
    }
    return map
  })
  let request = 0
  function apply(data: Catalog) {
    request++
    catalog.value = data
    const valid = new Set(data.tags.map(tag => tag.id))
    filters.value = filters.value.filter(id => valid.has(id))
  }
  async function loadTags() {
    const sequence = ++request
    try {
      const { data } = await apiClient.get<Catalog>(endpoint)
      if (sequence === request) apply(data)
    } catch {
      if (sequence !== request) return
      apply({ revision: 0, tags: [], editable: false })
      message.error(t('skillTags.error'))
    }
  }
  async function change(op: Operation, body: Change, revision = catalog.value.revision) {
    if (busy.value || !catalog.value.editable) return
    busy.value = true
    try {
      const { data } = await apiClient.put<Pick<Catalog,'revision'|'tags'>>(endpoint + '/' + op, { ...body, revision })
      const map = new Map(catalog.value.tags.map(tag => [tag.id, tag]))
      for (const tag of data.tags) map.set(tag.id, tag)
      if (op === 'delete') map.delete(body.ids![0])
      let tags = [...map.values()]
      if (op === 'order') tags = body.ids!.map(id => map.get(id)!)
      if (op === 'create') tags = [...data.tags, ...catalog.value.tags]
      apply({ tags, editable: true, revision: data.revision })
      if (op === 'create' && formRevision === revision) formRevision = data.revision
      return data.tags
    } catch (error: any) {
      const status = error.response?.status
      message.error(t(status === 409 ? 'skillTags.conflict' : status === 422 ? 'skillTags.invalid' : status === 413 ? 'skillTags.large' : 'skillTags.error'))
      if (status === 409) {
        managing.value = false
        await loadTags()
      }
    } finally {
      busy.value = false
    }
  }
  function assign(skills: string[], add: string[], remove: string[], revision?: number) {
    return change('assign', { ids: [...add, ...remove], skills, add, remove }, revision)
  }
  let original: string[] = []
  let formRevision = 0
  function begin(id?: string) {
    original = id ? (index.value.get(id) || []).map(tag => tag.id) : []
    draft.value = [...original]
    formRevision = catalog.value.revision
  }
  async function finish(id: string) {
    const add = draft.value.filter(key => !original.includes(key))
    const remove = original.filter(key => !draft.value.includes(key))
    if ((add.length || remove.length) && !await assign([id], add, remove, formRevision)) {
      message.warning(t('skillTags.partial'))
    }
  }
  function toggle(id: string) {
    if (selected.value.has(id)) selected.value.delete(id)
    else selected.value.add(id)
  }
  return { managing, busy, filters, batch, selected, toggle, draft, begin, finish, catalog, options, index, change, assign, loadTags }
}
