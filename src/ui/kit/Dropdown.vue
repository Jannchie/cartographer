<script setup lang="ts" generic="V extends string | number">
import { RSelect } from '@roku-ui/vue'
import { computed } from 'vue'
import { t } from '../i18n'
import { useFieldLabel } from './field'

/**
 * 下拉选择：选项的文字过翻译（raw 时已经是最终文本，例如地名列表），每个选项可以带一行说明。
 * 当前值不在选项里时显示 placeholder（例如预设被手动改过参数后显示"自定义"）
 */
const props = defineProps<{ modelValue: V | null; options: { value: V; label: string; desc?: string }[]; label?: string; placeholder?: string; raw?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [v: V]; open: [] }>()

const field = useFieldLabel()
const tx = (s: string) => (props.raw ? s : t(s))
const options = computed(() => props.options.map((o) => ({ value: o.value, label: tx(o.label), description: o.desc && tx(o.desc) })))
</script>

<template>
  <RSelect :model-value="modelValue" :options="options" :label="label ? t(label) : field()" :placeholder="placeholder && t(placeholder)" size="sm" wide @update:model-value="(v) => v !== null && emit('update:modelValue', v)" @open="emit('open')" />
</template>
