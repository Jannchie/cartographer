<script setup lang="ts">
import { IconDices, IconUndo } from '@jannchie/icons'
import { RButton } from '@roku-ui/vue'
import { defineStrings } from '../../i18n'
import { t } from '../i18n'
import { drawn } from './drawn'

/** 种子旁的两个按钮：随机一个，以及退回随机之前的那一个（没有可退的就灰着，按钮不来回跳位） */
defineProps<{ title: string; canBack: boolean }>()
defineEmits<{ roll: []; back: [] }>()

defineStrings([['退回随机之前的那一个（Shift+R）', 'Back to the one before (Shift+R)', 'ひとつ前に戻す（Shift+R）']])
</script>

<template>
  <div class="dice-pair">
    <RButton size="sm" :icon="drawn(IconUndo)" :disabled="!canBack" :label="t('退回随机之前的那一个（Shift+R）')" @click="$emit('back')" />
    <RButton size="sm" :icon="drawn(IconDices)" :title="title" @click="$emit('roll')">{{ t('随机') }}</RButton>
  </div>
</template>
