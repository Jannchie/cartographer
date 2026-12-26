<script setup lang="ts" generic="K extends string">
import type { Icon as IconDef } from '@jannchie/icons'
import { RTabs } from '@roku-ui/vue'
import { computed } from 'vue'
import { defineStrings } from '../../i18n'
import { t } from '../i18n'
import { drawn } from './drawn'
import { releaseFocus } from './focus'

defineStrings([['面板分页', 'Panel sections', 'パネルの分類']])

/** 侧边栏顶部的分页：图标在上、短名称在下，等宽排满 */
const props = defineProps<{ tabs: { id: K; label: string; icon: IconDef<string> }[] }>()
const model = defineModel<K>({ required: true })
const options = computed(() => props.tabs.map((tb) => ({ value: tb.id, label: t(tb.label), icon: drawn(tb.icon) })))
</script>

<template>
  <RTabs v-model="model" class="ptabs" :options="options" :label="t('面板分页')" @click="releaseFocus" />
</template>
