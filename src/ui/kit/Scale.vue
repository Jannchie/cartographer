<script setup lang="ts">
import { RSlider } from '@roku-ui/vue'
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { t } from '../i18n'

/**
 * 一行滑杆：名称、滑杆、读数。拖动、键盘、触屏与复位由组件库的 RSlider 处理，这里补上：
 * - 点读数可直接输入数值（读数是百分比的按百分数输入）；聚焦滑杆时按 Enter 也可以
 * - 聚焦时滚轮微调（不抢面板滚动）
 * - 双击名称或读数同样回到复位值 reset。生成参数的复位值是当前生成结果所用的值（resetTip 换成相应的提示），显示选项的是默认值
 * - 跨零的量（气温偏移、曝光）从零点往两边填充
 * - log：对数刻度（人口这类跨几个数量级的量），数值取两位有效数字
 */
const props = withDefaults(
  defineProps<{
    label: string
    min: number
    max: number
    step: number
    modelValue: number
    fmt?: (v: number) => string
    reset?: number
    title?: string
    log?: boolean
    resetTip?: string
  }>(),
  { resetTip: '双击恢复默认' },
)
const emit = defineEmits<{ 'update:modelValue': [v: number]; change: [v: number] }>()

const show = (v: number) => (props.fmt ? props.fmt(v) : String(v))
const tip = computed(() => {
  const parts = [props.title ? t(props.title) : '']
  if (props.reset !== undefined) parts.push(`${t(props.resetTip)} · ${show(props.reset)}`)
  return parts.filter(Boolean).join('\n')
})

function round(v: number) {
  if (!props.log || v === props.reset) return v
  const digit = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1)
  return Math.min(props.max, Math.max(props.min, Math.round(v / digit) * digit))
}
const value = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', round(v)),
})
function put(v: number) {
  value.value = v
  emit('change', round(v))
}
function restore() {
  clearTimeout(editTimer)
  if (props.reset !== undefined && props.reset !== props.modelValue) put(props.reset)
}

/** 滚轮的一格等于键盘的一步：交给滑块自己的按键处理 */
function onWheel(e: WheelEvent) {
  const thumb = document.activeElement
  if (!(e.currentTarget as HTMLElement).contains(thumb)) return
  e.preventDefault()
  thumb!.dispatchEvent(new KeyboardEvent('keydown', { key: e.deltaY < 0 ? 'ArrowUp' : 'ArrowDown', shiftKey: e.shiftKey, bubbles: true }))
}

// —— 直接输入 ——
const editor = ref<HTMLInputElement>()
const editing = ref(false)
const draft = ref('')
/** 输入的数是内部值的多少倍 */
const unit = computed(() => (show(props.max).endsWith('%') ? 100 : 1))
const decimals = computed(() => String(props.step).split('.')[1]?.length ?? 0)
/** 单击读数稍等再进入编辑：期间若是双击，则按复位处理 */
let editTimer = 0
function clickValue() {
  clearTimeout(editTimer)
  editTimer = window.setTimeout(startEdit, 240)
}
function startEdit() {
  draft.value = String(+(props.modelValue * unit.value).toFixed(Math.max(0, decimals.value - Math.round(Math.log10(unit.value)))))
  editing.value = true
  nextTick(() => editor.value?.select())
}
function finishEdit(apply: boolean) {
  if (!editing.value) return
  editing.value = false
  const n = parseFloat(draft.value.replace(/[^\d.eE+-]/g, ''))
  if (!apply || !Number.isFinite(n)) return
  const steps = Math.round((n / unit.value - props.min) / props.step)
  put(Math.min(props.max, Math.max(props.min, +(props.min + steps * props.step).toFixed(decimals.value))))
}
onBeforeUnmount(() => clearTimeout(editTimer))
</script>

<template>
  <div class="dial" :title="tip">
    <span class="field-name" @dblclick="restore">{{ t(label) }}</span>
    <RSlider
      v-model="value as number"
      :label="t(label)"
      :min="min"
      :max="max"
      :step="step"
      :scale="log ? 'log' : 'linear'"
      :origin="!log && min < 0 && max > 0 ? 0 : undefined"
      :marks="reset === undefined ? undefined : [reset]"
      :reset-to="reset"
      :format="show"
      @change="(v) => emit('change', round(v as number))"
      @wheel="onWheel"
      @keydown.enter.prevent="startEdit"
    />
    <input
      v-if="editing"
      ref="editor"
      v-model="draft"
      class="dial-input"
      inputmode="decimal"
      :aria-label="t(label)"
      @keydown.enter.prevent="finishEdit(true)"
      @keydown.esc.prevent="finishEdit(false)"
      @blur="finishEdit(true)"
    />
    <output v-else :title="t('点击输入数值')" @click="clickValue" @dblclick="restore">{{ show(modelValue) }}</output>
  </div>
</template>
