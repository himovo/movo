import type { DesktopRuntimeProfile } from './desktop_profile_client'

/** Check the exact snapshot used for dispatch before staging files or claiming a turn. */
export function requireSelectedSkill(profile: DesktopRuntimeProfile, selected?: string): void {
  if (!selected || selected.startsWith('dsh_plugin_skill:')) return
  const snapshot = profile.model_profile.skillProfile as { skills?: { source_id: string }[] } | undefined
  if (!snapshot?.skills?.some(skill => skill.source_id === selected)) {
    throw new Error('skill_unavailable')
  }
}
