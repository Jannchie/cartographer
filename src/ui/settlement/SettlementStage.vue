<script setup lang="ts">
import { IconArrowLeft, IconDiorama, IconMap, IconRegion, type Icon as IconDef } from '@jannchie/icons'
import { computed, onMounted, ref } from 'vue'
import { lang } from '../../i18n'
import type { SettleRegion } from '../../settlement/regions'
import { langRef, t } from '../i18n'
import Icon from '../kit/Icon.vue'
import Loading from '../kit/Loading.vue'
import Notices from '../kit/Notices.vue'
import Probe from '../kit/Probe.vue'
import RegionOverlay from '../kit/RegionOverlay.vue'
import SettlementTimeline from './SettlementTimeline.vue'
import { app } from '../app'
import { narrow } from '../sheet'
import ViewControls, { UNDO_REDO, orbitShortcuts, paperShortcuts } from '../kit/ViewControls.vue'
import { commitRegions, homeView, mountSettlement, northView, regionCheckpoint, selectRegion, setMode, ss, tiltView, toggleTour, zoomView, type SettleMode } from './settlement'

const host = ref<HTMLElement>()
const town = ref<HTMLElement>()
onMounted(() => mountSettlement(host.value!, town.value!))

const MODES: { id: SettleMode; label: string; icon: IconDef<string> }[] = [
  { id: 'map', label: '地图', icon: IconMap },
  { id: 'areas', label: '区域', icon: IconRegion },
  { id: 'sandbox', label: '沙盘', icon: IconDiorama },
]
/** 区域叠加层要的名字与大小 */
const regionInfo = (r: SettleRegion) => {
  void langRef.value
  return { label: r.name[lang], size: r.size }
}
const hint = computed(() =>
  ss.mode === 'areas'
    ? '点选区域 · 拖顶点改边界 · 拖边中点加顶点 · 双击顶点删除 · 拖名字挪注记 · Ctrl+Z 撤销'
    : ss.mode === 'sandbox' && ss.touring
      ? '自动运镜中 · → 下一个镜头 · 拖动或 Esc 交还手动'
      : '',
)
const shortcuts = computed(() => (ss.mode === 'sandbox' ? orbitShortcuts(false) : ss.mode === 'areas' ? [...paperShortcuts(false), UNDO_REDO] : paperShortcuts(false)))
</script>

<template>
  <main class="stage">
    <div ref="host" class="view paper-view" :class="{ hidden: ss.mode === 'sandbox' }">
      <RegionOverlay
        v-if="ss.mode === 'areas'"
        :regions="ss.regions"
        :info="regionInfo"
        :selected="ss.regionSel"
        :view="ss.paper"
        @select="selectRegion"
        @checkpoint="regionCheckpoint"
        @commit="commitRegions()"
      />
    </div>
    <!-- 沙盘：第一次进入时才创建 WebGL（见 settlement.ts 的 showTown） -->
    <div ref="town" class="view" :class="{ hidden: ss.mode !== 'sandbox' }"></div>
    <div v-if="ss.no3d && ss.mode === 'sandbox'" class="no3d">
      <Icon :icon="IconDiorama" :size="32" weight="light" />
      <h3>{{ t('3D 沙盘不可用') }}</h3>
      <p>{{ t('浏览器没能创建 WebGL，多半是显卡加速被停用了。完全退出浏览器再重新打开通常就能恢复；在 Chrome 里可以打开 chrome://gpu 查看状态。地图与区域不受影响。') }}</p>
    </div>
    <div class="neatline" aria-hidden="true"></div>
    <nav class="view-tabs" role="tablist">
      <button v-for="m in MODES" :key="m.id" type="button" role="tab" :aria-selected="ss.mode === m.id" :class="{ on: ss.mode === m.id }" :title="t(m.label)" @click="setMode(m.id)">
        <Icon :icon="m.icon" :size="16" /><span>{{ t(m.label) }}</span>
      </button>
    </nav>
    <SettlementTimeline />
    <!-- 地图的悬停读数画在图廓里（见 settlement.ts 的 probeCard），沙盘与窄屏用浮层 -->
    <Probe :data="ss.mode === 'sandbox' || narrow ? ss.probe : null" />
    <Notices v-model="ss.notices" />
    <div v-if="hint" class="hint">{{ t(hint) }}</div>
    <!-- 从世界地图进来的城：一步回到世界 -->
    <button v-if="ss.from >= 0" type="button" class="back" :title="t('世界地图')" @click="app.module = 'world'"><Icon :icon="IconArrowLeft" :size="14" />{{ t('世界地图') }}</button>
    <button v-if="ss.mode === 'sandbox' && !ss.no3d && !ss.loading.show" type="button" class="tour" :class="{ on: ss.touring }" :title="t('自动运镜俯瞰浏览（T）')" @click="toggleTour">
      <i aria-hidden="true"></i>{{ t(ss.touring ? '停止巡览' : '巡览') }}
    </button>
    <ViewControls
      v-if="!(ss.no3d && ss.mode === 'sandbox')"
      :active="app.module === 'settlement'"
      :shortcuts="shortcuts"
      :compass="ss.mode === 'sandbox' ? ss.compass : null"
      @zoom="zoomView"
      @home="homeView"
      @north="northView"
      @tilt="tiltView"
    />
    <Loading :show="ss.loading.show" title="正在营建" :stage="ss.loading.stage" />
  </main>
</template>
