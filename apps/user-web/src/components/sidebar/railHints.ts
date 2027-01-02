import type { ObjectDirective } from 'vue'
import './railHints.css'

// Delegate to the rail so product extensions and plugin shortcuts get the same hints.
const cleanups = new WeakMap<HTMLElement, () => void>()

function attach(rail: HTMLElement) {
  const controller = new AbortController()
  const { signal } = controller
  const hint = document.createElement('div')
  hint.className = 'web-rail-hint'
  hint.setAttribute('aria-hidden', 'true')
  let active: HTMLElement | null = null
  let title = ''

  function hide() {
    if (active && title && !active.hasAttribute('title')) active.title = title
    active = null
    hint.remove()
  }

  function show(event: Event) {
    if (!(event.target instanceof Element)) return
    const item = event.target.closest<HTMLElement>('button, .sidebar-brand img[title]')
    if (!item || item === active || !rail.contains(item)) return
    hide()
    const label = item.title || item.getAttribute('aria-label')
    if (!label) return
    active = item
    title = item.title
    item.removeAttribute('title')
    hint.textContent = label
    document.body.appendChild(hint)
    const rect = item.getBoundingClientRect()
    const top = rect.top + (rect.height - hint.offsetHeight) / 2
    hint.style.left = rail.getBoundingClientRect().right + 8 + 'px'
    hint.style.top = Math.max(4, Math.min(top, innerHeight - hint.offsetHeight - 4)) + 'px'
  }

  rail.addEventListener('pointerover', show, { signal })
  rail.addEventListener('pointerout', event => {
    if (active && (!(event.relatedTarget instanceof Node) || !active.contains(event.relatedTarget))) hide()
  }, { signal })
  rail.addEventListener('focusin', show, { signal })
  rail.addEventListener('focusout', hide, { signal })
  rail.addEventListener('click', hide, { capture: true, signal })
  rail.addEventListener('scroll', hide, { capture: true, signal })
  window.addEventListener('resize', hide, { signal })
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') hide()
  }, { signal })
  cleanups.set(rail, () => {
    controller.abort()
    hide()
    cleanups.delete(rail)
  })
}

export const vRailHints: ObjectDirective<HTMLElement, boolean> = {
  mounted(rail, { value }) { if (value) attach(rail) },
  updated(rail, { value, oldValue }) {
    if (value === oldValue) return
    if (value) attach(rail)
    else cleanups.get(rail)?.()
  },
  beforeUnmount(rail) { cleanups.get(rail)?.() },
}
