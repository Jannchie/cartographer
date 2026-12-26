<script setup lang="ts">
import { IconRedo, IconUndo } from '@jannchie/icons'
import { RButton } from '@roku-ui/vue'
import { t } from '../i18n'
import type { UndoStack } from '../undo'
import { drawn } from './drawn'

/** 侧栏里并排的撤销、重做：没有可退、可进的就灰着 */
defineProps<{ stack: Pick<UndoStack<unknown>, 'undoCount' | 'redoCount'> }>()
defineEmits<{ undo: []; redo: [] }>()
</script>

<template>
  <div class="pair">
    <RButton :icon="drawn(IconUndo)" :disabled="!stack.undoCount" :title="t('撤销（Ctrl+Z）')" @click="$emit('undo')">{{ t('撤销') }}</RButton>
    <RButton :icon="drawn(IconRedo)" :disabled="!stack.redoCount" :title="t('重做（Ctrl+Shift+Z）')" @click="$emit('redo')">{{ t('重做') }}</RButton>
  </div>
</template>
