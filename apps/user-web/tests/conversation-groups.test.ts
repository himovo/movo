import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import {
  normalizeConversationGroups,
  partitionGroupedConversations,
} from '../src/composables/useConversationGroups'
import type { SessionSummary } from '../src/api/sessions'

function makeSession(id: string, title: string): SessionSummary {
  return {
    id,
    user_id: 'u1',
    title,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T01:00:00Z',
    message_count: 2,
  }
}

// 1. Normalization deduplicates group IDs, enforces valid colors, and prevents duplicate session claims
const normalized = normalizeConversationGroups([
  { id: 'g1', name: '  产品方案  ', color: 'violet', session_ids: ['s1', 's2', 's1'] },
  { id: 'g1', name: 'Duplicate ID', color: 'blue', sessionIds: ['s3'] },
  { id: 'g2', name: '日常调研', color: 'invalid-color', sessionIds: ['s2', 's3'] },
  { id: '', name: 'Empty ID' },
  { id: 'g3', name: '   ' },
])

assert.equal(normalized.length, 2)
assert.deepEqual(normalized[0], {
  id: 'g1',
  name: '产品方案',
  color: 'violet',
  sessionIds: ['s1', 's2'],
})
assert.deepEqual(normalized[1], {
  id: 'g2',
  name: '日常调研',
  color: 'blue',
  sessionIds: ['s3'],
})

// 2. Partitioning separates grouped vs ungrouped sessions and hides pinned sessions without losing group membership
const sessions = [
  makeSession('s1', 'PRD 评审'),
  makeSession('s2', '竞品调研'),
  makeSession('s3', '周报整理'),
  makeSession('s4', '临时问答'),
]

const partitioned = partitionGroupedConversations(
  sessions,
  normalized,
  id => id === 's1', // s1 is pinned
)

assert.equal(partitioned.groups.length, 2)
assert.deepEqual(partitioned.groups[0].items.map(item => item.id), ['s2'])
assert.equal(partitioned.groups[0].totalCount, 2)
assert.deepEqual(partitioned.groups[1].items.map(item => item.id), ['s3'])
assert.deepEqual(partitioned.ungrouped.map(item => item.id), ['s4'])
assert.equal(partitioned.groupBySessionId.get('s1')?.id, 'g1')

// 3. UI contract checks for project '+' session trigger, '...' menu archive, and conversation grouping
const projectHeader = readFileSync('src/components/ProjectHistoryHeader.vue', 'utf8')
const historySidebar = readFileSync('src/components/SessionHistorySidebar.vue', 'utf8')
const appVue = readFileSync('src/App.vue', 'utf8')

assert.match(projectHeader, /project-create-session-btn/, 'each local project must expose a + create-session entry')
assert.match(projectHeader, /project-more-button/, 'project secondary actions must be tucked behind a ... trigger')
assert.match(projectHeader, /project-options-popover/, 'archive action must live inside the project ... options popover')
assert.match(projectHeader, /confirmingRemove/, 'archiving from ... must confirm safely before removing')
assert.match(historySidebar, /ConversationGroupHeader/, 'ordinary conversations must render user-created groups')
assert.match(historySidebar, /:create-session="canUseCode \? createProjectSession : undefined"/, 'projects must pass createProjectSession')
assert.match(appVue, /function createProjectSession\(workspaceId: string\)/, 'App must create sessions pre-bound to the target project')
assert.match(appVue, /selectBoundProject\(paneKey, workspace\)/, 'new project session must bind the selected workspace')

// 4. Scoped CSS dark selectors compile without errors in all modified sidebar Vue components
for (const vuePath of [
  'src/components/AppSidebarLayout.vue',
  'src/components/SidebarSectionButton.vue',
  'src/components/ProjectHistoryHeader.vue',
  'src/components/SessionHistorySidebar.vue',
  'src/components/sidebar/SidebarSessionItem.vue',
  'src/components/sidebar/ConversationGroupHeader.vue',
  'src/components/plugins/PluginShortcutNavigation.vue',
]) {
  const source = readFileSync(vuePath, 'utf8')
  assert.doesNotMatch(source, /:global\(html\.(?:theme-dark|platform-windows)\)\s+[^,{]+/, vuePath)
  const { descriptor } = parse(source, { filename: vuePath })
  for (const block of descriptor.styles.filter(s => s.scoped)) {
    const compiled = compileStyle({ source: block.content, filename: vuePath, id: 'sidebar-test', scoped: true })
    assert.deepEqual(compiled.errors, [], `${vuePath} style compile errors`)
  }
}

console.log('conversation-groups & sidebar UX contract tests passed')
