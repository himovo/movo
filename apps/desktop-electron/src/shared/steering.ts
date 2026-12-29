export interface DesktopSteering {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  request_id: string
  run_id: string
  generation: string
  steering_id?: string
  expected_revision?: number
  text?: string
  attachments?: { name: string; mediaType: string; data: Uint8Array; relativePath?: string }[]
  knowledge_references?: unknown[]
  replaces?: string[]
  approval_action_id?: string
}

export interface SteeringReceipt {
  steering_id: string
  request_id: string
  run_id: string
  revision: number
  phase: string
  approval_status?: string
}
