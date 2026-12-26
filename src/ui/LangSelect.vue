<script setup lang="ts">
import { RSelect } from '@roku-ui/vue'
import { LANGS, setLang, type Lang } from '../i18n'
import { langRef, t } from './i18n'

/** 面板里空间有限：语言用简写（下拉项与当前值一致，免得选中后宽度跳动） */
const SHORT: Record<Lang, string> = { zh: '中文', en: 'EN', ja: '日本語' }
const options = LANGS.map((l) => ({ value: l.id, label: SHORT[l.id] }))
</script>

<template>
  <RSelect :model-value="langRef" :options="options" :label="t('语言')" size="sm" align="end" @update:model-value="(l) => l && setLang(l)" />
</template>
