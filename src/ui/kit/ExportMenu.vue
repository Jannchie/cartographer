<script lang="ts">
import type { Icon as IconDef } from '@jannchie/icons'

/**
 * 菜单里的一项。
 * - done：做完没有别的动静的项（复制链接），在原处显示这句话片刻再收起；run 返回 false 表示没做成，直接收起
 * - off：这一项现在做不了时返回原因（点它只在原处显示原因），做得了返回 false
 */
export interface ExportItem {
  label: string
  title?: string
  icon?: IconDef<string>
  run: () => unknown
  done?: string
  off?: () => string | false
}
</script>

<script setup lang="ts">
import { IconDownload } from '@jannchie/icons'
import { onBeforeUnmount, ref, watch } from 'vue'
import { t } from '../i18n'
import Icon from './Icon.vue'

/**
 * 导出：一枚图标按钮，点开向上弹出格式菜单（放在面板底部生成按钮旁）。
 * 点菜单项导出并收起；点别处或按 Esc 收起。
 */
defineProps<{ items: ExportItem[] }>()

const open = ref(false)
const root = ref<HTMLElement>()
/** 正在原处显示一句话的那一项 */
const said = ref<{ label: string; text: string } | null>(null)
let sayTimer = 0
function say(label: string, text: string, ms: number) {
  said.value = { label, text }
  clearTimeout(sayTimer)
  sayTimer = window.setTimeout(() => (open.value = false), ms)
}
function onDoc(e: PointerEvent) {
  if (!root.value?.contains(e.target as Node)) open.value = false
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}
watch(open, (o) => {
  if (o) {
    document.addEventListener('pointerdown', onDoc, true)
    document.addEventListener('keydown', onKey)
  } else {
    document.removeEventListener('pointerdown', onDoc, true)
    document.removeEventListener('keydown', onKey)
    clearTimeout(sayTimer)
    said.value = null
  }
})
onBeforeUnmount(() => (open.value = false))
async function pick(it: ExportItem) {
  const why = it.off?.()
  if (why) return say(it.label, why, 2600)
  if (!it.done) {
    open.value = false
    it.run()
    return
  }
  if ((await it.run()) === false) open.value = false
  else say(it.label, it.done, 1200)
}
</script>

<template>
  <div ref="root" class="export-menu" :class="{ open }">
    <button type="button" class="export-btn" :title="t('导出')" :aria-label="t('导出')" aria-haspopup="menu" :aria-expanded="open" @click="open = !open">
      <Icon :icon="IconDownload" :size="18" />
    </button>
    <Transition name="pop">
      <div v-if="open" class="export-list" role="menu">
        <button v-for="it in items" :key="it.label" type="button" role="menuitem" :class="{ off: it.off?.() }" :aria-disabled="!!it.off?.()" :title="it.title ? t(it.title) : undefined" @click="pick(it)">
          <Icon v-if="it.icon" :icon="it.icon" :size="14" /><span aria-live="polite">{{ t(said?.label === it.label ? said.text : it.label) }}</span>
        </button>
      </div>
    </Transition>
  </div>
</template>
