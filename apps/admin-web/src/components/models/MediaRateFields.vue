<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/composables/i18n';
import type { Card } from './media';
const props = defineProps<{ kind: 'image' | 'video' }>();
const card = defineModel<Card>();
const unit = computed(() => (props.kind === 'image' ? 'image' : 'second'));
const options = computed(() =>
  [unit.value, 'request', 'tokens'].map((value) => ({ value, label: t('media.' + value) })),
);
const blank = () => ({ resolution: '', input: 0, output: 0 });
function toggle(on: boolean) {
  card.value = on ? { ...blank(), unit: unit.value, currency: 'CNY', tiers: [] } : undefined;
}
</script>
<template>
  <section class="rate">
    <n-checkbox :checked="!!card" @update:checked="toggle">{{ t('media.' + kind + 'Rate') }}</n-checkbox>
    <template v-if="card">
      <div class="units">
        <n-select v-model:value="card.unit" :options="options" />
        <n-select
          v-model:value="card.currency"
          :options="['CNY', 'USD'].map((value) => ({ label: value, value }))"
        />
      </div>
      <div class="row labels">
        <span>{{ t('media.resolution') }}</span
        ><span>{{ t('media.in') }}</span
        ><span>{{ t('media.out') }}</span>
      </div>
      <div class="row" v-for="(rate, i) in [card, ...card.tiers]" :key="i">
        <n-input v-if="i" v-model:value="rate.resolution" placeholder="720P" />
        <span v-else>{{ t('media.default') }}</span>
        <n-input-number
          v-model:value="rate.input"
          :disabled="card.unit === 'request'"
          :min="0"
          :show-button="false"
        />
        <n-input-number v-model:value="rate.output" :min="0" :show-button="false" />
        <n-button v-if="i" text @click="card.tiers.splice(i - 1, 1)">×</n-button>
      </div>
      <n-button text type="primary" @click="card.tiers.push(blank())">＋ {{ t('media.tier') }}</n-button>
    </template>
  </section>
</template>
<style scoped>
.rate {
  display: grid;
  gap: 12px;
  background: #f7f9fd;
  border: 1px solid #e3e8f2;
  padding: 14px;
  border-radius: 12px;
}
.row,
.units {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) 22px;
  align-items: center;
  gap: 8px;
}
.units {
  grid-template-columns: 2fr 1fr;
}
.labels {
  font-size: 12px;
  color: #64748b;
}
</style>
