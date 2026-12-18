// Native plugin settings compatible with small and large managed model windows.
export const NATIVE_COMPACTION_CONFIG = Object.freeze({
  thresholdRatio: 0.8,
  retainRatio: 0.16,
  headroomTokens: 2048,
  maxTokens: 4096,
})

// Validate the resolved target before the session is published by the host.
export async function validateHandoffTarget(ctx, agent, options) {
  const previous = agent.model.current()
  if (!previous || (previous.provider === options.provider && previous.model === options.model)) return
  const info = await ctx.llm.resolveModelInfo(options.provider, options.model)
  const capacity = info.context?.contextWindow
  const output = options.maxTokens ?? info.defaultMaxTokens ?? 0
  const budget = capacity - output
  const { retainRatio, thresholdRatio, headroomTokens } = NATIVE_COMPACTION_CONFIG
  if (!Number.isSafeInteger(capacity) || !Number.isSafeInteger(output) || output < 0 ||
      Math.floor(budget * retainRatio) >= Math.floor(Math.min(capacity * thresholdRatio, budget - headroomTokens))) {
    throw new Error('MODEL_CONTEXT_INVALID: target has no usable compaction budget')
  }
}
