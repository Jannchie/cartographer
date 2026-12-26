<script setup lang="ts">
import { RDialog } from '@roku-ui/vue'
import { t } from '../i18n'

/** 浮层：标题、关闭按钮与焦点由组件库的对话框处理；标题旁的操作放在 actions 插槽，底栏放在 footer 插槽 */
defineProps<{ open: boolean; label: string; size?: 'lg' | 'xl' }>()
const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <RDialog :open="open" :title="t(label)" :size="size" :close-label="t('关闭')" @update:open="(v) => v || emit('close')">
    <template v-if="$slots.actions" #header><slot name="actions" /></template>
    <slot />
    <template v-if="$slots.footer" #footer><slot name="footer" /></template>
  </RDialog>
</template>
