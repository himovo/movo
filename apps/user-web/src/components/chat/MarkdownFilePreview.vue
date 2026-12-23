<script setup lang="ts">
import { computed } from 'vue'
import MarkdownIt from 'markdown-it'

const props = defineProps<{ text: string }>()
const md = new MarkdownIt({ html: false, linkify: false })
md.disable(['image', 'link', 'autolink'])
const markup = computed(() => md.render(props.text))
</script>

<template>
  <article class="markdown-preview" v-html="markup" />
</template>

<style scoped>
.markdown-preview { max-width: 52rem; margin: auto; padding: 1.5rem; line-height: 1.7; overflow-wrap: anywhere; }
.markdown-preview :deep(h1), .markdown-preview :deep(h2), .markdown-preview :deep(h3) { font-weight: 650; margin: 1em 0 .5em; }
.markdown-preview :deep(h1) { font-size: 1.6em; margin-top: 0; }
.markdown-preview :deep(h2) { font-size: 1.3em; }
.markdown-preview :deep(p), .markdown-preview :deep(pre) { margin: .75em 0; }
.markdown-preview :deep(ul), .markdown-preview :deep(ol) { list-style: revert; padding-left: 1.5em; }
.markdown-preview :deep(pre), .markdown-preview :deep(code) { background: #8294b41a; border-radius: .3em; padding: .15em .3em; }
.markdown-preview :deep(pre) { overflow: auto; padding: .75em; }
.markdown-preview :deep(pre code) { background: none; }
.markdown-preview :deep(td), .markdown-preview :deep(th) { border: 1px solid #8294b455; padding: .25em .6em; }
.markdown-preview :deep(blockquote) { border-left: 3px solid #8294b477; padding-left: 1em; }
</style>
