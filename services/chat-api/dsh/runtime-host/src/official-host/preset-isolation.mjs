const REQUIRED_AGENT_PLANE_ROWS = Object.freeze([
  'tool-bash',
  'tool-fs',
  'tool-skill',
  'compaction-basic',
  'tool-subagent',
  'agent-instructions',
  'tool-web',
])

function containsPresetRoster(patch) {
  if (patch?.id === 'agent-preset-registry' && patch.disabled === false) return true
  return Array.isArray(patch?.insert)
    && patch.insert.some(row => row?.id === 'agent-presets' || row?.id === 'agent-preset-registry')
}

/**
 * Reuse the official Web Host's agent-plane isolation block without copying
 * its evolving list into ASKAI. The official block is the contiguous run of
 * disabled rows immediately before the preset roster insertion.
 */
export function extractOfficialPresetIsolation(webAppPatches) {
  const rosterIndex = webAppPatches.findIndex(containsPresetRoster)
  if (rosterIndex < 0) {
    throw new Error('DSH Web patch no longer contains the agent-presets roster')
  }

  const reversed = []
  for (let index = rosterIndex - 1; index >= 0; index -= 1) {
    const patch = webAppPatches[index]
    if (patch?.disabled !== true || typeof patch.id !== 'string') break
    reversed.push(patch)
  }
  const patches = reversed.reverse()
  const disabledIds = new Set(patches.map(patch => patch.id))
  const missing = REQUIRED_AGENT_PLANE_ROWS.filter(id => !disabledIds.has(id))
  if (patches.length === 0 || missing.length > 0) {
    throw new Error(
      `DSH Web preset-isolation contract changed; missing rows: ${missing.join(', ') || '(block empty)'}`,
    )
  }
  const declarative = webAppPatches[rosterIndex].id === 'agent-preset-registry'
    || webAppPatches[rosterIndex].insert.some(row => row?.id === 'agent-preset-registry')
  const declarations = declarative
    ? webAppPatches.slice(rosterIndex).filter(patch => containsPresetRoster(patch) || Array.isArray(patch?.insert)
      && patch.insert.some(row => row?.id === 'agent-preset-registry'
        || (typeof row?.id === 'string' && row.id.startsWith('preset-'))))
    : []
  return Object.freeze({
    patches: Object.freeze([...patches, ...declarations]),
    declarative,
    disabledIds: Object.freeze([...disabledIds]),
  })
}
