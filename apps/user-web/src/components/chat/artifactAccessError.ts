import { t } from '../../composables/i18n'

export function artifactAccessError(error: unknown): string {
  const message = String(error)
  if (message.includes('Local artifacts are only available in the desktop app')) return t('artifactAccess.desktopOnly')
  if (message.includes('ARTIFACT_DEVICE')) return t('artifactAccess.otherDevice')
  if (message.includes('ARTIFACT_DENIED')) return t('artifactAccess.denied')
  if (message.includes('ARTIFACT_AMBIGUOUS')) return t('artifactAccess.ambiguous')
  if (/ARTIFACT_MISSING|ENOENT|Project folder unavailable|Worktree unavailable|Presented artifact is unavailable/.test(message)) {
    return t('artifactAccess.missing')
  }
  if (/Text preview is too large|File is not text/.test(message)) return t('artifactAccess.preview')
  return t('artifactAccess.failed')
}
