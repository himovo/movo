import { computed, shallowRef } from 'vue'

const provider = shallowRef<() => string>()

export function registerDisplayName(getName?: () => string) {
  provider.value = getName
}

export const displayName = computed(() => provider.value?.().trim() || 'MOVO')

// Only apply to authored UI templates, never user input or interpolated values.
export function brandLabel(label: string, params?: Record<string, string | number>): string {
  if (!params && !label.includes('MOVO')) return label
  return label.replace(/\bMOVO\b|\{(\w+)\}/g, (token, name) =>
    name ? String(params?.[name] ?? token) : displayName.value,
  )
}
