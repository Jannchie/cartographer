<script setup lang="ts">
import {
  IconBrush,
  IconCloudRain,
  IconContinent,
  IconCursor,
  IconDices,
  IconDropletOff,
  IconEraser,
  IconMap,
  IconMapPinPlus,
  IconMountain,
  IconLock,
  IconPen,
  IconPlus,
  IconReset,
  IconRegion,
  IconShapes,
  IconSnowflake,
  IconSun,
  IconTerrainLower,
  IconTerrainRaise,
  IconTerrainSmooth,
  IconTrash,
  IconWand,
  IconWaves,
  type Icon as IconDef,
} from '@jannchie/icons'
import { computed, ref } from 'vue'
import type { EditTool, EditView } from '../../editor/editor'
import type { Label, WorldParams } from '../../gen/types'
import type { EarthRes } from '../../gen/earth/real'
import { isGlobe, SHAPE_PARAMS } from '../../gen/types'
import { atlasStyles } from '../../render/atlas'
import { FONT_PRESETS, themeById } from '../../render/atlas/styles'
import { LOOKS, QUALITIES, type Look } from '../../render/aerial/looks'
import { HOLO_PALETTES } from '../../render/holo/palettes'
import { DEFAULT_TIME, fmtTime } from '../../render/aerial/daylight'
import { placeName } from '../../i18n'
import { langRef, t } from '../i18n'
import Dropdown from '../kit/Dropdown.vue'
import Field from '../kit/Field.vue'
import Fold from '../kit/Fold.vue'
import Icon from '../kit/Icon.vue'
import Legend from '../kit/Legend.vue'
import Scale from '../kit/Scale.vue'
import Section from '../kit/Section.vue'
import SeedDice from '../kit/SeedDice.vue'
import UndoPair from '../kit/UndoPair.vue'
import Seg from '../kit/Seg.vue'
import Swatches from '../kit/Swatches.vue'
import Variant from '../kit/Variant.vue'
import AreaPanel from './AreaPanel.vue'
import * as W from './world'
import { latFmt, pct, ws } from './world'

