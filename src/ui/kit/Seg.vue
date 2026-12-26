<script setup lang="ts" generic="V extends string | number">
import type { Icon as IconDef } from '@jannchie/icons'
import { RSegmented } from '@roku-ui/vue'
import { computed } from 'vue'
import { t } from '../i18n'
import { drawn } from './drawn'
import { useFieldLabel } from './field'
import { releaseFocus } from './focus'

/** 分段选择：选项的文字过翻译；放在字段行里时读屏名称取字段的名称，别处用 label 给 */
const props = defineProps<{ modelValue: V | null; options: { value: V; label: string; title?: string; icon?: IconDef<string> }[]; label?: string; cols?: number }>()
const emit = defineEmits<{ 'update:modelValue': [v: V] }>()

const field = useFieldLabel()
const options = computed(() => props.options.map((o) => ({ value: o.value, label: t(o.label), description: o.title && t(o.title), icon: o.icon && drawn(o.icon) })))
</script>

<template>
  <RSegmented :model-value="modelValue" :options="options" :label="label ? t(label) : field()" size="sm" wide @update:model-value="(v) => v !== null && emit('update:modelValue', v)" :columns="cols && Math.min(cols, options.length)" @click="releaseFocus" />
</template>
