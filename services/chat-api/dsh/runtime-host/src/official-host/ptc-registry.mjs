import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
export { Config, inject } from '@deepseek-ai/dsh-tool-registry-ptc'

// Keep the public program bindings separate from the model's single run_code entry.
const programs = new WeakMap()

export function apply(ctx, config) {
  const registry = new PtcToolRegistry(ctx, { name: 'run_code', config, host: 'bound' })
  programs.set(registry.get('run_code'), registry)
  registry.mountRoot()
}

export function capabilityTools(tools, scope) {
  return tools.getAll(scope).flatMap(entry => programs.get(entry)?.bindings(scope) ?? [entry])
}
