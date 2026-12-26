<script setup lang="ts">
import { IconDownload, IconFolderOpen, IconSave, IconTrash } from '@jannchie/icons'
import { RButton } from '@roku-ui/vue'
import { nextTick, ref } from 'vue'
import { lang } from '../../i18n'
import { t } from '../i18n'
import { drawn } from '../kit/drawn'
import Seg from '../kit/Seg.vue'
import Sheet from '../kit/Sheet.vue'
import * as W from './world'
import { ws } from './world'

/**
 * 新建与世界库：左栏按来源新建世界（随机生成、空白草图再选地形风格），
 * 右栏是保存过的世界（整个世界的数据），打开、改名、导出、删除；也从这里导入文件
 */
const style = ref(0)
const emit = defineEmits<{ import: [] }>()
const editing = ref<string | null>(null)
const draft = ref('')
const input = ref<HTMLInputElement[]>()

const fmtTime = (ms: number) => new Date(ms).toLocaleString(lang === 'zh' ? 'zh-CN' : lang, { dateStyle: 'medium', timeStyle: 'short' })

function startRename(id: string, name: string) {
  editing.value = id
  draft.value = name
  nextTick(() => input.value?.[0]?.select())
}
async function finishRename(apply: boolean) {
  const id = editing.value
  editing.value = null
  if (apply && id) await W.renameEntry(id, draft.value)
}
</script>

<template>
  <Sheet :open="ws.library.open" label="世界库" size="xl" @close="W.openLibrary(false)">
      <template #actions>
        <RButton size="sm" :icon="drawn(IconSave)" :disabled="ws.busy" :title="t('保存到世界库：存下整个世界的数据，打开时直接显示')" @click="W.saveWorld()">{{ t('保存') }}</RButton>
        <RButton v-if="ws.entry" size="sm" :icon="drawn(IconSave)" :disabled="ws.busy" @click="W.saveWorld(true)">{{ t('另存为新世界') }}</RButton>
        <RButton size="sm" :icon="drawn(IconFolderOpen)" @click="emit('import')">{{ t('导入文件…') }}</RButton>
      </template>
      <div class="library-body">
      <aside class="new-world">
        <h2>{{ t('新建世界') }}</h2>
        <p class="new-world-note">{{ t('新世界只生成自然地理；城镇、政区与交通在人文页添加。') }}</p>
        <div class="new-world-styles">
          <span>{{ t('地形风格') }}</span>
          <Seg :cols="3" label="地形风格" :options="W.PRESETS.map((x, i) => ({ value: i, label: x.name, title: x.desc }))" :model-value="style" @update:model-value="(i) => (style = i)" />
        </div>
        <button v-for="src in W.SOURCES" :key="src.id" type="button" class="new-world-source" :disabled="ws.busy" @click="W.createWorld(src.id, style)">
          <strong>{{ t(src.name) }}<small v-if="!src.p"> · {{ t(W.PRESETS[style].name) }}</small></strong>
          <span>{{ t(src.desc) }}</span>
        </button>
      </aside>
      <div class="library-main">
      <p v-if="!ws.library.items.length" class="library-empty">{{ t('还没有保存的世界。生成满意后点「保存」，世界会连同全部数据存进这里。') }}</p>
      <ul v-else class="library-grid">
        <li v-for="m in ws.library.items" :key="m.id" class="library-card" :class="{ current: ws.entry?.id === m.id }">
          <button type="button" class="library-thumb" @click="W.openEntry(m.id)">
            <img v-if="m.thumb" :src="m.thumb" alt="" />
            <span v-if="ws.entry?.id === m.id" class="library-badge">{{ t('当前') }}</span>
          </button>
          <div class="library-meta">
            <input
              v-if="editing === m.id"
              ref="input"
              class="input input--sm"
              v-model="draft"
              spellcheck="false"
              @keydown.enter.prevent="finishRename(true)"
              @keydown.esc.stop.prevent="finishRename(false)"
              @blur="finishRename(true)"
            />
            <strong v-else :title="t('双击改名')" @dblclick="startRename(m.id, m.name)">{{ m.name }}</strong>
            <small>{{ fmtTime(m.savedAt) }} · {{ m.W }}×{{ m.H }} · {{ m.seed }}</small>
          </div>
          <div class="library-card-actions">
            <RButton variant="ghost" size="sm" @click="W.openEntry(m.id)">{{ t('打开') }}</RButton>
            <RButton variant="ghost" size="sm" :icon="drawn(IconDownload)" @click="W.exportEntry(m.id)">{{ t('导出') }}</RButton>
            <RButton variant="ghost" size="sm" :icon="drawn(IconTrash)" @click="W.deleteEntry(m.id)">{{ t('删除') }}</RButton>
          </div>
        </li>
      </ul>
      </div>
      </div>
  </Sheet>
</template>
