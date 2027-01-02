import type { ExecutionItemV3 } from './model'

export type ExecutionTimelineEntry =
  | { type: 'item'; key: string; item: ExecutionItemV3 }
  | { type: 'tool-group'; key: string; items: ExecutionItemV3[]; statusItems: ExecutionItemV3[] }

const SENSITIVE_ARGUMENT = /(?:token|secret|password|authorization|cookie|api[_-]?key)/i
const INTERNAL_FILE_ARGUMENT = /^(?:object_path|signed_url|download_url|local_path|storage_path|blueprint_object_path)$/i
const FILE_ARGUMENT = /^(?:artifact|artifacts|file|files|file_path|path|document|documents|image|images|filename)$/i
const VERBOSE_ARGUMENT = /^(?:command|content|old_string|new_string|patch|code|todos)$/i
const DETAIL_LIMIT = 180

export type ToolCapabilityKey =
  | 'execution.v3.activity.read_files'
  | 'execution.v3.activity.edit_files'
  | 'execution.v3.activity.run_commands'
  | 'execution.v3.activity.search_code'
  | 'execution.v3.activity.use_browser'
  | 'execution.v3.activity.use_computer'
  | 'execution.v3.activity.search_web'
  | 'execution.v3.activity.install_skill'
  | 'execution.v3.activity.update_plan'
  | 'execution.v3.activity.call_tools'

