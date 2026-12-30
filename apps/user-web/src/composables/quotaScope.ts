export type QuotaNotice = 'enterprise' | 'personal' | 'department' | 'member' | null

interface Summary {
  spaceType?: string
  orgRemainingPoints?: number
  departmentQuota?: { remainingTokens?: number }
}

export function exhaustedScope(summary?: Summary): Exclude<QuotaNotice, null> {
  if (summary?.spaceType !== 'enterprise') return 'personal'
  if (summary.orgRemainingPoints === undefined || summary.orgRemainingPoints <= 0) return 'enterprise'
  if ((summary.departmentQuota?.remainingTokens ?? Infinity) <= 0) return 'department'
  return 'member'
}
