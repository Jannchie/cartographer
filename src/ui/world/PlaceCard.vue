<script lang="ts">
import { defineStrings } from '../../i18n'

defineStrings([
  ['进入城镇', 'Enter town', '町に入る'],
  ['飞到此处', 'Fly here', 'ここへ飛ぶ'],
])
</script>

<script setup lang="ts">
import { IconX } from '@jannchie/icons'
import { computed } from 'vue'
import { placeName } from '../../i18n'
import { fromWorld } from '../../settlement/fromWorld'
import { cultures } from '../../settlement/culture'
import { langRef, t } from '../i18n'
import Icon from '../kit/Icon.vue'
import { enterPlace } from '../settlement/settlement'
import { flyToPlace, getWorld, selectPlace, ws } from './world'

/** 点选的城镇：名称、规模与所属，直接进入它的聚落图 */
const info = computed(() => {
  // 先读下标：世界本身不是响应式的，没有它就短路的话选中时不会重算
  const at = ws.place
  const w = getWorld()
  const l = w?.labels[at]
  if (!w || !l) return null
  void langRef.value
  const p = fromWorld(w, l)
  const pl = w.political
  const i = Math.round(l.y) * w.W + Math.round(l.x)
  const county = pl ? pl.counties[pl.county[i]] : undefined
  const rows: [string, string][] = [['人口', (p.population ?? 0).toLocaleString('en-US')]]
  if (p.culture) rows.push(['文明', t(cultures.get(p.culture).name)])
  if (county && county.realm >= 0) rows.push(['国家', placeName(w.realms[county.realm])])
  return { name: placeName(l), kind: l.kind === 'capital' ? '都城' : '城镇', rows }
})
</script>

<template>
  <Transition name="probe">
    <section v-if="info" class="place-card" :aria-label="info.name">
      <header>
        <h3>{{ info.name }}</h3>
        <span>{{ t(info.kind) }}</span>
        <button type="button" :aria-label="t('关闭')" @click="selectPlace(-1)"><Icon :icon="IconX" :size="14" /></button>
      </header>
      <div v-for="[k, v] in info.rows" :key="k" class="probe-row">
        <span>{{ t(k) }}</span><i></i><b>{{ v }}</b>
      </div>
      <div class="place-acts">
        <button type="button" class="go" @click="enterPlace(ws.place, ws.mode === '3d')">{{ t('进入城镇') }}</button>
        <button v-if="ws.mode === '3d'" type="button" @click="flyToPlace()">{{ t('飞到此处') }}</button>
      </div>
    </section>
  </Transition>
</template>
