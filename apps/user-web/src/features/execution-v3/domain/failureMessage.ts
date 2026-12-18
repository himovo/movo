/** Keep host internals out of historical and live failure rows. */
export function failureMessageKey(message: string): string | null {
  if (/\bSCRIPT_EXECUTION_TIMEOUT\b/.test(message)) return 'execution.v3.script_timeout'
  if (/MODEL_CONTEXT_INVALID|MODEL_SWITCH_COMPACTION_FAILED|no context capacity/i.test(message)) return 'execution.v3.model_switch_failed'
  if (/insufficient_quota|free quota exhausted/i.test(message)) return 'execution.v3.provider_quota'
  if (/session "dsh-[^"]+" not found/i.test(message)) {
    return 'execution.v3.failed_session_missing'
  }
  if (/\b(?:SERVICE_CONNECTION_FAILED|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ENOTFOUND|socket hang up|connection refused|connection reset by peer)\b/i.test(message)) {
    return 'execution.v3.service_connection_failed'
  }
  if (/fetch failed|failed to fetch/i.test(message)) {
    return 'execution.v3.failed_network'
  }
  return null
}
