<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '../i18n'

/**
 * 浮层的外壳：半透明的遮罩加一张居中的纸。点遮罩或按 Esc 关闭（向外发 close）；
 * 内容（标题栏用 .modal-head / .modal-actions / .modal-close 这几个通用的类）由调用方放进来。
 * 打开时焦点移进浮层、Tab 在浮层里循环，关闭时焦点回到打开它的控件；
 * 打开期间舞台的快捷键让位（见 render/keys.ts 的 isTypingTarget）
 */
const props = defineProps<{ open: boolean; label: string }>()
const emit = defineEmits<{ close: [] }>()

const sheet = ref<HTMLElement>()
let opener: HTMLElement | null = null

const focusable = () => [...(sheet.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, a[href], [tabindex]:not([tabindex="-1"])') ?? [])].filter((el) => el.getClientRects().length)
function onKey(e: KeyboardEvent) {
  // 浮层里的控件自己用掉了 Esc（改名的输入框取消编辑）就不关
  if (e.key === 'Escape' && !e.defaultPrevented) {
    e.preventDefault()
    emit('close')
    return
  }
  if (e.key !== 'Tab') return
  const items = focusable()
  if (!items.length) return
  const at = items.indexOf(document.activeElement as HTMLElement)
  const inside = sheet.value?.contains(document.activeElement)
  if (e.shiftKey ? at <= 0 : at === items.length - 1 || !inside) {
    e.preventDefault()
    items[e.shiftKey ? items.length - 1 : 0].focus()
  }
}
watch(
  () => props.open,
  (v) => {
    if (v) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
      window.addEventListener('keydown', onKey)
      void nextTick(() => sheet.value?.focus({ preventScroll: true }))
    } else {
      window.removeEventListener('keydown', onKey)
      // 打开它的控件还在页面上就把焦点还回去
      if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true })
      opener = null
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-if="open" class="modal" @pointerdown.self="emit('close')">
    <section ref="sheet" class="modal-sheet" role="dialog" aria-modal="true" tabindex="-1" :aria-label="t(label)">
      <slot />
    </section>
  </div>
</template>
