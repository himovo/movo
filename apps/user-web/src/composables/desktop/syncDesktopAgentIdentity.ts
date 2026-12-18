import { capabilities, getSettings, updateSettings } from '../../platform'

export async function syncDesktopAgentIdentity(
  token: string,
  userId: string | number | null | undefined,
): Promise<boolean> {
  if (!capabilities.isDesktop) return true
  const uid = userId !== undefined && userId !== null ? String(userId) : ''
  if (!uid || !token) return false
  try {
    const current = await getSettings()
    if (current.user_id === uid && current.auth_token === token) return true
    await updateSettings({ ...current, user_id: uid, auth_token: token })
    return true
  } catch (error) {
    console.warn('[desktop] failed to sync desktop identity', error)
    return false
  }
}
