<script lang="ts">
import type { Icon as IconDef } from '@jannchie/icons'

/**
 * 菜单里的一项。
 * - done：做完没有别的动静的项（复制链接），做成后弹出这句话；run 返回 false 表示没做成，不弹
 * - off：这一项现在做不了时返回原因（点它弹出原因），做得了返回 false
 */
export interface ExportItem {
  label: string
  icon?: IconDef<string>
  run: () => unknown
  done?: string
  off?: () => string | false
}
</script>

<script setup lang="ts">
import { IconDownload } from '@jannchie/icons'
import { RButton, useMenu, useToast } from '@roku-ui/vue'
import { t } from '../i18n'
import { drawn } from './drawn'

/** 导出：一枚图标按钮，点开格式菜单（放在面板底部生成按钮旁） */
const props = defineProps<{ items: ExportItem[] }>()
const menu = useMenu()
const toast = useToast()

async function pick(it: ExportItem) {
  const why = it.off?.()
  if (why) toast.show(t(why))
  else if ((await it.run()) !== false && it.done) toast.show(t(it.done))
}
function open(e: MouseEvent) {
  menu.openFromAnchor(
    e.currentTarget as HTMLElement,
    props.items.map((it) => ({ id: it.label, label: t(it.label), icon: it.icon && drawn(it.icon), onSelect: () => pick(it) })),
  )
}
</script>

<template>
  <RButton variant="secondary" size="lg" :icon="drawn(IconDownload)" :label="t('导出')" aria-haspopup="menu" @click="open" />
</template>
