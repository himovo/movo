// Only MOVO's configured model gateway can authorize claim-time publication.
// Never accept a callback address or a credential from an input operation.
export async function authorizeClaim(config, agent, run, input, signal) {
  if (!config) return true // The deterministic offline test adapter has no gateway.
  const url = new URL(config.gatewayUrl)
  if (!url.pathname.endsWith('/model/generate') && !url.pathname.includes('/sandbox-relay/')) {
    return false
  }
  url.pathname += '/steering-check'
  const response = await fetch(url, {
    method:'POST', redirect:'error', signal:AbortSignal.any([signal,AbortSignal.timeout(input.uploads?.length ? 120000 : 10000)]),
    headers:{authorization:'Bearer '+config.accessToken,'content-type':'application/json'},
    body: JSON.stringify({session_id:agent.id,run_id:run,text:input.text,
      steering_id:input.steering_id,revision:input.revision,
      size:input.size,uploads:input.uploads,knowledge_references:input.claim_references ?? []}),
  })
  if (!response.ok) return false
  const result = await response.json()
  return result.allowed === true && result
}
