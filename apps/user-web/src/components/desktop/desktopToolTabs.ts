import type { DshTaskChangeSet } from '../../platform/types'
import type { DocumentInfo } from '../chat/types'

export type DesktopToolLauncherKind = 'browser' | 'changes' | 'files' | 'terminal'
export type DesktopToolTabKind = DesktopToolLauncherKind | 'file' | 'diff' | 'preview' | 'side'

export interface DesktopToolTabResource {
  sideId?: string
  previewSessionId?: string
  path?: string
  taskChanges?: DshTaskChangeSet
  document?: DocumentInfo
}

export interface DesktopToolTab {
  id: string
  kind: DesktopToolTabKind
  title: string
  resource?: DesktopToolTabResource
}

export function desktopResourceName(path: string): string {
  return path.split('/').filter(Boolean).pop() || path
}

export function desktopFileTabId(path: string): string {
  return `file:${encodeURIComponent(path)}`
}

export function desktopDiffTabId(path: string, taskId?: string): string {
  return `diff:${encodeURIComponent(taskId || 'workspace')}:${encodeURIComponent(path)}`
}
