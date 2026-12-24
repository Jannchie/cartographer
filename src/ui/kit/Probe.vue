<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '../i18n'

/** 悬停探针：标题 + 带点线引导的读数表。指针到了它底下就让到另一边，拖动时隐去，不挡着正在看的地方 */
defineProps<{ data: { title: string; rows: [string, string][] } | null }>()

const card = ref<HTMLElement>()
const anchor = ref<HTMLElement>()
const away = ref(false)
const dragging = ref(false)
/** 靠近多少像素就让开 */
const NEAR = 24

let stage: HTMLElement | null = null
/** 停在右边时占的地方（让开之后仍按它判断，不然会来回跳） */
let home: DOMRect | null = null
let down: { x: number; y: number } | null = null

function onMove(e: PointerEvent) {
  if (e.pointerType === 'touch') return
  if (down && e.buttons && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) dragging.value = true
  if (!away.value) home = card.value?.getBoundingClientRect() ?? home
  away.value = !!home && e.clientX > home.left - NEAR && e.clientX < home.right + NEAR && e.clientY > home.top - NEAR && e.clientY < home.bottom + NEAR
}
const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY })
function onUp() {
  down = null
  dragging.value = false
}

onMounted(() => {
  stage = anchor.value!.parentElement
  // 捕获阶段：沙盘的镜头控制会接管指针事件
  stage?.addEventListener('pointermove', onMove, true)
  stage?.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
})
onBeforeUnmount(() => {
  stage?.removeEventListener('pointermove', onMove, true)
  stage?.removeEventListener('pointerdown', onDown, true)
  window.removeEventListener('pointerup', onUp, true)
  window.removeEventListener('pointercancel', onUp, true)
})
</script>

<template>
  <span ref="anchor" hidden></span>
  <Transition name="probe">
    <div v-if="data && !dragging" ref="card" class="probe" :class="{ away }">
      <div class="probe-title">{{ t(data.title) }}</div>
      <div v-for="[k, v] in data.rows" :key="k" class="probe-row">
        <span>{{ t(k) }}</span><i></i><b>{{ v }}</b>
      </div>
    </div>
  </Transition>
</template>
