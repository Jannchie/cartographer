<script lang="ts">
import { defineStrings } from '../../i18n'

defineStrings([
  ['视图', 'View', '表示'],
  ['转回正北', 'Face north', '北を上に'],
  ['放大', 'Zoom in', '拡大'],
  ['缩小', 'Zoom out', '縮小'],
  ['全景', 'Whole map', '全体を表示'],
  ['俯视', 'Top view', '真上から'],
  ['斜视', 'Tilted view', '斜めから'],
  ['全屏', 'Full screen', '全画面'],
  ['退出全屏', 'Exit full screen', '全画面を終了'],
  ['快捷键', 'Shortcuts', 'ショートカット'],
  ['关闭', 'Close', '閉じる'],
  // 按键与手势
  ['拖动', 'Drag', 'ドラッグ'],
  ['右键拖动', 'Right-drag', '右ドラッグ'],
  ['滚轮', 'Wheel', 'ホイール'],
  ['双击', 'Double-click', 'ダブルクリック'],
  ['点选城镇', 'Click a town', '町をクリック'],
  ['点选陆块', 'Click a landmass', '陸塊をクリック'],
  ['方向键', 'Arrow keys', '矢印キー'],
  ['空格', 'Space', 'スペース'],
  // 作用
  ['旋转', 'Rotate', '回転'],
  ['平移', 'Pan', '移動'],
  ['缩放', 'Zoom', 'ズーム'],
  ['飞到该处', 'Fly there', 'その場所へ'],
  ['查看，进入', 'Inspect, enter', '詳細・入る'],
  ['转向', 'Turn', '向きを変える'],
  ['俯仰', 'Tilt', '俯角'],
  ['加速', 'Move faster', '加速'],
  ['巡览', 'Tour', '巡覧'],
  ['随机种子', 'Random seed', 'ランダムシード'],
  ['退回随机之前', 'Back to the one before', 'ひとつ前に戻す'],
  ['性能读数', 'Performance readout', '性能表示'],
  ['锁定目标', 'Lock target', '目標をロック'],
  ['点选、道路、建筑、地形、拆除', 'Select, road, building, terrain, demolish', '選択・道路・建物・地形・取り壊し'],
  ['工具的子选项', 'Tool option', 'ツールの選択肢'],
  ['笔刷大小', 'Brush size', 'ブラシの大きさ'],
  ['生成到目标人口', 'Generate to the target population', '目標の人口まで生成'],
  ['拆掉选中的', 'Remove the selection', '選択を取り壊す'],
  ['Alt 滚轮', 'Alt + wheel', 'Alt + ホイール'],
  ['删除选中的', 'Delete the selection', '選択を削除'],
  ['撤销、重做', 'Undo, redo', '元に戻す・やり直し'],
])

/** 按键（多个写法各占一格）与作用 */
export type Shortcut = [keys: string[], what: string]

/** 撤销与重做（世界的编辑视图、区域视图） */
export const UNDO_REDO: Shortcut = [['Ctrl Z', 'Ctrl Shift Z'], '撤销、重做']
const COMMON: Shortcut[] = [
  [['F'], '全屏'],
  [['R'], '随机种子'],
  [['Shift R'], '退回随机之前'],
]
/** 三维沙盘的操作；places：能点选城镇 */
export const orbitShortcuts = (places: boolean): Shortcut[] => [
  [['拖动'], '旋转'],
  [['右键拖动'], '平移'],
  [['滚轮', '+ −'], '缩放'],
  [['双击'], '飞到该处'],
  ...(places ? ([[['点选城镇'], '查看，进入']] as Shortcut[]) : []),
  [['W A S D', '方向键'], '平移'],
  [['Q E'], '转向'],
  [['PgUp PgDn'], '俯仰'],
  [['Shift'], '加速'],
  [['Home'], '全景'],
  [['T'], '巡览'],
  ...COMMON,
  [['P'], '性能读数'],
]
/** 平面地图的操作 */
export const paperShortcuts = (places: boolean): Shortcut[] => [
  [['拖动', '方向键'], '平移'],
  [['滚轮', '+ −'], '缩放'],
  [['双击', '0'], '全景'],
  ...(places ? ([[['点选城镇'], '查看，进入']] as Shortcut[]) : []),
  ...COMMON,
]
/** 世界编辑视图的操作 */
export const editShortcuts: Shortcut[] = [
  [['右键拖动', '方向键'], '平移'],
  [['滚轮', '+ −'], '缩放'],
  [['0'], '全景'],
  [['Alt 滚轮'], '笔刷大小'],
  [['Delete'], '删除选中的'],
  UNDO_REDO,
  ...COMMON,
]
export const growShortcuts: Shortcut[] = [
  [['V R B T X'], '点选、道路、建筑、地形、拆除'],
  [['1 – 9'], '工具的子选项'],
  [['[ ]'], '笔刷大小'],
  [['G'], '生成到目标人口'],
  [['空格'], '播放'],
  [['H'], '标出手动'],
  [['Delete'], '拆掉选中的'],
  [['Ctrl Z', 'Ctrl Y'], '撤销、重做'],
  [['右键拖动', '方向键'], '平移'],
  [['滚轮', '+ −'], '缩放'],
  [['0'], '全景'],
  [['F'], '全屏'],
]
export const holoShortcuts: Shortcut[] = [
  [['拖动'], '旋转'],
  [['右键拖动'], '平移'],
  [['滚轮'], '缩放'],
  [['点选陆块'], '锁定目标'],
  ...COMMON,
]
</script>