function toolCapability(item: ExecutionItemV3): ToolCapabilityKey | null {
  const rawName = String(item.payload?.name || item.payload?.display_name || '').toLowerCase()
  if (rawName.startsWith('mcp__chrome-devtools-mcp__')) return 'execution.v3.activity.use_browser'
  const name = rawName.replace(/[^a-z0-9]+/g, '_')
  if (name === 'cua' || name.startsWith('cua_')) return 'execution.v3.activity.use_computer'
  if (name === 'run_code') {
    const args = normalizedArguments(item)
    const code = String(args?.code || '')
    const description = String(args?.description || '')
    const combined = `${code}\n${description}`
    if (/mcp__chrome-devtools-mcp__|\b(?:navigate_page|take_snapshot|take_screenshot|list_pages|select_page|new_page|close_page|handle_dialog|evaluate_script|fill_form)\b/i.test(combined)) {
      return 'execution.v3.activity.use_browser'
    }
    if (/\b(?:connectCua|tools\.cua|getCapabilities|listApps|findApps|getApp|listWindows|getAccessibilityTree|performAction|typeText|pressKey|mouseMove|appHandle|windowId)\b|\bcua\s*(?:\(|\.)|\.(?:activate|screenshot|listWindows|pressKey|typeText|getAccessibilityTree|performAction)\s*\(|\b(?:AX\s*tree|accessibility\s*tree|AXWindow|AXTextArea|AXApplication|TextEdit)\b/i.test(combined)) {
      return 'execution.v3.activity.use_computer'
    }
  }
  if (/(?:^|_)(todo_write|update_plan|write_plan)(?:_|$)/.test(name)) return 'execution.v3.activity.update_plan'
  if (/(?:^|_)(browser|navigate|click|fill|press|screenshot|snapshot|web_fetch)(?:_|$)/.test(name)) return 'execution.v3.activity.use_browser'
  if (/(?:^|_)(web_search|search_web|internet_search|external_search)(?:_|$)/.test(name)) return 'execution.v3.activity.search_web'
  if (/(?:^|_)(skillhub_install)(?:_|$)/.test(name)) return 'execution.v3.activity.install_skill'
  if (/(?:^|_)(apply_patch|patch|edit|write|create_file|delete_file|move_file|rename_file|multi_edit|document_convert|document_recalculate|document_render)(?:_|$)/.test(name)) return 'execution.v3.activity.edit_files'
  if (/(?:^|_)(bash|shell|terminal|exec|run_command|powershell|pwsh|command|job_output|job_list|job_kill)(?:_|$)/.test(name)) return 'execution.v3.activity.run_commands'
  if (/(?:^|_)(grep|glob|ripgrep|search_files|find_files|list_files)(?:_|$)/.test(name)) return 'execution.v3.activity.search_code'
  if (/(?:^|_)(read|read_file|read_image|view_file|preview_file|cat|head|tail)(?:_|$)/.test(name)) return 'execution.v3.activity.read_files'
  return null
}

/** Summarizes what a collapsed tool group actually did, in first-seen order. */
export function toolCapabilityKeys(items: ExecutionItemV3[]): ToolCapabilityKey[] {
  const keys: ToolCapabilityKey[] = []
  for (const item of items) {
    const key = toolCapability(item)
    if (key && !keys.includes(key)) keys.push(key)
  }
  return keys.length ? keys : ['execution.v3.activity.call_tools']
}

/** Counts visible leaf activities in the collapsed timeline, excluding hidden dispatch parents and prose. */
export function visibleActivityCount(timeline: ExecutionTimelineEntry[]): number {
  let count = 0
  for (const entry of timeline) {
    if (entry.type === 'tool-group') {
      count += entry.items.length
    } else if (!['commentary', 'final_answer'].includes(entry.item.kind)) {
      count += 1
    }
  }
  return count
}

/** Represent a mixed tool group by its active operation or most frequent capability. */
export function groupToolCapability(items: ExecutionItemV3[]): ToolCapabilityKey {
  const active = [...items].reverse().find(item => item.status === 'running')
  if (active) return toolActionLabelKey(active)
  const counts = new Map<ToolCapabilityKey, number>()
  for (const item of items) {
    const key = toolActionLabelKey(item)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0]
    || 'execution.v3.activity.call_tools'
}

export function toolName(item: ExecutionItemV3): string {
  return String(item.payload?.display_name || item.payload?.name || '').trim() || 'tool'
}

/** Prefer the Tool Profile's user-facing name, but never surface an adapter identifier as a title. */
export function toolDisplayName(item: ExecutionItemV3): string {
  const displayName = String(item.payload?.display_name || '').replace(/\s+/g, ' ').trim()
  const adapterName = String(item.payload?.name || '').trim()
  const pluginName = String(item.payload?.plugin_name || '').trim()
  if (pluginName && /^[a-z][a-z0-9_]{1,79}$/i.test(adapterName)) return adapterName
  // DSH plugin tools can have only a short native name (for example, greet).
  // Show that name for otherwise anonymous "call tool" activities, while
  // keeping internal adapter identifiers and built-in action labels hidden.
  if ((!displayName || displayName === adapterName) && toolCapability(item) === null
    && /^[a-z][a-z0-9]{1,39}$/i.test(adapterName)) return adapterName
  if (!displayName || displayName === adapterName || /^[a-z][a-z0-9]*(?:[_.:-][a-z0-9]+)+$/i.test(displayName)) return ''
  return displayName.slice(0, 80)
}

/** Localized, user-facing action label; raw adapter tool names remain audit metadata only. */
export function toolActionLabelKey(item: ExecutionItemV3): ToolCapabilityKey {
  return toolCapability(item) || 'execution.v3.activity.call_tools'
}

function normalizedArguments(item: ExecutionItemV3): Record<string, unknown> | null {
  const value = item.payload?.args
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function fileNameFromPath(value: unknown): string {
  const clean = String(value || '').split(/[?#]/, 1)[0].replace(/\\/g, '/')
  const name = clean.slice(clean.lastIndexOf('/') + 1)
  try { return decodeURIComponent(name) } catch { return name }
}

function friendlyFileValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(friendlyFileValue).filter(Boolean).join(', ')
  if (!value || typeof value !== 'object') return fileNameFromPath(value)
  const record = value as Record<string, unknown>
  return String(record.filename || record.title || '').trim()
    || fileNameFromPath(record.object_path || record.url || record.signed_url)
}

function compactValue(value: unknown): string {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(compactValue).filter(Boolean).join(', ')
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const visible = Object.entries(record)
      .filter(([key]) => !SENSITIVE_ARGUMENT.test(key) && !INTERNAL_FILE_ARGUMENT.test(key) && !VERBOSE_ARGUMENT.test(key))
      .map(([key, nested]) => {
        const rendered = FILE_ARGUMENT.test(key) ? friendlyFileValue(nested) : compactValue(nested)
        return rendered ? `${key}: ${rendered}` : ''
      })
      .filter(Boolean)
    return visible.join(' · ')
  }
  return ''
}

function commandSummary(value: unknown): string {
  const command = typeof value === 'string' ? value.trim() : ''
  if (!command) return ''
  return command
    .replace(/((?:^|\s)(?:--?(?:token|password|passwd|secret|api-key)|--header|-H)\s+)(?:"[^"]*"|'[^']*'|[^\s;&|]+)/gi, '$1[redacted]')
    .replace(/(\b(?:authorization|x-api-key|api[_-]?key|access[_-]?token|token|password|passwd|secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s;&|]+)/gi, '$1[redacted]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:token|api[_-]?key|password|secret)=)[^\s&#]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .slice(0, DETAIL_LIMIT)
}

function narrativeText(item: ExecutionItemV3): string {
  if (!['commentary', 'final_answer'].includes(item.kind)) return ''
  return String(item.payload?.text || '').replace(/\s+/g, ' ').trim()
}

function dedupeAdjacentNarration(items: ExecutionItemV3[]): ExecutionItemV3[] {
  const output: ExecutionItemV3[] = []
  for (const item of items) {
    const text = narrativeText(item)
    const previous = output.at(-1)
    if (text && previous && narrativeText(previous) === text) {
      // Prefer the authoritative completed commentary over a provisional
      // streamed assistant row left by older projected histories.
      if (item.kind === 'commentary' || previous.kind === 'final_answer') output[output.length - 1] = item
      continue
    }
    output.push(item)
  }
  return output
}

function structuralParentIds(items: ExecutionItemV3[]): Set<string> {
  const ids = new Set<string>()
  for (const item of items) {
    if (item.kind !== 'tool' || !item.payload?.code_dispatch) continue
    const parent = String(item.payload?.parent_call_id || '').trim()
    const root = String(item.payload?.root_call_id || '').trim()
    if (parent && parent !== item.id) ids.add(parent)
    if (root && root !== item.id) ids.add(root)
  }
  return ids
}

function relatedStatusItems(
  visible: ExecutionItemV3[],
  hiddenParents: Map<string, ExecutionItemV3>,
): ExecutionItemV3[] {
  const related = [...visible]
  const seen = new Set(visible.map(item => item.id))
  for (const item of visible) {
    for (const id of [item.payload?.parent_call_id, item.payload?.root_call_id]) {
      const parent = hiddenParents.get(String(id || ''))
      if (parent && !seen.has(parent.id)) {
        seen.add(parent.id)
        related.push(parent)
      }
    }
  }
  return related
}

/**
 * Produces a compact presentation projection without changing the underlying
 * audit events. Native code-dispatch parents are absorbed into their visible
 * leaf operations, and adjacent operations become one disclosure group.
 */
function isHiddenInternalDeliveryTool(item: ExecutionItemV3): boolean {
  if (item.kind !== 'tool' || item.status === 'failed') return false
  return String(item.payload?.name || '').trim().toLowerCase() === 'present'
}

export function collapseRepeatedToolCalls(items: ExecutionItemV3[]): ExecutionTimelineEntry[] {
  const deduped = dedupeAdjacentNarration(items)
  const parentIds = structuralParentIds(deduped)
  const hiddenParents = new Map(
    deduped.filter(item => item.kind === 'tool' && parentIds.has(item.id)).map(item => [item.id, item]),
  )
  const visible = deduped.filter(
    item => (item.kind !== 'tool' || !parentIds.has(item.id)) && !isHiddenInternalDeliveryTool(item),
  )
  const output: ExecutionTimelineEntry[] = []
  for (let index = 0; index < visible.length;) {
    const current = visible[index]
    if (current.kind !== 'tool') {
      output.push({ type: 'item', key: current.id, item: current })
      index += 1
      continue
    }

    const calls = [current]
    let cursor = index + 1
    while (cursor < visible.length && visible[cursor].kind === 'tool') {
      calls.push(visible[cursor])
      cursor += 1
    }
    const statusItems = relatedStatusItems(calls, hiddenParents)
    const hasStructuralParent = statusItems.length > calls.length
    output.push(calls.length === 1 && !hasStructuralParent
      ? { type: 'item', key: current.id, item: current }
      : { type: 'tool-group', key: `tool-group:${current.id}`, items: calls, statusItems })
    index = cursor
  }
  return output
}

export function toolCallSummary(item: ExecutionItemV3): string {
  const args = normalizedArguments(item)
  if (!args) return ''
  const action = toolActionLabelKey(item)
  const fileValue = args.file_path ?? args.path ?? args.paths ?? args.filename ?? args.file ?? args.files
    ?? args.document ?? args.documents ?? args.image ?? args.images ?? args.artifact ?? args.artifacts
  if ((action === 'execution.v3.activity.read_files' || action === 'execution.v3.activity.edit_files') && fileValue) {
    return friendlyFileValue(fileValue)
  }
  if (action === 'execution.v3.activity.search_code') {
    const rawPattern = compactValue(args.pattern)
    const pattern = /^(?:\*\*\/\*|\*)$/.test(rawPattern) ? '' : rawPattern
    const location = friendlyFileValue(args.path)
    return [pattern, location && location !== '.' ? location : ''].filter(Boolean).join(' · ')
  }
  if (action === 'execution.v3.activity.run_commands') {
    const command = commandSummary(args.command)
    const description = compactValue(args.description)
    return [command, description].filter(Boolean).join(' · ').slice(0, DETAIL_LIMIT)
  }
  if (action === 'execution.v3.activity.use_browser') {
    const targetUrl = compactValue(args.url ?? args.target_url)
    if (targetUrl) return targetUrl.slice(0, DETAIL_LIMIT)
    const description = compactValue(args.description)
    if (description) return description.slice(0, DETAIL_LIMIT)
  }
  if (action === 'execution.v3.activity.use_computer') {
    const method = compactValue(args.method)
    const appName = compactValue((args.params as Record<string, unknown> | undefined)?.name ?? args.app)
    const summary = [method, appName].filter(Boolean).join(' · ')
    if (summary) return summary.slice(0, DETAIL_LIMIT)
    const description = compactValue(args.description)
    if (description) return description.slice(0, DETAIL_LIMIT)
  }
  if (action === 'execution.v3.activity.update_plan') return ''
  if (fileValue) return friendlyFileValue(fileValue).slice(0, DETAIL_LIMIT)
  const description = compactValue(args.description)
  return description.slice(0, DETAIL_LIMIT)
}

export function commandStatusLabelKey(item: ExecutionItemV3): string | null {
  if (toolActionLabelKey(item) !== 'execution.v3.activity.run_commands') return null
  if (item.status === 'running') return 'execution.v3.command_running'
  if (item.status === 'failed') return 'execution.v3.command_failed'
  return 'execution.v3.command_completed'
}

/** A schema-agnostic, redacted view of supplied call arguments for the detail list. */
export function toolCallDetail(item: ExecutionItemV3): string {
  const args = normalizedArguments(item)
  if (!args) return ''
  const parts = Object.entries(args)
    .filter(([key]) => !SENSITIVE_ARGUMENT.test(key) && !INTERNAL_FILE_ARGUMENT.test(key) && !VERBOSE_ARGUMENT.test(key))
    .map(([key, value]) => {
      const rendered = FILE_ARGUMENT.test(key) ? friendlyFileValue(value) : compactValue(value)
      if (!rendered) return ''
      return FILE_ARGUMENT.test(key) ? rendered : `${key}: ${rendered}`
    })
    .filter(Boolean)
  const detail = parts.join(' · ')
  return detail.length > DETAIL_LIMIT ? `${detail.slice(0, DETAIL_LIMIT)}…` : detail
}
