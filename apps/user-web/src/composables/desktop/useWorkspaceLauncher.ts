import { computed, ref, shallowRef, watch, type InjectionKey, type Ref } from 'vue'
import type { DesktopToolLauncherKind, DesktopToolTab } from '../../components/desktop/desktopToolTabs'
import { nativeEmbeddedBrowser } from '../../platform'

export type WorkspaceChoice = DesktopToolLauncherKind | 'side'
type Fork = { sessionId: string; busy: Ref<boolean>; create: () => Promise<void> }
type Options = {
  tools: Ref<DesktopToolLauncherKind[]>
  tabs: Ref<DesktopToolTab[]>
  session: Ref<string | null>
  key: Ref<string>
  open: (kind: DesktopToolLauncherKind) => void | Promise<void>
  onError: () => void
}
export const workspaceLauncher: InjectionKey<ReturnType<typeof useWorkspaceLauncher>> = Symbol('workspaceLauncher')

export function useWorkspaceLauncher(options: Options) {
  const fork = shallowRef<Fork>()
  const trigger = shallowRef<HTMLElement>()
  const busy = ref(false)
  const choices = computed<WorkspaceChoice[]>(() => {
    const tools = options.tools.value
    const items: WorkspaceChoice[] = []
    if (fork.value && fork.value.sessionId === options.session.value) items.push('side')
    for (const kind of ['changes', 'files', 'terminal', 'browser'] as const) {
      if (tools.includes(kind)) items.push(kind)
    }
    return items
  })
  function dismiss() { trigger.value = undefined }
  watch([options.key, options.session], dismiss)
  async function choose(kind: WorkspaceChoice) {
    if ((kind === 'side' && fork.value?.busy.value) || busy.value || !choices.value.includes(kind)) return
    if (kind !== 'side') dismiss()
    busy.value = true
    const key = options.key.value
    const session = options.session.value
    try {
      if (kind === 'side') return await fork.value?.create()
      if (kind === 'browser' && options.tabs.value.some(tab => tab.kind === 'browser')) {
        await nativeEmbeddedBrowser.newTab(session || key)
        if (options.key.value !== key || session !== options.session.value) return
      }
      await options.open(kind)
    } catch {
      options.onError()
    } finally {
      dismiss()
      busy.value = false
    }
  }
  return { choices, trigger, fork, dismiss, choose, busy }
}
