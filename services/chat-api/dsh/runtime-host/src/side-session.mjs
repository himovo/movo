import { buildForkSeed } from '@deepseek-ai/dsh-session'
import { liveSessionEvents } from './official-host/session-state.mjs'

export function sideSeed(session) {
  const { agentPreset, origin } = session.header
  if (agentPreset !== 'askai-enterprise' || ['side', 'subagent'].includes(origin)) {
    throw new Error('Unsupported side conversation source')
  }
  const events = liveSessionEvents(session)
  if (!events.some(event => event.type === 'turn/start')) throw new Error('No conversation to fork')
  return structuredClone(buildForkSeed(events, events.at(-1).seq))
}

export function resetSideControls(ctx, agent, seed) {
  agent.inbox.clear()
  const { session } = agent
  const { todos, plan, goal } = ctx.sessionProjections.getProjections(session, ['todos', 'plan', 'goal']).values
  if (todos?.length || seed.findLast(event => event.type === 'todo/write')?.data.todos?.length) {
    session.append('todo/write', { todos: [] })
  }
  if (plan?.active || plan?.pending) session.append('plan/mode', { active: false })
  if (goal) session.append('goal/change', {
    kind: 'goal/change', version: 1, operation: 'clear',
    cleared: { id: goal.goal.id, revision: goal.goal.revision + 1 },
    clearedAt: Math.max(Date.now(), goal.updatedAt),
  })
}
