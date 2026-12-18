import type { Settings } from '../../shared/contracts'

/** Credentials and backend select the employee security boundary, not the UI tab. */
export function accountBoundaryChanged(previous: Settings, next: Settings): boolean {
  return previous.backend_url !== next.backend_url
    || previous.user_id !== next.user_id
    || previous.auth_token !== next.auth_token
}
