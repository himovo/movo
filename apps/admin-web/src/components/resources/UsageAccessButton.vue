<script setup lang="ts">
import { NButton, NTooltip } from 'naive-ui'

defineProps<{ title: string }>()
const emit = defineEmits<{ click: [] }>()
</script>

<template>
  <n-tooltip trigger="hover" placement="top">
    <template #trigger>
      <n-button
        class="usage-access-icon-btn"
        size="small"
        quaternary
        circle
        :aria-label="title"
        @click.stop="emit('click')"
      >
        <template #icon>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            aria-hidden="true"
            class="usage-access-svg"
          >
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="3.5" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.85" />
            <path d="M16.5 3.65a3.5 3.5 0 0 1 0 6.7" />
          </svg>
        </template>
      </n-button>
    </template>
    {{ title }}
  </n-tooltip>
</template>

<style scoped>
.usage-access-icon-btn {
  color: #475569;
  transition: color 0.16s ease, background-color 0.16s ease;
}
.usage-access-icon-btn:hover {
  color: #366aff;
  background-color: #eef4ff;
}
.usage-access-svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.85;
  stroke-linecap: round;
  stroke-linejoin: round;
  display: block;
}
:global(html.dark) .usage-access-icon-btn {
  color: #94a3b8;
}
:global(html.dark) .usage-access-icon-btn:hover {
  color: #93b4ff;
  background-color: rgba(54, 106, 255, 0.16);
}
</style>
