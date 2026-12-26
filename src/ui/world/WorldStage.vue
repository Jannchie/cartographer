<script setup lang="ts">
import { IconDiorama, IconEdit, IconHologram, IconMap, type Icon as IconDef } from '@jannchie/icons'
import { computed, onMounted, ref } from 'vue'
import { t } from '../i18n'
import Icon from '../kit/Icon.vue'
import Loading from '../kit/Loading.vue'
import Notices from '../kit/Notices.vue'
import Probe from '../kit/Probe.vue'
import RegionOverlay from '../kit/RegionOverlay.vue'
import { isFeatureArea, isWaterArea, type Area } from '../../gen/areas'
import { placeName } from '../../i18n'
import { langRef } from '../i18n'
import { app } from '../app'
import ViewControls, { UNDO_REDO, editShortcuts, holoShortcuts, orbitShortcuts, paperShortcuts } from '../kit/ViewControls.vue'
import PlaceCard from './PlaceCard.vue'
import { areaCheckpoint, commitAreas, getWorld, homeView, mountWorld, northView, selectArea, setMode, tiltView, toggleTour, ws, zoomView, type Mode } from './world'

const stage = ref<HTMLElement>()
const v3 = ref<HTMLElement>()
const vh = ref<HTMLElement>()
const v2 = ref<HTMLElement>()
const ve = ref<HTMLElement>()
onMounted(() => mountWorld({ stage: stage.value!, v3: v3.value!, vh: vh.value!, v2: v2.value!, ve: ve.value! }))

/** 区域叠加层要的名字、大小与是否水域 */
const areaInfo = (a: Area) => {
  void langRef.value
  return { label: placeName(a), size: a.cells, water: isWaterArea(a.kind) || a.kind === 'lake', feature: isFeatureArea(a.kind) }
}

const MODES: { id: Mode; label: string; icon: IconDef<string> }[] = [
  { id: '2d', label: '纸图', icon: IconMap },
  { id: '3d', label: '3D 沙盘', icon: IconDiorama },
  { id: 'holo', label: '全息', icon: IconHologram },
  { id: 'edit', label: '编辑', icon: IconEdit },
]
/** 区域编辑是纸图上的一个子状态：舞台标签里算作纸图 */
const stageTab = computed(() => (ws.mode === 'areas' ? '2d' : ws.mode))
/** 要照着做的视图（改区域、编辑、巡览中）留一行说明；浏览用的操作收在快捷键表里 */
const hint = computed(() =>
  ws.mode === '3d'
    ? ws.touring
      ? '自动运镜中 · → 下一个镜头 · 拖动或 Esc 交还手动'
      : ''
    : ws.mode === 'areas'
      ? '点选区域 · 拖顶点改边界 · 拖边中点加顶点 · 双击顶点删除 · 拖名字挪注记 · Ctrl+Z 撤销'
      : ws.mode !== 'edit'
        ? ''
        : ws.tool === 'lasso'
          ? '拖动圈出陆地 · 按住 Alt 圈出海洋 · 右键或 Shift 拖动平移 · Ctrl+Z 撤销'
          : ws.tool === 'ridge'
            ? '拖动画山脉脊线 · 点选山脉后拖动整条或拖顶点 · Delete 删除 · 右键或 Shift 拖动平移 · Ctrl+Z 撤销'
            : '左键绘制 / 选取 · 右键或 Shift 拖动平移 · 滚轮缩放 · Alt+滚轮 画笔大小 · Ctrl+Z 撤销',
)
const shortcuts = computed(() =>
  ws.mode === '3d' ? orbitShortcuts(true) : ws.mode === 'holo' ? holoShortcuts : ws.mode === 'edit' ? editShortcuts : ws.mode === 'areas' ? [...paperShortcuts(false), UNDO_REDO] : paperShortcuts(true),
)
/**
 * 纸图上选中城镇的圈：舞台上的叠加层，跟着纸图的平移缩放走，出了图框就不画。
 * 不进纸图的绘制，导出的图里没有它
 */
