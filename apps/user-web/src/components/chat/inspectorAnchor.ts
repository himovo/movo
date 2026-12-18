import { shallowRef } from 'vue'
export const inspectorAnchor = shallowRef<HTMLElement>()
export function mountInspectorAnchor(el: unknown) {
  inspectorAnchor.value = el instanceof HTMLElement ? el : undefined
}
