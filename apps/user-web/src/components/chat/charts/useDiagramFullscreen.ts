import { computed, nextTick, onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

export function useDiagramFullscreen(root: Ref<HTMLElement | null>) {
  const overlay = ref(false)
  const native = ref(false)
  const fullscreen = computed(() => overlay.value || native.value)
  let previousFocus: HTMLElement | null = null
  const sync = () => { native.value = document.fullscreenElement === root.value }
  function restoreFocus() { if (previousFocus?.isConnected) previousFocus.focus() }
  async function toggleFullscreen() {
    if (overlay.value) { overlay.value = false; await nextTick(); restoreFocus(); return }
    if (native.value) { await document.exitFullscreen(); restoreFocus(); return }
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    try {
      if (!root.value?.requestFullscreen) throw new Error('Native fullscreen is unavailable')
      await root.value.requestFullscreen()
    } catch { overlay.value = true }
    await nextTick()
    root.value?.querySelector<HTMLButtonElement>('[data-diagram-fullscreen]')?.focus()
  }
  function keyboard(event: KeyboardEvent) {
    if (!fullscreen.value) return
    if (event.key === 'Escape' && overlay.value) {
      event.preventDefault()
      event.stopImmediatePropagation()
      void toggleFullscreen()
    } else if (event.key === 'Tab') {
      const buttons = Array.from(root.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])
      const first = buttons[0], last = buttons.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }
  onMounted(() => {
    document.addEventListener('fullscreenchange', sync)
    window.addEventListener('keydown', keyboard, true)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('fullscreenchange', sync)
    window.removeEventListener('keydown', keyboard, true)
    if (document.fullscreenElement === root.value) void document.exitFullscreen().catch(() => {})
  })
  return { overlay, fullscreen, toggleFullscreen }
}