<script setup lang="ts">
import { IconFitToScreen, IconFullscreen, IconFullscreenExit, IconKeyboard, IconMinus, IconPerspective, IconPlus, IconSquare, IconX } from '@jannchie/icons'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isTypingTarget } from '../../render/keys'
import { t } from '../i18n'
import Icon from './Icon.vue'

/**
 * 舞台右下角的视图控件：指北针、缩放、全景、俯视、全屏、快捷键表。
 * compass 给出时是三维视图（带指北针与俯视）；zoomable 为假时只留全屏与快捷键
 */
const props = withDefaults(
  defineProps<{ active: boolean; shortcuts: Shortcut[]; compass?: { deg: number; top: boolean } | null; zoomable?: boolean }>(),
  { compass: null, zoomable: true },
)
const emit = defineEmits<{ zoom: [k: number]; home: []; north: []; tilt: [] }>()

const root = ref<HTMLElement>()
const help = ref(false)
const full = ref(false)
const canFull = document.fullscreenEnabled
function toggleFull() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void root.value?.closest('.stage')?.requestFullscreen()
}
const onFull = () => (full.value = !!document.fullscreenElement)
function onKey(e: KeyboardEvent) {
  if (!props.active || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e)) return
  if (e.key === '?') help.value = !help.value
  else if (e.key === 'Escape' && help.value) help.value = false
  else if ((e.key === 'f' || e.key === 'F') && canFull && !e.repeat) toggleFull()
}
/** 点在表外面就收起 */
const onDown = (e: PointerEvent) => {
  if (help.value && !root.value?.contains(e.target as Node)) help.value = false
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', onDown, true)
  document.addEventListener('fullscreenchange', onFull)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', onDown, true)
  document.removeEventListener('fullscreenchange', onFull)
})
watch(() => props.active, () => (help.value = false))
</script>

<template>
  <div ref="root" class="vc">
    <Transition name="probe">
      <section v-if="help" class="vc-help" :aria-label="t('快捷键')">
        <header>
          <h3>{{ t('快捷键') }}</h3>
          <button type="button" :aria-label="t('关闭')" @click="help = false"><Icon :icon="IconX" :size="14" /></button>
        </header>
        <dl>
          <template v-for="([keys, what], i) in shortcuts" :key="i">
            <dt><kbd v-for="k in keys" :key="k">{{ t(k) }}</kbd></dt>
            <dd>{{ t(what) }}</dd>
          </template>
        </dl>
      </section>
    </Transition>
    <div class="vc-bar" role="toolbar" aria-orientation="vertical" :aria-label="t('视图')">
      <button v-if="compass" type="button" class="vc-compass" :title="t('转回正北')" :aria-label="t('转回正北')" @click="emit('north')">
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" :style="{ transform: `rotate(${compass.deg}deg)` }">
          <path d="M12 2.5 15.6 12H8.4Z" class="n" />
          <path d="M12 21.5 8.4 12h7.2Z" class="s" />
        </svg>
      </button>
      <template v-if="zoomable">
        <button type="button" class="vc-zoom" :title="`${t('放大')} (+)`" :aria-label="t('放大')" @click="emit('zoom', 1.6)"><Icon :icon="IconPlus" /></button>
        <button type="button" class="vc-zoom" :title="`${t('缩小')} (−)`" :aria-label="t('缩小')" @click="emit('zoom', 1 / 1.6)"><Icon :icon="IconMinus" /></button>
        <button type="button" :title="`${t('全景')} (${compass ? 'Home' : '0'})`" :aria-label="t('全景')" @click="emit('home')"><Icon :icon="IconFitToScreen" /></button>
      </template>
      <button v-if="compass" type="button" :title="t(compass.top ? '斜视' : '俯视')" :aria-label="t(compass.top ? '斜视' : '俯视')" @click="emit('tilt')">
        <Icon :icon="compass.top ? IconPerspective : IconSquare" />
      </button>
      <button v-if="canFull" type="button" :title="`${t(full ? '退出全屏' : '全屏')} (F)`" :aria-label="t(full ? '退出全屏' : '全屏')" @click="toggleFull">
        <Icon :icon="full ? IconFullscreenExit : IconFullscreen" />
      </button>
      <button type="button" class="vc-keys" :class="{ on: help }" :aria-expanded="help" :title="`${t('快捷键')} (?)`" :aria-label="t('快捷键')" @click="help = !help">
        <Icon :icon="IconKeyboard" />
      </button>
    </div>
  </div>
</template>
