// Handles live only for this Agent and are never included in model input or events.
const scopes = new WeakMap()

export function incorporate(agent, resource) {
  if (!resource?.handle) return
  const handles = scopes.get(agent) ?? []
  handles.push(resource.handle)
  scopes.set(agent, handles)
}

export function toolScope(agent) {
  const handles = scopes.get(agent)
  return handles?.length ? { steeringHandles: [...handles] } : {}
}

export function clearScope(agent) { scopes.delete(agent) }
