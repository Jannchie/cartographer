<script setup lang="ts">
import { IconLock, IconRefresh } from '@jannchie/icons'
import { RButton, RSwitch } from '@roku-ui/vue'
import { computed } from 'vue'
import { t, tl } from './i18n'
import { drawn } from './kit/drawn'
import Icon from './kit/Icon.vue'
import Sheet from './kit/Sheet.vue'
import { applyPlugins, openPlugins, pluginRows, plugins, pluginsDirty, togglePlugin } from './plugins'

/**
 * 插件面板：列出随应用提供的插件，逐个启停。开关只改面板里的选择，点「应用并重新载入」才存下并生效。
 * 不可停用的插件锁定；依赖没有启用的插件注明缺哪个
 */
const rows = computed(pluginRows)
const dirty = computed(pluginsDirty)
</script>

<template>
  <Sheet :open="plugins.open" label="插件" size="lg" @close="openPlugins(false)">
    <p class="plugins-note">{{ t('启用或停用随应用提供的内容。改动在重新载入页面后生效；已经生成的世界不受影响。') }}</p>
    <ul class="plugins-list">
      <li v-for="r in rows" :key="r.id" class="plugin-row" :class="{ off: !r.on }" :data-plugin="r.id">
        <div class="plugin-text">
          <strong>{{ tl(r.name) }}</strong>
          <span>{{ tl(r.desc) }}</span>
          <small v-if="r.on && r.missing.length" class="plugin-warn">{{ t('依赖的「{names}」没有启用，应用后它也不会启用', { names: r.missing.map(tl).join('、') }) }}</small>
        </div>
        <span v-if="r.required" class="plugin-locked" :title="t('不可停用：默认的选择用到它的内容')"><Icon :icon="IconLock" :size="13" />{{ t('不可停用') }}</span>
        <RSwitch v-else :model-value="r.on" :label="tl(r.name)" @update:model-value="(on) => togglePlugin(r.id, on)" />
      </li>
    </ul>
    <template #footer>
      <span v-if="!dirty" class="plugins-idle">{{ t('没有待应用的改动') }}</span>
      <RButton variant="primary" :icon="drawn(IconRefresh)" :disabled="!dirty" @click="applyPlugins()">{{ t('应用并重新载入') }}</RButton>
    </template>
  </Sheet>
</template>
