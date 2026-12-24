<script setup lang="ts">
import { IconDices, IconUndo } from '@jannchie/icons'
import { defineStrings } from '../../i18n'
import { t } from '../i18n'
import Icon from './Icon.vue'

/** 种子旁的两个按钮：随机一个，以及退回随机之前的那一个（没有可退的就灰着，按钮不来回跳位） */
defineProps<{ title: string; canBack: boolean }>()
defineEmits<{ roll: []; back: [] }>()

defineStrings([['退回随机之前的那一个（Shift+R）', 'Back to the one before (Shift+R)', 'ひとつ前に戻す（Shift+R）']])
</script>

<template>
  <div class="dice-pair">
    <button type="button" class="dice" :disabled="!canBack" :title="t('退回随机之前的那一个（Shift+R）')" :aria-label="t('退回随机之前的那一个（Shift+R）')" @click="$emit('back')"><Icon :icon="IconUndo" :size="14" /></button>
    <button type="button" class="dice" :title="title" @click="$emit('roll')"><Icon :icon="IconDices" :size="14" />{{ t('随机') }}</button>
  </div>
</template>
