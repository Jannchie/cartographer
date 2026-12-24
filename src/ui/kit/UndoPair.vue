<script setup lang="ts">
import { IconRedo, IconUndo } from '@jannchie/icons'
import { t } from '../i18n'
import type { UndoStack } from '../undo'
import Icon from './Icon.vue'

/** 侧栏里并排的撤销、重做：没有可退、可进的就灰着 */
defineProps<{ stack: Pick<UndoStack<unknown>, 'undoCount' | 'redoCount'> }>()
defineEmits<{ undo: []; redo: [] }>()
</script>

<template>
  <div class="pair">
    <button type="button" :disabled="!stack.undoCount" :title="t('撤销（Ctrl+Z）')" @click="$emit('undo')"><Icon :icon="IconUndo" :size="14" />{{ t('撤销') }}</button>
    <button type="button" :disabled="!stack.redoCount" :title="t('重做（Ctrl+Shift+Z）')" @click="$emit('redo')"><Icon :icon="IconRedo" :size="14" />{{ t('重做') }}</button>
  </div>
</template>
