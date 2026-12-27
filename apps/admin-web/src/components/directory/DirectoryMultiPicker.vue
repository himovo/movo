<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { NModal, NButton, NInput, NTree, NCheckbox, NPagination, NEmpty, NSpin } from 'naive-ui'
import { fetchScopeDepartments, fetchScopeUsers, type ScopeUser, type ScopeDepartment } from '@/api/directoryScope'
import { useLocale } from '@/composables/i18n'
import messages from './selection.json'
type Selection = { all: boolean; departments: Record<string, boolean>; users: string[] }
const props = defineProps<{
  load?: (parent: string, keyword: string) => Promise<ScopeDepartment[]>
  value: Selection
  count: (scope: Selection) => Promise<number>
  names: Record<string, string>
}>()
const emit = defineEmits<{ apply: [v: Selection]; cancel: [] }>()
const { locale } = useLocale()
const t = computed(() => messages[locale.value])
const draft = ref<Selection>(JSON.parse(JSON.stringify(props.value)))
const tree = ref<ScopeDepartment[]>([]),
  staff = ref<ScopeUser[]>([])
const dep = ref(''),
  filter = ref(''),
  query = ref(''),
  page = ref(1),
  total = ref(0),
  coverage = ref<number>()
const pending = ref(false),
  failed = ref(false)
const selected = computed(() => Object.keys(draft.value.departments))
const allPage = computed(() => !!staff.value.length && staff.value.every((u) => draft.value.users.includes(u.id)))
function setUnits(keys: (number | string)[]) {
  draft.value.departments = Object.fromEntries(keys.map((k) => [k, draft.value.departments[k] ?? true]))
}
function check(ids: string[], on: boolean) {
  const set = new Set(draft.value.users)
  ids.forEach((id) => (on ? set.add(id) : set.delete(id)))
  draft.value.users = [...set]
}
function index(rows: ScopeDepartment[]) {
  for (const row of rows) {
    props.names[row.id] = row.name
    index(row.children || [])
  }
}
let treeTimer: number,
  treeSeq = 0
async function children(node: { id?: unknown; children?: unknown[] }) {
  if (!props.load) return
  const rows = await props.load(String(node.id), '')
  index(rows)
  node.children = rows
}
watch(
  filter,
  () => {
    const run = ++treeSeq
    clearTimeout(treeTimer)
    treeTimer = window.setTimeout(async () => {
      try {
        const rows = props.load ? await props.load('', filter.value) : await fetchScopeDepartments()
        if (run === treeSeq) {
          tree.value = rows
          index(rows)
        }
      } catch {
        failed.value = true
      }
    }, 180)
  },
  { immediate: true },
)
watch([query, dep], () => (page.value = 1))
let timer: number,
  counter: number,
  seq = 0,
  next = 0
watch(
  [query, page, dep],
  () => {
    const run = ++seq
    pending.value = true
    window.clearTimeout(timer)
    timer = window.setTimeout(async () => {
      try {
        const r = await fetchScopeUsers({
          page: page.value,
          pageSize: 20,
          departmentId: dep.value,
          keyword: query.value,
        })
        if (run !== seq) return
        staff.value = r.items
        total.value = r.total
        for (const u of r.items) props.names[u.id] = u.name
      } catch {
        failed.value = true
      } finally {
        if (run === seq) pending.value = false
      }
    }, 220)
  },
  { immediate: true },
)
watch(
  draft,
  () => {
    const run = ++next
    coverage.value = undefined
    window.clearTimeout(counter)
    counter = window.setTimeout(async () => {
      try {
        const count = await props.count(draft.value)
        if (run === next) coverage.value = count
      } catch {
        failed.value = true
      }
    }, 200)
  },
  { deep: true, immediate: true },
)
onUnmounted(() => {
  window.clearTimeout(treeTimer)
  window.clearTimeout(counter)
  window.clearTimeout(timer)
})
</script>
<template>
  <n-modal
    show
    preset="card"
    :title="t.pick"
    style="width: min(1100px, 96vw)"
    :mask-closable="false"
    @close="emit('cancel')"
    @esc="emit('cancel')"
  >
    <div class="picker">
      <div>
        <n-input v-model:value="filter" :placeholder="t.departments" clearable />
        <n-button text @click="dep = ''">{{ t.all }}</n-button>
        <n-tree
          :data="tree"
          key-field="id"
          label-field="name"
          :pattern="load ? undefined : filter"
          :on-load="load ? children : undefined"
          :show-irrelevant-nodes="false"
          block-line
          virtual-scroll
          style="height: 42vh"
          checkable
          :cascade="false"
          :checked-keys="selected"
          :selected-keys="dep ? [dep] : []"
          @update:checked-keys="setUnits"
          @update:selected-keys="dep = String($event[0] || '')"
        />
      </div>
      <div>
        <n-input v-model:value="query" :placeholder="t.staff" clearable />
        <n-checkbox
          :checked="allPage"
          :disabled="pending"
          @update:checked="
            check(
              staff.map((u) => u.id),
              $event,
            )
          "
          >{{ t.page }} · {{ total }}</n-checkbox
        >
        <n-spin :show="pending">
          <div class="scroll">
            <n-checkbox
              v-for="u in staff"
              :key="u.id"
              :checked="draft.users.includes(u.id)"
              @update:checked="check([u.id], $event)"
              >{{ u.name }} <small v-if="u.loginName !== u.name">{{ u.loginName }}</small></n-checkbox
            >
          </div>
        </n-spin>
        <n-pagination v-model:page="page" :page-size="20" :item-count="total" :page-slot="5" />
      </div>
      <div>
        <header>
          {{ t.selected }} ({{ selected.length + draft.users.length }})
          <n-button text @click="draft = { all: false, departments: {}, users: [] }">{{ t.clear }}</n-button>
        </header>
        <div class="scroll">
          <n-empty v-if="!selected.length && !draft.users.length" :description="t.empty" />
          <article v-for="id in selected" :key="id">
            <header>
              {{ names[id] || id }}
              <n-button text :aria-label="t.clear" @click="delete draft.departments[id]">×</n-button>
            </header>
            <n-checkbox v-model:checked="draft.departments[id]">{{ t.children }}</n-checkbox>
          </article>
          <header v-for="id in draft.users" :key="id">
            {{ names[id] || id }}<n-button text :aria-label="t.clear" @click="check([id], false)">×</n-button>
          </header>
        </div>
      </div>
    </div>
    <template #footer>
      <header>
        <span>{{ failed ? t.failed : t.total + ' · ' + (coverage ?? '…') }}</span>
        <div>
          <n-button @click="emit('cancel')">{{ t.cancel }}</n-button>
          <n-button
            type="primary"
            style="margin-left: 12px"
            :disabled="failed || coverage === undefined"
            @click="emit('apply', draft)"
            >{{ t.apply }}</n-button
          >
        </div>
      </header>
    </template>
  </n-modal>
</template>
<style scoped>
.picker {
  display: grid;
  grid-template-columns: 1fr 1.2fr 1fr;
  gap: 18px;
  max-height: 66vh;
  overflow: auto;
}
.picker > div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  border: 1px solid #8884;
  border-radius: 10px;
}
.scroll {
  height: 39vh;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.scroll > * {
  flex-shrink: 0;
  min-height: 32px;
  overflow-wrap: anywhere;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
article {
  border-bottom: 1px solid #8884;
  padding: 8px 0;
}
@media (max-width: 760px) {
  .picker {
    display: flex;
    flex-direction: column;
  }
  .scroll {
    height: 24vh;
  }
}
</style>
