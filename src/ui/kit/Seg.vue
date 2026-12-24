<script setup lang="ts" generic="V extends string | number">
import type { Icon as IconDef } from '@jannchie/icons'
import { computed, nextTick, ref } from 'vue'
import { t } from '../i18n'
import Icon from './Icon.vue'

/**
 * 分段选择：一条细框里的几个选项，选中的反白；带图标的选项（工具栏）图标在上、名称在下。
 * 键盘：整组只占一个 Tab 停靠点（停在选中的那项，没有选中的停在第一项），← → ↑ ↓ 换选，Home / End 到两端。
 * 方向键只在用键盘走到这一组时换选：用鼠标点过之后方向键仍归舞台（平移地图、移动镜头）
 */
const props = defineProps<{ options: { value: V; label: string; title?: string; icon?: IconDef<string> }[]; modelValue: V | null; cols?: number }>()
const emit = defineEmits<{ 'update:modelValue': [v: V] }>()

const root = ref<HTMLElement>()
const stop = computed(() => Math.max(0, props.options.findIndex((o) => o.value === props.modelValue)))
/** 焦点是键盘带进来的（Tab 或方向键），不是鼠标点的 */
let byKeys = false
let pointer = false
function onPointerDown() {
  pointer = true
  byKeys = false
  // 焦点在按下的这一拍里就换好了：之后的聚焦都不是这次点击带来的
  setTimeout(() => (pointer = false))
}
function onFocusIn() {
  if (!pointer) byKeys = true
  pointer = false
}
function onFocusOut(e: FocusEvent) {
  if (!root.value?.contains(e.relatedTarget as Node | null)) byKeys = false
}
const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
function onKey(e: KeyboardEvent, i: number) {
  if (!byKeys || e.ctrlKey || e.metaKey || e.altKey) return
  const n = props.options.length
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : e.key in STEP ? (i + STEP[e.key] + n) % n : -1
  if (to < 0) return
  // 这一下归这组选项：不再传给舞台的方向键导航
  e.preventDefault()
  e.stopPropagation()
  if (to === i) return
  emit('update:modelValue', props.options[to].value)
  void nextTick(() => root.value?.querySelectorAll<HTMLElement>('[role="radio"]')[to]?.focus())
}
</script>

<template>
  <div
    ref="root"
    class="seg"
    :class="{ cols, iconic: options.some((o) => o.icon) }"
    role="radiogroup"
    :style="cols ? { '--cols': cols } : undefined"
    @pointerdown="onPointerDown"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
  >
    <button
      v-for="(o, i) in options"
      :key="o.value"
      type="button"
      role="radio"
      :aria-checked="o.value === modelValue"
      :tabindex="i === stop ? 0 : -1"
      :class="{ on: o.value === modelValue }"
      :title="o.title ? t(o.title) : undefined"
      @click="emit('update:modelValue', o.value)"
      @keydown="onKey($event, i)"
    >
      <Icon v-if="o.icon" :icon="o.icon" :size="18" />
      {{ t(o.label) }}
    </button>
  </div>
</template>
