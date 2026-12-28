export const colors = {
  blue: '#2563eb', green: '#047857', violet: '#7c3aed',
  amber: '#b45309', rose: '#be185d', cyan: '#0e7490',
}
export function tagStyle(key?: string) {
  const color = colors[key as keyof typeof colors] || colors.blue
  return { color, backgroundColor: color + '12' }
}
