<script setup lang="ts">
import { computed, type Component } from 'vue'
import { NIcon } from 'naive-ui'
import {
  AlertCircleOutline,
  BookOutline,
  BrowsersOutline,
  BulbOutline,
  CodeSlashOutline,
  ConstructOutline,
  CreateOutline,
  DesktopOutline,
  DocumentTextOutline,
  EaselOutline,
  FlashOutline,
  GlobeOutline,
  GridOutline,
  HandLeftOutline,
  ImageOutline,
  LayersOutline,
  ListOutline,
  LockClosedOutline,
  PeopleOutline,
  SearchOutline,
  ShieldCheckmarkOutline,
  SparklesOutline,
  StatsChartOutline,
  TerminalOutline,
} from '@vicons/ionicons5'

const props = defineProps<{ category?: string; kind?: string; toolName?: string }>()

const icons: Record<string, Component> = {
  analyze: BulbOutline,
  search: SearchOutline,
  read: DocumentTextOutline,
  browser: BrowsersOutline,
  browse: BrowsersOutline,
  write: CreateOutline,
  render: DocumentTextOutline,
  document: DocumentTextOutline,
  quality: ShieldCheckmarkOutline,
  verify: ShieldCheckmarkOutline,
  repair: ConstructOutline,
  visual: SparklesOutline,
  skill: SparklesOutline,
  compaction: LayersOutline,
  tool: FlashOutline,
  'execution.v3.activity.call_tools': FlashOutline,
  'execution.v3.activity.read_files': DocumentTextOutline,
  'execution.v3.activity.edit_files': CreateOutline,
  'execution.v3.activity.run_commands': TerminalOutline,
  'execution.v3.activity.search_code': SearchOutline,
  'execution.v3.activity.use_browser': BrowsersOutline,
  'execution.v3.activity.use_computer': DesktopOutline,
  'execution.v3.activity.search_web': GlobeOutline,
  'execution.v3.activity.install_skill': SparklesOutline,
  'execution.v3.activity.update_plan': ListOutline,
  subagent: PeopleOutline,
  approval: LockClosedOutline,
  warning: AlertCircleOutline,
  error: AlertCircleOutline,
  browser_handoff: HandLeftOutline,
}

const internalToolIcons: Record<string, Component> = {
  knowledge_search: BookOutline,
  knowledge_browse: BookOutline,
  knowledge_read_document: BookOutline,
  generate_images: ImageOutline,
  image_extract_facts: ImageOutline,
  table_generate: GridOutline,
  table_fill: GridOutline,
  presentation_create: EaselOutline,
  run_script: CodeSlashOutline,
  compute_metrics: StatsChartOutline,
  external_search: GlobeOutline,
  web_collect: GlobeOutline,
  browser_task: BrowsersOutline,
}

const icon = computed(() => {
  const tool = String(props.toolName || '')
  if (tool && internalToolIcons[tool]) return internalToolIcons[tool]
  return icons[String(props.category || props.kind || 'tool')] || FlashOutline
})
</script>

<template>
  <NIcon class="activity-icon" :class="{ 'command-icon': category === 'execution.v3.activity.run_commands' }" :component="icon" aria-hidden="true" />
</template>

<style scoped>
.activity-icon { width:18px; height:18px; font-size:18px; }
.activity-icon.command-icon { width:16px; height:16px; font-size:16px; }
</style>
