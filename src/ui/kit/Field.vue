<script setup lang="ts">
import { t } from '../i18n'
import { provideFieldLabel } from './field'

/** 一行字段：左侧名称，右侧控件（下拉、输入框、分段） */
const props = defineProps<{ label: string; title?: string }>()
provideFieldLabel(() => t(props.label))
</script>

<template>
  <div class="field-row" :title="title ? t(title) : undefined">
    <span class="field-name">{{ t(label) }}</span>
    <div class="field-body"><slot /></div>
  </div>
</template>