const ring = computed(() => {
  // 先读下标与视图：世界本身不是响应式的，没有它就短路的话之后不会重算
  const at = ws.place
  const P = ws.paper
  const l = ws.mode === '2d' ? getWorld()?.labels[at] : undefined
  if (!l) return null
  const x = P.x + (P.M + l.x * P.S) * P.k
  const y = P.y + (P.M + l.y * P.S) * P.k
  const f = P.frame
  return x < f.x || y < f.y || x > f.x + f.w || y > f.y + f.h ? null : { transform: `translate(${x}px, ${y}px)` }
})
</script>

<template>
  <main ref="stage" class="stage">
    <div ref="v3" class="view" :class="{ hidden: ws.mode !== '3d' }"></div>
    <div ref="vh" class="view holo-view" :class="{ hidden: ws.mode !== 'holo' }"></div>
    <div v-if="ws.no3d && (ws.mode === '3d' || ws.mode === 'holo')" class="no3d">
      <Icon :icon="IconDiorama" :size="32" weight="light" />
      <h3>{{ t('3D 沙盘不可用') }}</h3>
      <p>{{ t('浏览器没能创建 WebGL，多半是显卡加速被停用了。完全退出浏览器再重新打开通常就能恢复；在 Chrome 里可以打开 chrome://gpu 查看状态。纸图与编辑不受影响。') }}</p>
    </div>
    <div ref="v2" class="view paper-view" :class="{ hidden: ws.mode !== '2d' && ws.mode !== 'areas' }">
      <RegionOverlay
        v-if="ws.mode === 'areas'"
        :regions="ws.areas"
        :info="areaInfo"
        :selected="ws.areaSel"
        :view="ws.paper"
        @select="selectArea"
        @checkpoint="areaCheckpoint"
        @commit="commitAreas"
      />
      <i v-if="ring" class="place-ring" :style="ring" aria-hidden="true"></i>
    </div>
    <div ref="ve" class="view edit-view" :class="{ hidden: ws.mode !== 'edit' }"></div>
    <div class="neatline" aria-hidden="true"></div>
    <nav class="view-tabs" role="tablist">
      <button v-for="m in MODES" :key="m.id" type="button" role="tab" :aria-selected="stageTab === m.id" :class="{ on: stageTab === m.id }" :title="t(m.label)" @click="setMode(m.id)">
        <Icon :icon="m.icon" :size="16" /><span>{{ t(m.label) }}</span>
      </button>
    </nav>
    <Transition name="fade">
      <div v-if="ws.editStatus" class="status">{{ ws.editStatus }}</div>
    </Transition>
    <button v-if="ws.mode === '3d' && !ws.no3d && !ws.loading.show" type="button" class="tour" :class="{ on: ws.touring }" :title="t('自动运镜俯瞰浏览（T）')" @click="toggleTour">
      <i aria-hidden="true"></i>{{ t(ws.touring ? '停止巡览' : '巡览') }}
    </button>
    <!-- 纸图的悬停读数画在图廓里（见 world.ts 的 probeCard） -->
    <Probe :data="ws.mode === '2d' || ws.mode === 'areas' ? null : ws.probe" />
    <Notices v-model="ws.notices" />
    <div v-if="hint" class="hint">{{ t(hint) }}</div>
    <PlaceCard v-if="ws.mode === '2d' || ws.mode === '3d'" />
    <ViewControls
      v-if="!(ws.no3d && (ws.mode === '3d' || ws.mode === 'holo'))"
      :active="app.module === 'world'"
      :shortcuts="shortcuts"
      :compass="ws.mode === '3d' ? ws.compass : null"
      :zoomable="ws.mode !== 'holo'"
      @zoom="zoomView"
      @home="homeView"
      @north="northView"
      @tilt="tiltView"
    />
    <Loading :show="ws.loading.show" title="正在塑造世界" :stage="ws.loading.stage" :frac="ws.loading.frac" />
  </main>
</template>
