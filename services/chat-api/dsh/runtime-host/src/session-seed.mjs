/** Resolve a trusted predecessor Session into a native DSH event seed. */
export async function resolveSessionSeed(manager, input) {
  const body = { ...input }
  if (Object.hasOwn(body, 'seed') || Object.hasOwn(body, 'parentSessionId')) {
    throw new Error('raw Session seed is forbidden over the Runtime Host API')
  }
  const hasSeedRuntime = Object.hasOwn(body, 'seedRuntimeId')
  const hasSeedSession = Object.hasOwn(body, 'seedSessionId')
  if (hasSeedRuntime !== hasSeedSession) {
    throw new Error('seed Runtime and Session identity must be supplied together')
  }
  if (body.side !== undefined && (body.side !== true || !hasSeedRuntime ||
      body.presetId !== 'askai-enterprise' || body.workspaceId !== undefined ||
      String(body.seedRuntimeId).startsWith('journal:'))) throw new Error('Invalid side conversation')
  if (Object.hasOwn(body, 'recoverSide')) {
    if (body.recoverSide !== true || body.side !== true) throw new Error('Invalid side recovery')
    delete body.recoverSide
    // MOVO supplies bounded historical text on the first turn, never raw events.
    body.parentSessionId = String(body.seedSessionId)
    body.seed = []
    delete body.seedRuntimeId
    delete body.seedSessionId
    return body
  }
  if (!hasSeedRuntime) return body

  const seedRuntimeId = String(body.seedRuntimeId)
  const seedSessionId = String(body.seedSessionId)
  delete body.seedRuntimeId
  delete body.seedSessionId
  if (seedRuntimeId.startsWith('journal:')) {
    const history = await manager.readCompletedHistory(seedRuntimeId.slice(8), seedSessionId, body.presetId)
    body.seed = history.events
    if (history.cwd) body.cwd = history.cwd
  } else {
    body.seed = await manager.exportCompletedSeed(seedRuntimeId, seedSessionId, body.side)
  }
  body.parentSessionId = seedSessionId
  return body
}
