import type { SessionDetail } from '../api/sessions'

export type SessionHeaderDetail = Pick<SessionDetail,
  'id' | 'title' | 'access' | 'participant_count' | 'execution_location'>

// Keep only presentation metadata with the pane, never a second message history.
export function sessionHeaderDetail(detail: SessionDetail): SessionHeaderDetail {
  const { id, title, access, participant_count, execution_location } = detail
  return { id, title, access, participant_count, execution_location }
}