const p = ws.params
/** 可选的世界观（按登记顺序）；命名风格的选项跟着当前的世界观 */
const SETTINGS = W.settingChoices()
const namingOpts = computed(() => W.namingOptions().map((n) => ({ value: n.id, label: n.label, desc: n.tip })))
const x100 = (v: number) => v.toFixed(2)
const signed = (d: number) => (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(d)}`

type NumKey = Exclude<keyof WorldParams, 'seed' | 'naming' | 'setting' | 'width' | 'height' | 'globe' | 'earth' | 'earthReal' | 'earthRes'>
type ScaleDef = { key: NumKey; label: string; min: number; max: number; step: number; fmt: (v: number) => string; inputScale?: number }
/** 滑杆的范围与地址里读来的参数共用一份（见 world.ts 的 PARAM_RANGE） */
const range = (k: keyof typeof W.PARAM_RANGE) => ({ min: W.PARAM_RANGE[k][0], max: W.PARAM_RANGE[k][1] })
const terrainScales: ScaleDef[] = [
  { key: 'landRatio', label: '陆地比例', ...range('landRatio'), step: 0.01, fmt: pct, inputScale: 100 },
  { key: 'plates', label: '板块数量', ...range('plates'), step: 1, fmt: (v) => String(v) },
  { key: 'mountains', label: '造山强度', ...range('mountains'), step: 0.05, fmt: x100 },
  { key: 'coastRoughness', label: '海岸破碎', ...range('coastRoughness'), step: 0.05, fmt: x100 },
  { key: 'erosion', label: '侵蚀风化', ...range('erosion'), step: 0.05, fmt: x100 },
  { key: 'latNorth', label: '北缘纬度', ...range('latNorth'), step: 1, fmt: latFmt },
  { key: 'latSouth', label: '南缘纬度', ...range('latSouth'), step: 1, fmt: latFmt },
]
const climateScales: ScaleDef[] = [
  { key: 'rainfall', label: '降水倍率', ...range('rainfall'), step: 0.05, fmt: x100 },
  { key: 'temperature', label: '气温偏移', ...range('temperature'), step: 0.5, fmt: (v) => `${v > 0 ? '+' : ''}${v}°` },
]
const RES = [
  { value: '768', label: '快', title: '768 × 480' },
  { value: '1024', label: '标准', title: '1024 × 640' },
  { value: '1536', label: '精细', title: '1536 × 960' },
]
// 区域图（中国）：按每格公里数给两档，精细一档与 1′ 地形数据同精度
const RES_REGION = [
  { value: '1450', label: '标准', title: '约 3.7 km / 格' },
  { value: '2890', label: '精细', title: '约 1.85 km / 格（1′，生成较慢）' },
]
// 分辨率只定宽度，高度随之推导（全球图还随纬度范围、区域图随投影范围，见 normalizeParams）
const res = computed({
  get: () => String(p.width),
  set: (v: string) => W.setParam('width', Number(v)),
})

const v = ws.view3d
const toggles3d = computed(() => [
  { label: '云层', on: v.clouds },
  { label: '空气感', on: v.haze },
  { label: '交通', on: v.roads, title: '道路与航线' },
  { label: '展台', on: v.stage },
  { label: '地名', on: v.labels },
])
const toggleKeys = ['clouds', 'haze', 'roads', 'stage', 'labels'] as const
const lookScales: { key: keyof Look; label: string; min: number; max: number; step: number; fmt: (v: number) => string; inputScale?: number }[] = [
  { label: '曝光', key: 'ev', min: -2, max: 2, step: 0.05, fmt: (x) => `${signed(2)(x)} EV` },
  { label: '色温', key: 'temp', min: -1, max: 1, step: 0.05, fmt: signed(2) },
  { label: '饱和度', key: 'saturation', min: 0, max: 2, step: 0.01, fmt: pct, inputScale: 100 },
  { label: '对比度', key: 'contrast', min: 0.5, max: 2, step: 0.01, fmt: pct, inputScale: 100 },
  { label: '褪色', key: 'fade', min: 0, max: 0.15, step: 0.005, fmt: (x) => pct(x / 0.15) },
  { label: '泛光', key: 'bloom', min: 0, max: 0.4, step: 0.01, fmt: (x) => pct(x / 0.4) },
  { label: '光晕', key: 'halation', min: 0, max: 1, step: 0.01, fmt: pct, inputScale: 100 },
  { label: '色差', key: 'aberration', min: 0, max: 4, step: 0.1, fmt: (x) => `${x.toFixed(1)} px` },
  { label: '暗角', key: 'vignette', min: 0, max: 1, step: 0.01, fmt: pct, inputScale: 100 },
  { label: '颗粒', key: 'grain', min: 0, max: 0.15, step: 0.005, fmt: (x) => pct(x / 0.15) },
  { label: '颗粒大小', key: 'grainSize', min: 1, max: 3, step: 0.1, fmt: (x) => `${x.toFixed(1)} px` },
]
const h = ws.holo
const holoToggles = computed(() => [
  { label: '地名', on: h.labels },
  { label: '读数界面', on: h.hud, title: '屏幕四周的任务读数与目标卡片' },
])
const holoKeys = ['labels', 'hud'] as const
const holoSwatches = HOLO_PALETTES.map((p) => ({ value: p.id, label: p.name }))
const lookBase = computed(() => LOOKS.find((l) => l.id === ws.lookId)?.look ?? LOOKS[0].look)

const atlasSwatches = atlasStyles.all().map((th) => ({ id: th.id, name: th.name, desc: th.desc, paper: `rgb(${th.paper.join(',')})`, ink: th.ink }))
// 晕滃线只在能画它的风格（航海图）里出现
const hasHachure = computed(() => !!themeById(ws.atlasStyle).hachure)
/** key 是图面选项；图饰单独存，没有 key */
const atlasToggles = computed((): { label: string; on: boolean; title?: string; key?: keyof typeof ws.atlasOpts }[] => [
  { label: '注记', on: ws.atlasOpts.labels, key: 'labels' },
  { label: '等高线', on: ws.atlasOpts.contours, key: 'contours' },
  { label: '经纬网', on: ws.atlasOpts.graticule, key: 'graticule' },
  ...(hasHachure.value ? [{ label: '晕滃线', on: ws.atlasOpts.hachures, title: '用短线顺坡排出山体，晕渲随之减淡', key: 'hachures' as const }] : []),
  { label: '图饰', on: ws.ornaments, title: '标题框、指北针与图例（导出的图总是带着）' },
])
function toggleAtlas(i: number) {
  const { key } = atlasToggles.value[i]
  if (key) W.setAtlasOpt(key, !ws.atlasOpts[key])
  else W.setOrnaments(!ws.ornaments)
}
const POLITICAL_OPTS = [
  { value: 'off', label: '无' },
  { value: 'realms', label: '国家' },
  { value: 'cultures', label: '文化' },
]
// 政区专题风格总要着色：不给"无"，选着"无"时显示它默认的模式
const politicalDefault = computed(() => themeById(ws.atlasStyle).politicalDefault)
const politicalOpts = computed(() => (politicalDefault.value ? POLITICAL_OPTS.slice(1) : POLITICAL_OPTS))
const fontOpts = FONT_PRESETS.map((f) => ({ value: f.id, label: f.name, title: f.desc }))
const politicalShown = computed(() => (ws.political === 'off' && politicalDefault.value ? politicalDefault.value : ws.political))

type ToolDef = { value: EditTool; label: string; title: string; icon: IconDef<string> }
// 编辑工具：按对象分组（通用 · 地形 · 气候 · 大洲），每组一行图标工具栏
const TOOLS: ToolDef[] = [
  { value: 'select', label: '选取', title: '选取、拖动地点；空白处拖动平移', icon: IconCursor },
  { value: 'place', label: '新增地点', title: '点击地图添加城镇', icon: IconMapPinPlus },
  { value: 'raise', label: '抬升', title: '抬高地形：海里画出陆地、平原上堆出山', icon: IconTerrainRaise },
  { value: 'lower', label: '下沉', title: '压低地形：挖出海湾、湖盆', icon: IconTerrainLower },
  { value: 'smooth', label: '抹平', title: '让地形变平缓', icon: IconTerrainSmooth },
  { value: 'warm', label: '升温', title: '提高气温', icon: IconSun },
  { value: 'cool', label: '降温', title: '降低气温', icon: IconSnowflake },
  { value: 'wet', label: '增雨', title: '增加降水', icon: IconCloudRain },
  { value: 'dry', label: '减雨', title: '减少降水', icon: IconDropletOff },
  { value: 'region', label: '大洲', title: '点选陆块建立大洲，或选中已有大洲', icon: IconContinent },
  { value: 'regionAdd', label: '划入', title: '画笔把陆地划入选中的大洲', icon: IconBrush },
  { value: 'regionErase', label: '移出', title: '画笔把陆地移出选中的大洲', icon: IconEraser },
]
const EDIT_VIEWS: { value: 'auto' | EditView; label: string }[] = [
  { value: 'auto', label: '随画笔切换' },
  { value: 'relief', label: '地貌' },
  { value: 'elevation', label: '海拔 · 等高线' },
  { value: 'temperature', label: '气温' },
  { value: 'rain', label: '降水' },
  { value: 'regions', label: '大洲' },
  { value: 'sketch', label: '草图' },
]
const KINDS: [Label['kind'], string][] = [
  ['capital', '首都'],
  ['city', '城镇'],
  ['continent', '大陆'],
  ['island', '岛屿'],
  ['ocean', '大洋'],
  ['sea', '海'],
  ['lake', '湖泊'],
  ['range', '山脉'],
  ['basin', '盆地'],
  ['desert', '沙漠'],
  ['forest', '森林'],
]
const EARTH_RES_OPTS = [
  { value: '15m', label: '0.25°', title: '1440 × 720 网格，约 28 km' },
  { value: '5m', label: '5′', title: '4320 × 2160 网格，约 9 km' },
]
// 规划草图的工具（有草图时显示在编辑工具上方）
const PLAN_TOOLS: { value: EditTool; label: string; title: string; icon: IconDef<string> }[] = [
  { value: 'lasso', label: '圈地', title: '拖动圈出一块陆地；按住 Alt 圈出海洋', icon: IconShapes },
  { value: 'land', label: '陆地', title: '画笔涂出陆地', icon: IconPen },
  { value: 'sea', label: '海洋', title: '画笔涂成海洋：挖出海湾、海峡', icon: IconWaves },
  { value: 'ridge', label: '山脉', title: '拖动画出山脉的走向；点选已有山脉可拖动、调高度与宽度', icon: IconMountain },
]
// 各阶段页里的工具：地形笔刷、气候笔刷、大洲划分（含选取自然地物名）、城镇
const toolsOf = (vs: EditTool[]) => vs.map((v) => TOOLS.find((x) => x.value === v)!)
const TERRAIN_TOOLS = toolsOf(['raise', 'lower', 'smooth'])
const CLIMATE_TOOLS = toolsOf(['warm', 'cool', 'wet', 'dry'])
const REGION_TOOLS = toolsOf(['select', 'region', 'regionAdd', 'regionErase'])
const TOWN_TOOLS = toolsOf(['select', 'place'])
const sourceName = computed(() => W.SOURCES.find((x) => x.id === W.currentSource())!.name)
const hasHuman = computed(() => !p.earthReal && p.settlements !== false)
const brushTool = computed(() => !['select', 'place', 'region', 'lasso', 'ridge'].includes(ws.tool))
const regionTool = computed(() => ws.tool.startsWith('region'))
const val = (e: Event) => (e.target as HTMLInputElement).value

/** 查找城镇：按三种语言的名字找（不分大小写），最多列八个 */
const townQuery = ref('')
const found = computed(() => {
  // 世界本身不是响应式的：换了世界（概览读数跟着换）、换了语言时重算
  void ws.info
  void langRef.value
  const q = townQuery.value.trim().toLowerCase()
  if (!q) return []
  return W.towns()
    .filter(({ l }) => [l.name, l.zh, l.ja ?? ''].some((n) => n.toLowerCase().includes(q)))
    .slice(0, 8)
    .map(({ i, l }) => ({ i, name: placeName(l), capital: l.kind === 'capital' }))
})
</script>

<template>
  <div class="panel-body">
    <!-- 种子与骰子在各页常驻（窄屏的半高抽屉里只占一行）；定稿说明与来源只在地形页 -->
    <div v-if="ws.tab !== 'stats'" class="world-head">
      <div v-if="ws.frozen && ws.tab === 'terrain'" class="frozen-note">
        <h3>{{ t('已定稿') }}<template v-if="ws.entry"> · {{ ws.entry.name }}</template></h3>
        <p>{{ t('地形已是数据，与种子无关：种子与地形参数不再起作用，地形画笔直接修改这份地形；气候、水系与人文层仍可调整与重算。') }}</p>
        <button type="button" class="link" :title="t('去掉定稿地形，重新由种子、参数与草图生成')" @click="W.unfreeze()">{{ t('解除定稿') }}</button>
      </div>
      <div class="seed" :class="{ locked: ws.frozen }">
        <input
          :value="p.seed"
          spellcheck="false"
          autocomplete="off"
          :placeholder="t('输入种子')"
          :title="t('同一种子总是生成同一个世界')"
          @input="p.seed = val($event); W.markDirty()"
          @keydown.enter="W.generate()"
        />
        <SeedDice :title="t('随机种子并生成（R）')" :can-back="W.seedTrail.undoCount > 0" @roll="W.randomSeed()" @back="W.rollBack()" />
      </div>
      <div v-if="ws.tab === 'terrain'" class="source">
        <span>{{ t('来源') }} · <b>{{ t(sourceName) }}</b></span>
        <button type="button" class="link" :title="t('换一种来源，或打开世界库里保存的世界')" @click="W.openLibrary()"><Icon :icon="IconPlus" :size="13" />{{ t('新建…') }}</button>
      </div>
    </div>

    <!-- 地形：预设、草图、地形方案、图幅、地形参数与地形笔刷 -->
    <Section v-show="ws.tab === 'terrain'">
      <Field v-if="!p.earth" label="地形风格" title="一键换一类世界的地形与气候参数，点「生成」后生效" :class="{ locked: ws.frozen }">
        <Dropdown :options="W.PRESETS.map((x, i) => ({ value: i, label: x.name, desc: x.desc }))" :model-value="ws.preset" placeholder="自定义" @update:model-value="W.applyPreset" />
      </Field>
      <div v-if="!p.earth && !ws.frozen" class="plan">
        <h3>{{ t('草图规划') }}</h3>
        <template v-if="!ws.sketch">
          <p class="plan-note">{{ t('画出大陆轮廓与山脉走向，其余细节按种子随机生成；之后随时改草图重算。') }}</p>
          <div class="pair">
            <button type="button" :title="t('从一片汪洋开始，圈出大陆')" @click="W.startSketch('blank')"><Icon :icon="IconShapes" :size="14" />{{ t('空白画布') }}</button>
            <button type="button" :title="t('以当前世界的海陆与主要山脉为底稿，在上面修改')" @click="W.startSketch('world')"><Icon :icon="IconMap" :size="14" />{{ t('当前世界') }}</button>
          </div>
        </template>
        <template v-else>
          <p class="plan-note">{{ t('草图生效中：大陆形状与山脉走向由草图决定，陆地比例不起作用，板块只产生次级山地。') }}</p>
          <Seg :cols="4" :options="PLAN_TOOLS" :model-value="ws.tool" @update:model-value="W.pickTool" />
          <div v-if="ws.range && ws.tool === 'ridge'" class="sub">
            <Scale label="山脉高度" :min="0.2" :max="2" :step="0.05" :reset="1" :fmt="x100" :model-value="ws.range.height" @update:model-value="(x) => W.setRange({ height: x })" />
            <Scale label="山体宽度" :min="20" :max="500" :step="10" :reset="140" :fmt="(x) => `${Math.round(x)} km`" :model-value="ws.range.width" @update:model-value="(x) => W.setRange({ width: x })" />
            <button type="button" class="danger" :title="t('删除（Delete）')" @click="W.deleteRange()"><Icon :icon="IconTrash" :size="14" />{{ t('删除这条山脉') }}</button>
          </div>
          <div class="pair">
            <button type="button" :title="t('地点编辑过后会固定不动；按当前的海陆重新生成全部城镇与地名')" @click="W.regenPlaces()"><Icon :icon="IconDices" :size="14" />{{ t('重排地点') }}</button>
            <button type="button" :title="t('移除草图，大陆回到按陆地比例随机生成')" @click="W.endSketch()"><Icon :icon="IconReset" :size="14" />{{ t('移除草图') }}</button>
          </div>
        </template>
      </div>
      <Variant v-if="!p.earthReal" :class="{ locked: ws.frozen }" label="地形方案" title="同一种子下换一套地形与气候细节（有草图时大陆形状与山脉走向不变）；地点随新地形重新生成" :model-value="p.terrainVariant ?? 0" @update:model-value="W.setTerrainVariant" />
      <Field label="分辨率" :class="{ locked: ws.frozen }"><Seg v-model="res" :options="p.region ? RES_REGION : RES" /></Field>
      <Legend
        v-if="!p.earth"
        :class="{ locked: ws.frozen }"
        :items="[{ label: '全球图', on: isGlobe(p), title: '横跨 360° 经度的世界全图：比例尺按赤道，高度随纬度范围' }]"
        @toggle="W.setParam('globe', !isGlobe(p))"
      />
      <Field v-if="p.earthReal && !p.region" label="数据精度" title="真实地球数据的网格：0.25° 约 1 MB，5′ 约 9 MB（精细分辨率下更清楚）">
        <Seg :model-value="p.earthRes ?? '15m'" :options="EARTH_RES_OPTS" @update:model-value="(v) => W.setParam('earthRes', v as EarthRes)" />
      </Field>
      <Fold label="地形参数" id="advanced">
        <Scale
          v-for="s in terrainScales"
          :key="s.key"
          v-bind="s"
          :class="{ locked: ws.frozen && (SHAPE_PARAMS as readonly string[]).includes(s.key) }"
          :model-value="p[s.key]"
          :reset="(ws.applied ?? W.UI_DEFAULTS)[s.key]"
          reset-tip="双击回到当前生成的值"
          @update:model-value="(x) => W.setParam(s.key, x)"
        />
        <button type="button" class="link" @click="W.resetParams()">{{ t('恢复默认参数') }}</button>
      </Fold>
      <button v-if="!ws.frozen && !p.earthReal" type="button" class="wide" :disabled="ws.busy" :title="t('把当前地形存成数据：之后与种子和地形参数无关，地形画笔直接修改这份地形。可撤销，也可解除定稿')" @click="W.freezeTerrain()"><Icon :icon="IconLock" :size="14" />{{ t('定稿地形') }}</button>
      <div class="tool-group">
        <h3>{{ t('地形笔刷') }}</h3>
        <Seg :cols="4" :options="TERRAIN_TOOLS" :model-value="ws.tool" @update:model-value="W.pickTool" />
      </div>
    </Section>

    <!-- 自然：气候参数与笔刷、大洲与地理区域 -->
    <Section v-show="ws.tab === 'nature'">
      <Scale
        v-for="s in climateScales"
        :key="s.key"
        v-bind="s"
        :model-value="p[s.key]"
        :reset="(ws.applied ?? W.UI_DEFAULTS)[s.key]"
        reset-tip="双击回到当前生成的值"
        @update:model-value="(x) => W.setParam(s.key, x)"
      />
      <div class="tool-group">
        <h3>{{ t('气候笔刷') }}</h3>
        <Seg :cols="4" :options="CLIMATE_TOOLS" :model-value="ws.tool" @update:model-value="W.pickTool" />
      </div>
      <div class="tool-group">
        <h3>{{ t('大洲') }}</h3>
        <Seg :cols="4" :options="REGION_TOOLS" :model-value="ws.tool" @update:model-value="W.pickTool" />
      </div>
      <div v-if="ws.mode === 'edit' && regionTool" class="sub">
        <Scale label="地峡宽度" :min="2" :max="40" :step="1" :fmt="(x) => t('{n} 格', { n: Math.round(x) })" v-model="ws.neck" />
        <button type="button" class="wide" :title="t('在窄于「地峡宽度」的地方把陆地切开，每块大陆核心各成一洲')" @click="W.autoRegions()"><Icon :icon="IconWand" :size="14" />{{ t('自动划分大洲') }}</button>
        <div v-if="ws.region" class="inspector">
          <Field label="原名"><input :value="ws.region.name" spellcheck="false" @input="W.editRegionName('name', val($event))" /></Field>
          <Field label="中文名"><input :value="ws.region.zh" spellcheck="false" @input="W.editRegionName('zh', val($event))" /></Field>
          <Field label="日文名"><input :value="ws.region.ja" spellcheck="false" @input="W.editRegionName('ja', val($event))" /></Field>
          <button type="button" class="danger" @click="W.deleteRegion()"><Icon :icon="IconTrash" :size="14" />{{ t('删除这个大洲') }}</button>
        </div>
      </div>
      <div class="tool-group">
        <h3>{{ t('地理区域') }}</h3>
        <Field v-if="!p.earthReal" label="命名" title="地名的命名风格：同一个地名在中英日三种语言里意思一致">
          <Dropdown :options="namingOpts" :model-value="p.naming ?? 'auto'" @update:model-value="(n) => W.setParam('naming', n)" />
        </Field>
        <template v-if="ws.mode === 'areas'">
          <AreaPanel />
          <button type="button" class="wide" @click="W.setMode('2d')">{{ t('完成区域编辑') }}</button>
        </template>
        <template v-else>
          <p class="plan-note">{{ t('大陆、海、湖、山脉、盆地、沙漠与森林的范围和名称：自动推断，可在纸图上改边界与名字。') }}</p>
          <button type="button" class="wide" @click="W.setMode('areas')"><Icon :icon="IconRegion" :size="14" />{{ t('编辑地理区域') }}</button>
        </template>
      </div>
    </Section>

    <!-- 人文：城镇、政区与交通，地理定下后再添加 -->
    <Section v-show="ws.tab === 'human'">
      <template v-if="!p.earthReal">
        <!-- 只有一个世界观时不显示这一项 -->
        <Field v-if="SETTINGS.length > 1" label="世界观" title="一整套人文设定：可用的命名风格、各文化的制度与城镇的文明。只影响地名与人文层，不影响地形与气候">
          <Dropdown :options="SETTINGS.map((s) => ({ value: s.id, label: s.name, desc: s.desc }))" :model-value="p.setting" @update:model-value="(s) => W.setSetting(s)" />
        </Field>
        <Field label="命名" title="地名的命名风格：同一个地名在中英日三种语言里意思一致">
          <Dropdown :options="namingOpts" :model-value="p.naming ?? 'auto'" @update:model-value="(n) => W.setParam('naming', n)" />
        </Field>
      </template>
      <p v-if="p.earthReal" class="plan-note">{{ t('真实地球的地形与气候取自观测数据，不生成人文层。') }}</p>
      <template v-else-if="!hasHuman">
        <p class="plan-note">{{ t('人文层包括城镇、政区与交通。地形与自然地理定下后再添加，之后改动地形时随之重算。') }}</p>
        <button type="button" class="wide" :title="t('地理定下后，放置城镇、划分政区、修建道路与航线')" @click="W.setSettlements(true)"><Icon :icon="IconMapPinPlus" :size="14" />{{ t('添加人文层') }}</button>
      </template>
      <template v-else>
        <dl v-if="ws.human" class="human-stats">
          <div><dt>{{ t('城镇') }}</dt><dd>{{ ws.human.towns }}</dd></div>
          <div><dt>{{ t(ws.terms.county) }}</dt><dd>{{ ws.human.counties }}</dd></div>
          <div v-if="ws.human.provinces"><dt>{{ t(ws.terms.province) }}</dt><dd>{{ ws.human.provinces }}</dd></div>
          <div><dt>{{ t('文化') }}</dt><dd>{{ ws.human.cultures }}</dd></div>
          <div><dt>{{ t('国家') }}</dt><dd>{{ ws.human.realms.length }}</dd></div>
        </dl>
        <Variant label="人文方案" title="地形不变，换一套城镇选址、政区划分与道路" :model-value="p.placeVariant ?? 0" @update:model-value="W.setPlaceVariant" />
        <button v-if="ws.human" type="button" class="wide" :title="t('切到纸图，按国家着色并画出政区界线')" @click="W.viewPolitical()"><Icon :icon="IconMap" :size="14" />{{ t('在纸图中查看政区') }}</button>
        <div v-if="ws.human?.realms.length" class="tool-group">
          <h3>{{ t('国家') }}</h3>
          <ul class="realm-list">
            <li v-for="r in ws.human.realms" :key="r.i">
              <button type="button" :title="t('在纸图上定位')" @click="W.focusRealm(r.i)">
                <span>{{ placeName(r) }}</span><small>{{ t(r.terms.name) }} · {{ r.provinces }} {{ t(r.terms.province) }} · {{ r.counties }} {{ t(r.terms.county) }}</small>
              </button>
            </li>
          </ul>
        </div>
        <div class="tool-group">
          <h3>{{ t('城镇') }}</h3>
          <input v-model="townQuery" class="find" inputmode="search" enterkeyhint="search" spellcheck="false" autocomplete="off" :placeholder="t('查找城镇')" :aria-label="t('查找城镇')" @keydown.enter="found[0] && W.gotoPlace(found[0].i)" @keydown.esc="townQuery = ''" />
          <ul v-if="townQuery.trim()" class="realm-list">
            <li v-for="f in found" :key="f.i">
              <button type="button" :class="{ on: f.i === ws.place }" @click="W.gotoPlace(f.i)">
                <span>{{ f.name }}</span><small>{{ t(f.capital ? '都城' : '城镇') }}</small>
              </button>
            </li>
            <li v-if="!found.length" class="counter-note">{{ t('没有找到') }}</li>
          </ul>
          <Seg :cols="4" :options="TOWN_TOOLS" :model-value="ws.tool" @update:model-value="W.pickTool" />
        </div>
        <button type="button" class="link" :title="t('去掉城镇、政区与交通，继续修改自然地理')" @click="W.setSettlements(false)">{{ t('移除人文层') }}</button>
      </template>
    </Section>

    <!-- 编辑视图共用：底图、画笔、撤销与地点检查器（在地形、自然、人文三页下方） -->
    <Section v-if="ws.mode === 'edit'" v-show="ws.tab === 'terrain' || ws.tab === 'nature' || ws.tab === 'human'">
      <Field label="底图">
        <Dropdown :options="EDIT_VIEWS" :model-value="ws.editView" @update:model-value="W.setEditView" />
      </Field>
      <div class="brush" :class="{ dim: !brushTool }">
        <Scale label="画笔大小" :min="3" :max="100" :step="1" :fmt="(x) => `${Math.round(x)}`" :model-value="ws.brush.radius" @update:model-value="(x) => W.setBrush({ radius: x })" />
        <Scale label="画笔强度" :min="0.05" :max="1" :step="0.05" :fmt="x100" :model-value="ws.brush.strength" @update:model-value="(x) => W.setBrush({ strength: x })" />
      </div>
      <Legend :items="[{ label: '显示地名', on: ws.showNames }]" @toggle="W.setShowNames(!ws.showNames)" />
      <UndoPair :stack="W.undoStack" @undo="W.undo()" @redo="W.redo()" />
      <button type="button" class="link" :title="t('清除全部编辑')" @click="W.clearEdits()">{{ t('清除编辑') }}</button>
      <div v-if="ws.insp" class="inspector">
        <h3>{{ t('地点') }}</h3>
        <Field label="原名"><input :value="ws.insp.name" spellcheck="false" @input="W.editLabelName('name', val($event))" @change="W.endLabelEdit()" /></Field>
        <Field label="中文名"><input :value="ws.insp.zh" spellcheck="false" @input="W.editLabelName('zh', val($event))" @change="W.endLabelEdit()" /></Field>
        <Field label="日文名"><input :value="ws.insp.ja" spellcheck="false" @input="W.editLabelName('ja', val($event))" @change="W.endLabelEdit()" /></Field>
        <Field label="类型">
          <Dropdown :options="KINDS.map(([k, n]) => ({ value: k, label: n }))" :model-value="ws.insp.kind" @update:model-value="W.setLabelKind" />
        </Field>
        <button type="button" class="danger" :title="t('删除（Delete）')" @click="W.deleteSelected()"><Icon :icon="IconTrash" :size="14" />{{ t('删除地点') }}</button>
      </div>
    </Section>

    <div v-if="ws.info" v-show="ws.tab === 'stats'" class="cartouche">
      <div class="cartouche-title">
        <span>{{ ws.info.title }}</span><small>{{ ws.info.time }}</small>
      </div>
      <dl>
        <div v-for="[k, x] in ws.info.tiles" :key="k"><dt>{{ t(k) }}</dt><dd>{{ x }}</dd></div>
      </dl>
    </div>

    <Section v-if="ws.mode === '3d'" v-show="ws.tab === 'look'">
      <Legend :items="toggles3d" @toggle="(i) => W.set3d({ [toggleKeys[i]]: !v[toggleKeys[i]] })" />
      <Scale label="垂直夸张" :min="4" :max="60" :step="1" :reset="28" :fmt="(x) => `×${x}`" :model-value="v.exaggeration" @update:model-value="(x) => W.set3d({ exaggeration: x })" />
      <Scale
        label="移轴景深"
        :min="0"
        :max="100"
        :step="1"
        :reset="25"
        :fmt="(x) => (x ? `${x}%` : t('关'))"
        :model-value="Math.round(v.dof * 100)"
        @update:model-value="(x) => W.set3d({ dof: x / 100 })"
      />
      <Scale
        label="时间"
        title="一天中的时刻：12:00 为正午，入夜后城镇亮起灯火"
        :min="0"
        :max="24"
        :step="0.1"
        :reset="DEFAULT_TIME"
        :fmt="fmtTime"
        :model-value="v.timeOfDay"
        @update:model-value="(x) => W.set3d({ timeOfDay: x })"
      />
      <Legend :items="[{ label: '昼夜循环', on: v.dayCycle, title: '时间自动流逝，约一分钟过完一天' }]" @toggle="W.set3d({ dayCycle: !v.dayCycle })" />
      <Scale label="太阳方位" title="正午时太阳所在的方位：日出、日落的方向随之转动" :min="0" :max="360" :step="1" :reset="225" :fmt="(x) => `${x}°`" :model-value="v.sunAzimuth" @update:model-value="(x) => W.set3d({ sunAzimuth: x })" />
      <Scale label="正午高度" title="太阳一天中升到的最高角度（夜里月亮也升到这么高）" :min="2" :max="88" :step="1" :reset="32" :fmt="(x) => `${x}°`" :model-value="v.sunElevation" @update:model-value="(x) => W.set3d({ sunElevation: x })" />
      <Field label="画质">
        <Seg :options="QUALITIES.map((q) => ({ value: q.id, label: q.name }))" :model-value="v.quality" @update:model-value="(q) => W.set3d({ quality: q })" />
      </Field>
      <Scale label="阴影柔和" :min="0" :max="10" :step="0.5" :reset="3" :fmt="(x) => x.toFixed(1)" :model-value="v.shadowSoftness" @update:model-value="(x) => W.set3d({ shadowSoftness: x })" />
      <Fold label="滤镜" id="lookOpen">
        <!-- 滤镜名称：中文四列放得下，英文、日文的长名称（Cine tungsten、シネ タングステン）用两列 -->
        <Seg :cols="langRef === 'zh' ? 4 : 2" :options="LOOKS.map((l) => ({ value: l.id, label: l.name }))" :model-value="ws.lookId" @update:model-value="W.pickLook" />
        <Scale
          v-for="s in lookScales"
          :key="s.key"
          v-bind="s"
          :model-value="v.look[s.key] as number"
          :reset="lookBase[s.key] as number"
          @update:model-value="(x) => W.setLook({ [s.key]: x })"
        />
      </Fold>
    </Section>

    <Section v-if="ws.mode === 'holo'" v-show="ws.tab === 'look'">
      <Field label="配色">
        <Seg :cols="holoSwatches.length" :options="holoSwatches" :model-value="h.palette" @update:model-value="(id) => W.setHolo({ palette: id })" />
      </Field>
      <Legend :items="holoToggles" @toggle="(i) => W.setHolo({ [holoKeys[i]]: !h[holoKeys[i]] })" />
      <Scale label="垂直夸张" :min="0" :max="40" :step="1" :reset="W.HOLO_DEFAULTS.exaggeration" :fmt="(x) => `×${x}`" :model-value="h.exaggeration" @update:model-value="(x) => W.setHolo({ exaggeration: x })" />
      <Scale
        label="立面高度"
        title="四周线框立面上地形侧视轮廓的高度；顶面随之升降"
        :min="0"
        :max="15"
        :step="0.25"
        :reset="W.HOLO_DEFAULTS.sectionHeight"
        :fmt="(x) => x.toFixed(1)"
        :model-value="h.sectionHeight"
        @update:model-value="(x) => W.setHolo({ sectionHeight: x })"
      />
      <button type="button" class="link" @click="W.resetHoloView()">{{ t('复位视角') }}</button>
    </Section>

    <Section v-if="ws.mode === '2d'" v-show="ws.tab === 'look'">
      <Swatches :items="atlasSwatches" :model-value="ws.atlasStyle" @update:model-value="W.setAtlasStyle" />
      <Legend :items="atlasToggles" @toggle="toggleAtlas" />
      <Field label="字体" title="地图注记的字体（导出的 SVG 同样引用）">
        <Seg :cols="3" :options="fontOpts" :model-value="ws.atlasFont" @update:model-value="W.setAtlasFont" />
      </Field>
      <Field v-if="ws.human" label="政区" :title="t('按国家或文化给陆地着色，画出{county}界、{province}界与国界', { county: t(ws.terms.county), province: t(ws.terms.province) })">
        <Seg :options="politicalOpts" :model-value="politicalShown" @update:model-value="(v) => W.setPolitical(v as 'off' | 'realms' | 'cultures')" />
      </Field>
    </Section>

    <Section v-if="ws.mode === 'edit' || ws.mode === 'areas'" v-show="ws.tab === 'look'">
      <p class="plan-note">{{ t('编辑视图只显示工作底图，没有外观选项。') }}</p>
    </Section>
  </div>
</template>
