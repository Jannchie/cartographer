/**
 * 极端参数压力测试：pnpm stress [--quick] [--only 关键词,关键词] [--world | --settlement] [-v]
 *
 * 世界与聚落各取一批极端参数组合（滑块两端、极端编辑、各文明 × 各形制……），逐组生成后检查不变量，
 * 每组打印一行：各阶段耗时与规模统计。任一不变量被违反、或耗时超出预算时退出码为 1，并列出违反的条目。
 *
 *   --quick       只跑每类里最有代表性的几组（改完代码先跑它，约半分钟；全部约两分钟）
 *   --only a,b    只跑名字里含 a 或 b 的组（可以和 --quick 连用）
 *   --world       只跑世界；--settlement 只跑聚落
 *   -v            违反的条目全部列出（默认每组最多 6 条）
 *
 * 区域图、真实地球的数据不在仓库里（见 README 的 Observed data）：public/ 下缺哪份就跳过哪组，不算失败。
 *
 * 缺字检查是可选的：scripts/lib/glyphs.ts 存在、且导出 checkGlyphs(texts) → 缺的字时，
 * 每组的全部地名都交给它查；不存在时跳过。
 */
import { existsSync } from 'node:fs'
// 先启动插件：命名风格、制度、文明都由插件登记
import '../src/packs/all'
import { generateWorld, type WorldCache } from '../src/gen/world'
import { Biome, DEFAULT_PARAMS, isSettlement, normalizeParams, type World, type WorldEdits, type WorldParams } from '../src/gen/types'
import { hydrology } from '../src/gen/hydrology'
import { pet } from '../src/gen/climate'
import { loadEarth } from '../src/gen/earth/index'
import { loadEarthFeatures, loadEarthGrid } from '../src/gen/earth/real'
import { loadChinaAdmin } from '../src/gen/earth/china'
import { loadRegionGrid } from '../src/gen/earth/regionGrid'
import { earthResOf } from '../src/gen/earth/realWorld'
import { generateHistory, generateSettlement } from '../src/settlement/generate'
import { snapshot } from '../src/settlement/history'
import { DEFAULT_SETTLEMENT, type Settlement, type SettlementParams } from '../src/settlement/types'
import { cultures, planChoices } from '../src/settlement/culture'
import { PATCH, POP_MAX, POP_MIN } from '../src/settlement/scale'
import { bboxOf, centroid, segIntersect, segPolyDist, signedArea, type BBox, type P } from '../src/settlement/geom'

const args = process.argv.slice(2)
const flag = (k: string) => args.includes(k)
const optOf = (k: string) => {
  const i = args.indexOf(k)
  return i >= 0 ? args[i + 1] : undefined
}
const QUICK = flag('--quick')
const VERBOSE = flag('-v')
const ONLY = optOf('--only')?.split(',').filter(Boolean) ?? []
const RUN_WORLD = !flag('--settlement') || flag('--world')
const RUN_SETTLE = !flag('--world') || flag('--settlement')

/** 每组的结果：违反的不变量（空 = 通过）与查出的已知问题（不判失败） */
interface Outcome {
  name: string
  bad: string[]
  known?: string[]
  skipped?: string
}

/**
 * 已知问题：查出来照样列出（⚠），但不判失败。修好以后从这里删掉，检查就恢复成硬性的
 */
const KNOWN: { re: RegExp; note: string }[] = [
  {
    re: /^成长史最后一刻/,
    note: '单次生成（lazy）只盖最后还在的城外整片形态，成长史先盖出现过的再整体重排一遍，两次调度在城外村子附近会差几栋（generate.ts 的 schedule 两遍）',
  },
  {
    re: /^成长中有 \d+ \/ \d+ 栋房子凭空消失/,
    note: '成长中少数房子被拆时，同一刻原处没有出现可见的新东西（拆掉总数的 1%–6%；原因未查明，可能是压掉它的东西出生即被拆、不进成长史）',
  },
  {
    re: /^有 \d+ 栋建筑压在街上/,
    note: '零星建筑压在街上（建筑总数的 1% 以内）：伊斯兰文明最多，尽端巷（plans/medina.ts 的 derbs）穿过棚屋、配房；里坊的寺院殿堂、卫星城沿街民居也各有几栋',
  },
  {
    re: /^城墙 \d+ 越出画幅/,
    note: '村镇的栅栏、小城的城墙会越出画幅上缘 20–130 m（walls-palisade、farmland-max、hot-climate）：画幅按人口与城墙容量定大小，没有按城墙实际的位置放',
  },
  {
    re: /^有 \d+ 栋建筑落在画幅 /,
    note: '城外的零散农家会盖在画幅以外一个片区多（env-all 有 28 栋在下缘外 100–160 m），看不见却计入人口',
  },
  {
    re: /^有 \d+ 座城镇落在水里：大连/,
    note: '中国区域图的沿海城市按真实经纬度落点，个别落在粗格栅的海面格上（region-china 有 8 座）',
  },
  {
    re: /^河道下游比上游高出/,
    note: '内流盆地退缩后，干涸部分按高度从湖向外重新定流向（hydrology.ts 的 rerouteToward），盆地里的次级分水岭会被翻越：fine-1536 有一条河在盆地内翻过约 350 m 的内部山脊',
  },
]

/** 从 bad 里摘出已知问题（就地删掉），返回摘出的条目 */
function splitKnown(bad: string[]) {
  const known = bad.filter((b) => KNOWN.some((k) => k.re.test(b)))
  for (const k of known) bad.splice(bad.indexOf(k), 1)
  return known
}
const outcomes: Outcome[] = []
const selected = (name: string, quick: boolean) => (!QUICK || quick) && (!ONLY.length || ONLY.some((k) => name.includes(k)))

// ———————————————————————— 缺字检查（可选钩子） ————————————————————————

type GlyphCheck = (texts: Iterable<string>) => string[] | Promise<string[]>
let checkGlyphs: GlyphCheck | null = null
{
  // 用变量做模块名：模块不存在时类型检查不报错，运行时跳过
  const mod = './lib/glyphs.ts'
  if (existsSync(new URL(mod, import.meta.url))) {
    const m = (await import(/* @vite-ignore */ mod)) as { checkGlyphs?: GlyphCheck }
    checkGlyphs = m.checkGlyphs ?? null
  }
}
async function glyphViolations(texts: string[]) {
  if (!checkGlyphs) return []
  const miss = [...new Set(await checkGlyphs(texts))]
  return miss.length ? [`字体子集缺字 ${miss.length} 个：${miss.slice(0, 40).join('')}`] : []
}

// ———————————————————————— 计时 ————————————————————————

/** 按进度回调的阶段名记耗时：每个阶段从它第一次出现记到下一个阶段开始 */
function stageClock(phaseOf: (stage: string) => string) {
  const ms: Record<string, number> = {}
  let cur = ''
  let since = performance.now()
  const close = () => {
    const now = performance.now()
    if (cur) ms[cur] = (ms[cur] ?? 0) + now - since
    since = now
  }
  return {
    ms,
    tick(stage: string) {
      const ph = phaseOf(stage)
      if (ph === cur) return
      close()
      cur = ph
    },
    end: close,
  }
}

const WORLD_PHASE: Record<string, string> = {
  板块运动与造山: 'terrain',
  沿用板块与造山: 'terrain',
  读取定稿地形: 'terrain',
  填平噪声洼地: 'terrain',
  构造抬升与流水下切: 'terrain',
  '流水下切 · 树枝状水系': 'terrain',
  雨滴冲刷与沉积: 'terrain',
  热力风化: 'terrain',
  海岸线与大陆架: 'climate',
  大气环流与降水: 'climate',
  '汇流、湖泊与内流盆地': 'hydro',
  生物群系: 'biome',
  命名与标注: 'names',
  划分政区: 'realms',
  道路与航线: 'roads',
  完成: 'done',
}
const fmtMs = (x: number | undefined) => (x === undefined ? '-' : x >= 10000 ? `${(x / 1000).toFixed(1)}s` : `${Math.round(x)}`)

// ———————————————————————— 世界：组合 ————————————————————————

interface WorldCase {
  name: string
  quick?: boolean
  p: Partial<WorldParams>
  /** 编辑（按归一化后的宽高生成）；frozen 由脚本先演算一遍再定稿 */
  edits?: (W: number, H: number) => WorldEdits
  frozen?: boolean
  /** 需要的数据文件（相对 public/），缺了就跳过 */
  data?: string[]
}

const fill = (W: number, H: number, v: number) => new Float32Array(W * H).fill(v)
/** 四角各一块圆形笔触（编辑贴着图边） */
function cornerBrush(W: number, H: number, v: number) {
  const a = new Float32Array(W * H)
  const R = Math.round(Math.min(W, H) * 0.18)
  for (const [cx, cy] of [
    [0, 0],
    [W - 1, 0],
    [0, H - 1],
    [W - 1, H - 1],
  ])
    for (let y = Math.max(0, cy - R); y <= Math.min(H - 1, cy + R); y++)
      for (let x = Math.max(0, cx - R); x <= Math.min(W - 1, cx + R); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= R * R) a[y * W + x] = v
  return a
}
/** 只有图心一个小岛：先整片沉成海，再在中央抬起一块 */
function lonelyIsland(W: number, H: number) {
  const a = fill(W, H, -8)
  const R = Math.min(W, H) * 0.06
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - W / 2) ** 2 + (y - H / 2) ** 2 < R * R) a[y * W + x] = 10
  return a
}

const S = 512
const WORLD_CASES: WorldCase[] = [
  { name: 'default-1024', quick: true, p: { width: 1024 } },
  { name: 'fine-1536', p: { width: 1536 } },
  { name: 'land-min', quick: true, p: { landRatio: 0.12, naming: 'eastern' } },
  { name: 'land-max', p: { landRatio: 0.65, naming: 'wa' } },
  { name: 'plates-min', p: { plates: 4, naming: 'epic' } },
  { name: 'plates-max', p: { plates: 30, naming: 'fantasy' } },
  { name: 'flat-noerode', quick: true, p: { mountains: 0, erosion: 0 } },
  { name: 'alpine-erode', p: { mountains: 2, erosion: 2 } },
  { name: 'arid-hot', p: { rainfall: 0.3, temperature: 12, latNorth: 30, latSouth: 5 } },
  { name: 'wet-cold', p: { rainfall: 2, temperature: -15, latNorth: 88, latSouth: 50 } },
  { name: 'coast-smooth', p: { coastRoughness: 0 } },
  { name: 'coast-rough', p: { coastRoughness: 1, landRatio: 0.2, plates: 22 } },
  { name: 'lat-1deg', p: { latNorth: 45, latSouth: 44 } },
  { name: 'lat-inverted-band', p: { latNorth: -60, latSouth: -88 } },
  { name: 'globe-poles', quick: true, p: { globe: true, latNorth: 88, latSouth: -88 } },
  { name: 'globe-narrow', p: { globe: true, latNorth: 10, latSouth: -10 } },
  { name: 'variants', p: { terrainVariant: 3, placeVariant: 5 } },
  { name: 'no-settlements', quick: true, p: { settlements: false } },
  { name: 'edit-raise-all', p: {}, edits: (W, H) => ({ terrain: fill(W, H, 3), terrainRev: 1 }) },
  { name: 'edit-sink-all', p: {}, edits: (W, H) => ({ terrain: fill(W, H, -8), terrainRev: 1 }) },
  { name: 'edit-corners', p: {}, edits: (W, H) => ({ terrain: cornerBrush(W, H, 4), terrainRev: 1 }) },
  { name: 'edit-lonely-island', quick: true, p: {}, edits: (W, H) => ({ terrain: lonelyIsland(W, H), terrainRev: 1 }) },
  { name: 'edit-climate', p: {}, edits: (W, H) => ({ temp: fill(W, H, 25), rain: fill(W, H, Math.log(0.05)) }) },
  { name: 'sketch-all-land', p: {}, edits: (W, H) => ({ sketch: { land: fill(W, H, 1), ranges: [] }, sketchRev: 1 }) },
  {
    name: 'sketch-all-sea',
    p: {},
    edits: (W, H) => ({ sketch: { land: fill(W, H, 0), ranges: [{ pts: [-20, H / 2, W + 20, H / 2], height: 2, width: 500 }] }, sketchRev: 1 }),
  },
  { name: 'frozen-brush', quick: true, p: {}, frozen: true, edits: (W, H) => ({ terrain: cornerBrush(W, H, 2), terrainRev: 2 }) },
  { name: 'earth', p: { earth: true, width: 1024, latNorth: 84, latSouth: -58 } },
  { name: 'earth-real-15m', p: { earthReal: true, width: 1024, earthRes: '15m', latNorth: 84, latSouth: -58 }, data: ['earth/15m/grid.bin', 'earth/features.bin'] },
  { name: 'earth-real-5m', p: { earthReal: true, width: 1536, earthRes: '5m', latNorth: 84, latSouth: -58 }, data: ['earth/5m/grid.bin', 'earth/features.bin'] },
  { name: 'region-china', quick: true, p: { region: 'china', width: 1450 }, data: ['earth/5m/grid.bin', 'earth/features.bin', 'china/grid.bin', 'china/admin.bin'] },
]

/**
 * 世界的耗时预算（毫秒）：固定开销 + 按格数线性放大。
 * 实测（开发机，Node 22）：512 × 320 各组 0.5–3.4 s（造山强度、板块数拉满时最慢），1024 × 640 约 4–5 s，1536 × 960 约 13 s；
 * 预算在这三档上分别约为实测最慢的 1.5、2.5、1.9 倍
 */
const worldBudget = (cells: number) => 2500 + (15000 * cells) / 1e6

// ———————————————————————— 世界：不变量 ————————————————————————

const NB8 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const

function checkWorld(w: World): string[] {
  const bad: string[] = []
  const { W, H } = w
  const N = W * H
  const real = !!w.params.earthReal
  const at = (x: number, y: number) => Math.min(H - 1, Math.max(0, Math.floor(y))) * W + Math.min(W - 1, Math.max(0, Math.floor(x)))

  // 1. 各场都是有限值；水面只在海（0）与湖（湖面）上有值
  for (const [k, f] of [
    ['elevation', w.elevation],
    ['temperature', w.temperature],
    ['precipitation', w.precipitation],
    ['flow', w.flow],
    ['coastDist', w.coastDist],
  ] as const) {
    let n = 0
    let first = -1
    for (let i = 0; i < N; i++)
      if (!Number.isFinite(f[i])) {
        n++
        if (first < 0) first = i
      }
    if (n) bad.push(`${k} 有 ${n} 格不是有限值（首个在 ${first % W},${Math.floor(first / W)}）`)
  }
  {
    let n = 0
    for (let i = 0; i < N; i++) {
      const v = w.water[i]
      if (Number.isNaN(v) ? w.elevation[i] <= 0 : !Number.isFinite(v)) n++
    }
    if (n) bad.push(`water 有 ${n} 格不合法（海格没有水面，或水面不是有限值）`)
  }
  {
    let n = 0
    for (let i = 0; i < N; i++) if (w.biome[i] > 17) n++
    if (n) bad.push(`biome 有 ${n} 格编号越界`)
    let neg = 0
    for (let i = 0; i < N; i++) if (w.flow[i] < 0 || w.precipitation[i] < 0) neg++
    if (neg) bad.push(`flow / precipitation 有 ${neg} 格为负`)
  }

  // 2. 排水：按生成时同样的径流跑一遍 hydrology，每个陆地格沿流向都能走到汇（海、图边、湖、干涸盆地的最低点），没有环路
  if (!real) {
    const runoff = new Float32Array(N)
    const lakeEvap = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      const pr = w.precipitation[i]
      const e = pet(w.temperature[i])
      runoff[i] = w.elevation[i] > 0 ? (pr * Math.pow(1 + Math.pow(e / pr, 2.2), -1 / 2.2)) / 1000 : 0
      lakeEvap[i] = Math.max(0, e * 1.05 - pr * 0.9) / 1000
    }
    const hy = hydrology(w.elevation, runoff, lakeEvap, W, H)
    const sink = new Uint8Array(N)
    for (const lk of hy.lakes) {
      for (const k of lk.cells) sink[k] = 1
      if (!lk.cells.length && lk.dryCells.length) sink[lk.dryCells[0]] = 1
    }
    // 0 未知、1 正在走、2 走得到汇
    const state = new Uint8Array(N)
    const stack: number[] = []
    let loops = 0
    let deadEnds = 0
    for (let s = 0; s < N; s++) {
      if (state[s] || w.elevation[s] <= 0) continue
      let c = s
      stack.length = 0
      for (;;) {
        if (state[c] === 2) break
        if (state[c] === 1) {
          loops++
          break
        }
        state[c] = 1
        stack.push(c)
        const t = hy.dir[c]
        if (t < 0) {
          const x = c % W
          const y = (c - x) / W
          if (!(w.elevation[c] <= 0 || x === 0 || y === 0 || x === W - 1 || y === H - 1 || sink[c] || hy.lakeId[c] >= 0)) deadEnds++
          break
        }
        c = t
      }
      // 走不到汇的整条也标成 2：同一个问题只记一次
      for (const k of stack) state[k] = 2
    }
    if (loops) bad.push(`排水有 ${loops} 处环路`)
    if (deadEnds) bad.push(`排水有 ${deadEnds} 条止于不是汇的陆地格`)
  }

  // 3. 河道：点是有限值；终点入海 / 入湖 / 汇入别的河 / 到图边 / 止于内流的汇；下游不明显升高
  {
    let badPts = 0
    let badEnds = 0
    let rise = 0
    let riseAt = ''
    for (const r of w.rivers) {
      const n = r.points.length / 2
      for (let k = 0; k < r.points.length; k++) if (!Number.isFinite(r.points[k])) badPts++
      for (let k = 0; k < r.flow.length; k++) if (!(r.flow[k] >= 0)) badPts++
      if (n < 2) {
        badEnds++
        continue
      }
      // 真实地球的河是矢量数据（Natural Earth）铺上去的，与栅格地形的高低、汇点无关，只查数值
      if (real) continue
      const ex = r.points[r.points.length - 2]
      const ey = r.points[r.points.length - 1]
      const e = at(ex, ey)
      const edge = ex < 1 || ey < 1 || ex > W - 1 || ey > H - 1
      // 汇入：终点落在别的河道格上
      const joins = w.rivers.some((o) => o !== r && o.points.some((_, k) => k % 2 === 0 && at(o.points[k], o.points[k + 1]) === e))
      // 内流：终点是盐沼，或周围八格没有低出 20 m 以上的（干涸内流盆地的汇；河道下切让邻格差几米）
      let pit = w.biome[e] === Biome.SaltFlat
      if (!pit) {
        pit = true
        for (const [dx, dy] of NB8) if (w.elevation[at(ex + dx, ey + dy)] < w.elevation[e] - 0.02) pit = false
      }
      if (!(w.elevation[e] <= 0 || !Number.isNaN(w.water[e]) || joins || edge || pit)) badEnds++
      // 下游升高：与上游走过的最低点比（汇流按扰动后的地表算，真实高度允许小幅起伏）
      let lo = Infinity
      for (let k = 0; k < n; k++) {
        const i = at(r.points[k * 2], r.points[k * 2 + 1])
        const h = Number.isNaN(w.water[i]) ? w.elevation[i] : Math.min(w.elevation[i], w.water[i])
        if (h - lo > rise) {
          rise = h - lo
          riseAt = `${Math.floor(r.points[k * 2])},${Math.floor(r.points[k * 2 + 1])}`
        }
        lo = Math.min(lo, h)
      }
    }
    if (badPts) bad.push(`河道有 ${badPts} 个点或流量不是有限的非负值`)
    if (badEnds) bad.push(`有 ${badEnds} 条河的终点既不入海入湖、也不汇入别的河`)
    // 汇流地表的扰动最多约 ±0.05 km，河道下切另有几十米：超过 0.15 km 就是真的往山上流
    if (rise > 0.15) bad.push(`河道下游比上游高出 ${(rise * 1000).toFixed(0)} m（${riseAt}）`)
  }

  // 4. 湖：湖面不低于湖底太多。湖面取湖岸最低处（world.ts 的 groundStage），湖盆里高过它的零星几格会露出水面，
  // 占湖格 1% 以内算正常
  if (!real) {
    let dry = 0
    let lake = 0
    for (let i = 0; i < N; i++) {
      if (w.elevation[i] <= 0 || Number.isNaN(w.water[i])) continue
      lake++
      if (w.water[i] < w.elevation[i] - 0.05) dry++
    }
    if (dry > lake * 0.01) bad.push(`有 ${dry} / ${lake} 个湖格的湖底高出湖面 50 m 以上`)
  }

  // 5. 城镇在陆地上；政区覆盖全部陆地，都城在本国
  const towns = w.labels.filter(isSettlement)
  {
    const wet = towns.filter((l) => {
      const i = at(l.x, l.y)
      return w.elevation[i] <= 0 || !Number.isNaN(w.water[i])
    })
    if (wet.length) bad.push(`有 ${wet.length} 座城镇落在水里：${wet.slice(0, 3).map((l) => `${l.zh}(${l.x.toFixed(0)},${l.y.toFixed(0)})`).join('、')}`)
    if (w.params.settlements === false && towns.length) bad.push(`关掉聚落后仍有 ${towns.length} 座城镇`)
  }
  if (!real && w.realms.length) {
    let miss = 0
    for (let i = 0; i < N; i++) if (w.elevation[i] > 0 && w.realm[i] < 0) miss++
    if (miss) bad.push(`有 ${miss} 个陆地格不属于任何国家`)
    let sea = 0
    for (let i = 0; i < N; i++) if (w.elevation[i] <= 0 && w.realm[i] >= 0) sea++
    if (sea) bad.push(`有 ${sea} 个海格属于某个国家`)
  }
  if (!real || w.params.region) {
    w.realms.forEach((r, id) => {
      const cap = w.labels[r.capital]
      if (!cap) {
        bad.push(`国家 ${r.zh} 的都城下标 ${r.capital} 无效`)
        return
      }
      if (!real && w.realm[at(cap.x, cap.y)] !== id) bad.push(`国家 ${r.zh} 的都城 ${cap.zh} 不在本国境内`)
      if (!Number.isFinite(r.x) || !Number.isFinite(r.y) || r.area <= 0) bad.push(`国家 ${r.zh} 的标注点或面积不合法`)
    })
  }
  if (w.params.settlements === false && w.realms.length) bad.push(`关掉聚落后仍有 ${w.realms.length} 个国家`)

  // 6. 道路：点有限；陆路不下海；航线两端靠岸、靠城镇或陆路
  {
    const r = Math.max(1, Math.round(W / 512))
    const landNear = (x: number, y: number, R: number) => {
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (w.elevation[at(x + dx, y + dy)] > 0) return true
      return false
    }
    let nonFinite = 0
    let wetPts = 0
    let landPts = 0
    let looseEnds = 0
    const landRoadPts: [number, number][] = []
    for (const road of w.roads) {
      if (road.pts.length < 4 || road.pts.some((v) => !Number.isFinite(v))) {
        nonFinite++
        continue
      }
      if (road.kind === 'sea') continue
      for (let k = 0; k < road.pts.length; k += 2) {
        landPts++
        landRoadPts.push([road.pts[k], road.pts[k + 1]])
        if (!landNear(road.pts[k], road.pts[k + 1], 2 * r)) wetPts++
      }
    }
    for (const road of w.roads) {
      if (road.kind !== 'sea' || road.pts.length < 4) continue
      for (const k of [0, road.pts.length - 2]) {
        const x = road.pts[k]
        const y = road.pts[k + 1]
        const R = 4 * r
        const nearTown = towns.some((l) => (l.x - x) ** 2 + (l.y - y) ** 2 <= R * R)
        const nearRoad = landRoadPts.some(([a, b]) => (a - x) ** 2 + (b - y) ** 2 <= R * R)
        if (!landNear(x, y, 2 * r) || !(nearTown || nearRoad)) looseEnds++
      }
    }
    if (nonFinite) bad.push(`有 ${nonFinite} 条道路点数不足或含非有限值`)
    if (wetPts) bad.push(`陆路有 ${wetPts} / ${landPts} 个点离陆地超过 ${2 * r} 格`)
    if (looseEnds) bad.push(`有 ${looseEnds} 个航线端点没有靠岸接上城镇或陆路`)
    if (w.params.settlements === false && w.roads.length) bad.push(`关掉聚落后仍有 ${w.roads.length} 条道路`)
  }

  // 7. 地名：非空；生成的世界里同一个名字不出现两次（Namer 一个词根只用一次）
  {
    const named = [...w.labels.map((l) => ({ kind: l.kind, en: l.name, zh: l.zh, ja: l.ja })), ...w.realms.map((r) => ({ kind: 'realm', en: r.name, zh: r.zh, ja: r.ja }))]
    const empty = named.filter((n) => !n.en?.trim() || !n.zh?.trim() || !n.ja?.trim())
    if (empty.length) bad.push(`有 ${empty.length} 个地名缺写法：${empty.slice(0, 3).map((n) => `${n.kind}:${n.en}/${n.zh}/${n.ja}`).join('、')}`)
    if (!w.worldName.trim() || !w.worldNameZh.trim() || !w.worldNameJa.trim()) bad.push('世界名缺写法')
    if (!real) {
      const seen = new Map<string, string>()
      const dup: string[] = []
      for (const n of named) {
        const prev = seen.get(n.zh)
        if (prev) dup.push(`${n.zh}(${prev}/${n.kind})`)
        else seen.set(n.zh, n.kind)
      }
      if (dup.length) bad.push(`有 ${dup.length} 个重名：${dup.slice(0, 5).join('、')}`)
    }
  }
  return bad
}

async function runWorld(c: WorldCase) {
  const missing = (c.data ?? []).filter((f) => !existsSync(new URL(`../public/${f}`, import.meta.url)))
  if (missing.length) {
    outcomes.push({ name: c.name, bad: [], skipped: `缺数据 ${missing.join('、')}` })
    console.log(`${c.name.padEnd(20)} 跳过（缺 public/${missing.join('、public/')}）`)
    return
  }
  const p: WorldParams = { ...DEFAULT_PARAMS, width: S, seed: `stress-${c.name}`, ...c.p }
  normalizeParams(p)
  try {
    if (p.region) await Promise.all([loadEarthGrid(earthResOf(p)), loadEarthFeatures(), loadRegionGrid(p.region), ...(p.region === 'china' ? [loadChinaAdmin()] : [])])
    else if (p.earthReal) await Promise.all([loadEarthGrid(earthResOf(p)), loadEarthFeatures()])
    else if (p.earth) await loadEarth()
  } catch (e) {
    // 数据文件在、读不出来：多半是数据比代码旧（转换脚本改了格式），要重新转换
    outcomes.push({ name: c.name, bad: [`数据读取失败：${(e as Error).message}`] })
    console.log(`${c.name.padEnd(20)} 数据读取失败`)
    printBad(outcomes.at(-1)!.bad)
    return
  }
  let edits: WorldEdits = c.edits?.(p.width, p.height) ?? {}
  if (c.frozen) {
    // 先按种子演算一遍，取侵蚀结束时的地形定稿，再在定稿上叠编辑
    const cache: WorldCache = {}
    generateWorld(p, () => {}, {}, cache)
    edits = { ...edits, frozen: { elev: cache.stage!.elev.slice(), basins: cache.stage!.basins, seed: p.seed }, frozenRev: 1 }
  }
  const clock = stageClock((s) => WORLD_PHASE[s] ?? 'other')
  const t0 = performance.now()
  let w: World
  try {
    w = generateWorld(p, (s) => clock.tick(s), edits)
  } catch (e) {
    outcomes.push({ name: c.name, bad: [`生成时抛出异常：${(e as Error).stack ?? e}`] })
    console.log(`${c.name.padEnd(20)} 异常`)
    return
  }
  clock.end()
  const total = performance.now() - t0
  const t1 = performance.now()
  const bad = checkWorld(w)
  bad.push(...(await glyphViolations([w.worldNameZh, w.worldNameJa, ...w.labels.flatMap((l) => [l.zh, l.ja ?? '']), ...w.realms.flatMap((r) => [r.zh, r.ja ?? ''])])))
  const tCheck = performance.now() - t1
  const budget = worldBudget(w.W * w.H)
  // 真实数据另走一条流水线（只读数据、不演算），按同一个预算衡量
  if (total > budget) bad.push(`耗时 ${fmtMs(total)} ms 超出预算 ${fmtMs(budget)} ms`)
  const known = splitKnown(bad)
  outcomes.push({ name: c.name, bad, known })
  const ms = clock.ms
  const towns = w.labels.filter(isSettlement).length
  const sea = w.roads.filter((r) => r.kind === 'sea').length
  console.log(
    [
      c.name.padEnd(20),
      `${w.W}×${w.H}`.padEnd(10),
      `总 ${fmtMs(total).padStart(5)}`,
      `地形 ${fmtMs(ms.terrain).padStart(5)}`,
      `气候 ${fmtMs(ms.climate).padStart(4)}`,
      `水文 ${fmtMs(ms.hydro).padStart(4)}`,
      `群系 ${fmtMs(ms.biome).padStart(4)}`,
      `地名 ${fmtMs(ms.names).padStart(4)}`,
      `政区 ${fmtMs(ms.realms).padStart(4)}`,
      `道路 ${fmtMs(ms.roads).padStart(5)}`,
      `检查 ${fmtMs(tCheck).padStart(4)}`,
      `| 陆 ${(w.stats.land * 100).toFixed(0).padStart(2)}%`,
      `河 ${String(w.rivers.length).padStart(3)}`,
      `湖 ${String(w.stats.lakes).padStart(3)}`,
      `城 ${String(towns).padStart(2)}`,
      `国 ${String(w.realms.length).padStart(2)}`,
      `路 ${String(w.roads.length - sea).padStart(3)}+${sea}`,
      bad.length ? `✗ ${bad.length}` : known.length ? `⚠ ${known.length}` : '✓',
    ].join(' '),
  )
  printBad(bad, known)
}

// ———————————————————————— 聚落：组合 ————————————————————————

interface SettleCase {
  name: string
  quick?: boolean
  p: Partial<SettlementParams>
  /** 同时检查成长史（每样东西的生卒）与最后一刻 = 直接生成 */
  history?: boolean
  /** 同时比较人口 ×growBy 时已有建筑留下的比例 */
  growBy?: number
}

const SETTLE_CASES: SettleCase[] = [
  { name: 'pop-min', quick: true, p: { population: POP_MIN } },
  { name: 'pop-hamlet', p: { population: 60 } },
  { name: 'pop-max', p: { population: POP_MAX, culture: 'eastern', capital: true } },
  { name: 'default-history', quick: true, p: { population: 4000 }, history: true, growBy: 1.6 },
  { name: 'city-history', p: { population: 20000, culture: 'western', capital: true, plan: 'castrum', planStrength: 0.5 }, history: true, growBy: 1.5 },
  // 各文明 × 各形制（规划强度取 1：整城按规划铺开）
  ...cultures.all().flatMap(({ id: culture }) =>
    planChoices(culture).map(({ id: plan }) => ({
      name: `${culture}-${plan}`,
      quick: plan !== 'organic' && culture !== 'wa',
      p: { culture, plan, planStrength: 1, population: 6000, capital: true },
      history: plan !== 'organic',
    })),
  ),
  { name: 'plan-strength-0', p: { culture: 'eastern', plan: 'lifang', planStrength: 0, population: 6000 } },
  { name: 'layout-organic', p: { regularity: 0, radial: 0, population: 8000 } },
  { name: 'layout-grid', p: { regularity: 1, radial: 0, population: 8000 } },
  { name: 'layout-radial', quick: true, p: { regularity: 1, radial: 1, population: 8000, walls: 'stone' } },
  { name: 'spread-satellites', p: { spread: 1, population: 25000 } },
  { name: 'env-all', quick: true, p: { river: true, coast: true, hills: true, relief: 1, population: 9000, culture: 'wa', plan: 'jokamachi' } },
  { name: 'env-none', p: { river: false, coast: false, hills: false, relief: 0, farms: false, population: 9000 } },
  { name: 'coast-river-islamic', p: { river: true, coast: true, culture: 'islamic', population: 12000 } },
  { name: 'walls-none', p: { walls: 'none', population: 7000 } },
  { name: 'walls-palisade', p: { walls: 'palisade', population: 2500, wallBend: 1 } },
  { name: 'walls-stone-bend', p: { walls: 'stone', wallBend: 1, population: 15000, culture: 'eastern' } },
  { name: 'fortress', p: { function: 'fortress', population: 5000 } },
  { name: 'trade-magic', p: { function: 'trade', magic: 2, population: 14000 } },
  { name: 'magic-wa', p: { function: 'magic', magic: 2, population: 6000, culture: 'wa' } },
  { name: 'farmland-max', p: { farmland: 1, population: 1200 } },
  { name: 'cold-climate', p: { climate: { temp: -12, rain: 200, biome: 3 }, population: 3000 } },
  { name: 'hot-climate', p: { climate: { temp: 28, rain: 2400, biome: 13 }, population: 3000, culture: 'islamic' } },
]

/**
 * 聚落的耗时预算（毫秒）：按人口的平方根放大（片区数大约随面积 ∝ 人口增长，单个片区的耗时不变）。
 * 实测（开发机，Node 24）：6000 人各文明 × 形制 1.1–2.0 s，2.35 万人的卫星城 8.8 s，10 万人 30–45 s；
 * 预算在 10 万人这档约为实测最慢的 1.5 倍，其余各档更宽。成长史的预算是它的 1.5 倍
 */
const settleBudget = (pop: number) => 4000 + 6300 * Math.sqrt(pop / 1000)

// ———————————————————————— 聚落：不变量 ————————————————————————

/** 递归找出对象里的非有限数（params 里的方向角本来就允许 NaN，terrain 另查） */
function nonFinite(o: unknown, path: string, out: string[], depth = 0) {
  if (out.length > 5 || depth > 8) return
  if (typeof o === 'number') {
    if (!Number.isFinite(o)) out.push(path)
    return
  }
  if (!o || typeof o !== 'object' || ArrayBuffer.isView(o)) return
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) nonFinite(o[i], `${path}[${i}]`, out, depth + 1)
    return
  }
  for (const [k, v] of Object.entries(o)) {
    // ParkPart.angle、Wall 等的可选字段缺省就是 undefined；life 之外没有 Map
    nonFinite(v, `${path}.${k}`, out, depth + 1)
  }
}

/** 线段的空间索引：按 cell 米分桶 */
class SegGrid {
  private m = new Map<number, number[]>()
  readonly segs: { a: P; b: P; hw: number; kind: string }[] = []
  constructor(private cell: number) {}
  add(a: P, b: P, hw: number, kind: string) {
    const id = this.segs.length
    this.segs.push({ a, b, hw, kind })
    const x0 = Math.min(a[0], b[0]) - hw
    const x1 = Math.max(a[0], b[0]) + hw
    const y0 = Math.min(a[1], b[1]) - hw
    const y1 = Math.max(a[1], b[1]) + hw
    for (let x = Math.floor(x0 / this.cell); x <= Math.floor(x1 / this.cell); x++)
      for (let y = Math.floor(y0 / this.cell); y <= Math.floor(y1 / this.cell); y++) {
        const k = x * 100003 + y
        const l = this.m.get(k)
        if (l) l.push(id)
        else this.m.set(k, [id])
      }
  }
  near(b: BBox): Set<number> {
    const out = new Set<number>()
    for (let x = Math.floor(b[0] / this.cell); x <= Math.floor(b[2] / this.cell); x++)
      for (let y = Math.floor(b[1] / this.cell); y <= Math.floor(b[3] / this.cell); y++) for (const id of this.m.get(x * 100003 + y) ?? []) out.add(id)
    return out
  }
}

const boxHit = (a: BBox, b: BBox, pad = 0) => a[0] < b[2] + pad && b[0] < a[2] + pad && a[1] < b[3] + pad && b[1] < a[3] + pad

/** 东西的包围盒：多边形、折线、闭合环、点 */
function itemBox(x: any): BBox | null {
  const pts: P[] | undefined = x.poly ?? x.line ?? x.loop ?? (x.a && x.b ? [x.a, x.b] : undefined) ?? (x.p ? [x.p] : undefined)
  if (!pts?.length) return null
  const b = bboxOf(pts)
  const r = x.r ?? (x.width ?? 0) / 2
  return Number.isFinite(r) && r > 0 ? [b[0] - r, b[1] - r, b[2] + r, b[3] + r] : b
}

/** 不算"压到街"的建筑：鸟居横跨参道，城门楼、箭楼骑在路上 */
const STRADDLE = new Set(['torii', 'tower'])
/** 路面算"街"的道路：小径与台阶本来就在宅地之间穿行 */
const STREET = new Set(['highway', 'main', 'street', 'lane'])

function checkSettlement(st: Settlement): string[] {
  const bad: string[] = []
  const { width: MW, height: MH } = st

  // 1. 坐标有限
  {
    const out: string[] = []
    const { params: _params, terrain: _terrain, ...rest } = st
    nonFinite(rest, 'st', out)
    if (out.length) bad.push(`有非有限值：${out.slice(0, 5).join('、')}`)
    const T = st.terrain
    let n = 0
    for (let i = 0; i < T.height.length; i++) if (!Number.isFinite(T.height[i]) || !Number.isFinite(T.water[i])) n++
    if (n) bad.push(`地形有 ${n} 格不是有限值`)
  }

  // 水距（米，水中为负），与生成时同样的双线性采样
  const T = st.terrain
  const waterAt = (q: P) => {
    const fx = Math.min(T.W - 1.001, Math.max(0, q[0] / T.cell))
    const fy = Math.min(T.H - 1.001, Math.max(0, q[1] / T.cell))
    const i = Math.floor(fx)
    const j = Math.floor(fy)
    const tx = fx - i
    const ty = fy - j
    const k = j * T.W + i
    const f = T.water
    return (f[k] * (1 - tx) + f[k + 1] * tx) * (1 - ty) + (f[k + T.W] * (1 - tx) + f[k + T.W + 1] * tx) * ty
  }

  // 2. 建筑：不落水、不越出画幅、不压街
  {
    const wet: string[] = []
    let out = 0
    const roads = new SegGrid(40)
    for (const r of st.roads) {
      if (!STREET.has(r.kind)) continue
      for (let i = 0; i + 1 < r.line.length; i++) roads.add(r.line[i], r.line[i + 1], r.width / 2, r.kind)
    }
    const hits = new Map<string, number>()
    let hitN = 0
    for (const b of st.buildings) {
      if (b.poly.length < 3) {
        bad.push(`建筑 ${b.kind} 的多边形不足三点`)
        continue
      }
      const c = centroid(b.poly)
      if (waterAt(c) < -1) wet.push(b.kind)
      const bb = bboxOf(b.poly)
      // 片区网格铺得比画幅大，图边的片区被画框裁掉一截是常态；整栋落在画幅一个片区（PATCH）以外才算越界
      if (c[0] < -PATCH || c[1] < -PATCH || c[0] > MW + PATCH || c[1] > MH + PATCH) out++
      if (STRADDLE.has(b.kind)) continue
      // 路面压进房子超过 1 米算压街（路边的房子贴着路缘是常态）
      for (const id of roads.near(bb)) {
        const s = roads.segs[id]
        if (segPolyDist(s.a, s.b, b.poly) < s.hw - 1) {
          hitN++
          const k = `${b.kind}/${s.kind}`
          hits.set(k, (hits.get(k) ?? 0) + 1)
          break
        }
      }
    }
    if (wet.length) bad.push(`有 ${wet.length} 栋建筑落在水里（${countOf(wet)}）`)
    if (out) bad.push(`有 ${out} 栋建筑落在画幅 ${MW}×${MH} 一个片区以外`)
    if (st.params.population > 0 && !st.buildings.some((b) => b.kind === 'house' || b.kind === 'large')) bad.push(`人口 ${st.params.population} 却一栋民居也没有`)
    // 零星几栋见 KNOWN（现状最多约 1%）；超过建筑总数的 2% 就是布局坏了
    const hitList = [...hits].map(([k, n]) => `${k} ${n}`).join('、')
    if (hitN > st.buildings.length * 0.02) bad.push(`大量建筑压在街上：${hitN} / ${st.buildings.length} 栋（${hitList}）`)
    else if (hitN) bad.push(`有 ${hitN} 栋建筑压在街上（${hitList}）`)
  }

  // 3. 城墙：闭合环（至少三点、不自交、有面积），分段标记与环等长，城门在墙上
  st.walls.forEach((wl, wi) => {
    const L = wl.loop
    if (L.length < 3) {
      bad.push(`城墙 ${wi} 只有 ${L.length} 个点`)
      return
    }
    if (wl.solid.length !== L.length) bad.push(`城墙 ${wi} 的分段标记 ${wl.solid.length} 个，环上 ${L.length} 段`)
    // 规划区（城墙圈起来的城）完整落在画幅里：画幅按城墙的规划容量放大（generate.ts 的 scaled）
    const wb = bboxOf(L)
    if (wb[0] < 0 || wb[1] < 0 || wb[2] > MW || wb[3] > MH) bad.push(`城墙 ${wi} 越出画幅（${wb.map((v) => v.toFixed(0)).join(',')}）`)
    const n = L.length
    // 一字墙：回到起点的一段不画、围不出面积（里坊的罗城只是南门两侧一段，见 plans/lifang.ts 的 rajomon），不按闭合环查
    if (!wl.solid[n - 1] && Math.abs(signedArea(L)) < 100) return
    if (Math.abs(signedArea(L)) < 100) bad.push(`城墙 ${wi} 围出的面积不到 100 m²`)
    let cross = 0
    for (let i = 0; i < n && cross < 3; i++)
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue
        const x = segIntersect(L[i], L[(i + 1) % n], L[j], L[(j + 1) % n])
        if (x && x.t > 1e-6 && x.t < 1 - 1e-6 && x.u > 1e-6 && x.u < 1 - 1e-6) cross++
      }
    if (cross) bad.push(`城墙 ${wi} 自交 ${cross} 处`)
    const loose = wl.gates.filter((g) => {
      let d = Infinity
      for (let i = 0; i < n; i++) d = Math.min(d, segPolyDist(L[i], L[(i + 1) % n], [g.p, g.p, g.p]))
      return d > wl.thickness + 3
    })
    if (loose.length) bad.push(`城墙 ${wi} 有 ${loose.length} 座城门不在墙上`)
  })

  // 4. 名字非空（聚落名、注记三种写法）
  if (!st.name?.trim() || !st.nameZh?.trim() || !st.nameJa?.trim()) bad.push(`聚落名缺写法：${st.name}/${st.nameZh}/${st.nameJa}`)
  {
    const empty = st.labels.filter((l) => !l.text.zh?.trim() || !l.text.en?.trim() || !l.text.ja?.trim())
    if (empty.length) bad.push(`有 ${empty.length} 条注记缺写法（${countOf(empty.map((l) => l.kind))}）`)
  }
  return bad
}

/** 成长史：每样东西先生后死；拆掉的房子在拆的那一刻原处有新东西出现（不凭空消失、不跑到别处）；最后一刻与直接生成一致 */
function checkHistory(p: SettlementParams, final: Settlement): { bad: string[]; ms: number; deaths: number } {
  const bad: string[] = []
  const t0 = performance.now()
  const h = generateHistory(p)
  const ms = performance.now() - t0
  const all = h.st
  const bornAt = new Map<number, BBox[]>()
  let backwards = 0
  for (const k of ['roads', 'crossings', 'walls', 'wards', 'blocks', 'buildings', 'enclosures', 'plazas', 'greens', 'parkParts', 'fields', 'trees', 'piers', 'boats', 'wonders', 'landmarks'] as const) {
    for (const x of all[k] as object[]) {
      const l = h.life.get(x)
      if (!l) continue
      if (!(l.born < l.died)) backwards++
      const b = itemBox(Array.isArray(x) ? { poly: x } : x)
      if (!b) continue
      const list = bornAt.get(l.born)
      if (list) list.push(b)
      else bornAt.set(l.born, [b])
    }
  }
  if (backwards) bad.push(`成长史里有 ${backwards} 样东西的出生不早于消亡`)
  let deaths = 0
  let orphan = 0
  for (const b of all.buildings) {
    const l = h.life.get(b)
    if (!l || !(l.died <= h.until)) continue
    deaths++
    const box = bboxOf(b.poly)
    if (!(bornAt.get(l.died) ?? []).some((o) => boxHit(o, box, -0.3))) orphan++
  }
  // 少量凭空消失见 KNOWN；超过拆掉总数的一成就是成长逻辑坏了
  if (orphan > deaths * 0.1) bad.push(`成长中大量房子凭空消失：${orphan} / ${deaths} 栋拆掉时原处没有新东西`)
  else if (orphan) bad.push(`成长中有 ${orphan} / ${deaths} 栋房子凭空消失（拆掉时原处没有新东西）`)
  const last = snapshot(h, h.until)
  if (last.buildings.length !== final.buildings.length || last.stats.population !== final.stats.population)
    bad.push(`成长史最后一刻（${last.buildings.length} 栋、${last.stats.population} 人）与直接生成（${final.buildings.length} 栋、${final.stats.population} 人）不一致`)
  return { bad, ms, deaths }
}

/** 人口增长到 ×k 时，原有建筑（同种类、形心差 1 米以内）留下的比例 */
function keepRatio(a: Settlement, b: Settlement) {
  const key = (x: number, y: number, kind: string) => `${Math.round(x)},${Math.round(y)},${kind}`
  const ox = (s: Settlement) => s.width / 2
  const oy = (s: Settlement) => s.height / 2
  const have = new Set<string>()
  for (const x of b.buildings) {
    const c = centroid(x.poly)
    have.add(key(c[0] - ox(b), c[1] - oy(b), x.kind))
  }
  let kept = 0
  for (const x of a.buildings) {
    const c = centroid(x.poly)
    const cx = Math.round(c[0] - ox(a))
    const cy = Math.round(c[1] - oy(a))
    let hit = false
    for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) hit = have.has(key(cx + dx, cy + dy, x.kind))
    if (hit) kept++
  }
  return a.buildings.length ? kept / a.buildings.length : 1
}


async function runSettlement(c: SettleCase) {
  const p: SettlementParams = { ...DEFAULT_SETTLEMENT, seed: `stress-${c.name}`, ...c.p, counts: {} }
  const t0 = performance.now()
  let st: Settlement
  try {
    st = generateSettlement(p)
  } catch (e) {
    outcomes.push({ name: `settle/${c.name}`, bad: [`生成时抛出异常：${(e as Error).stack ?? e}`] })
    console.log(`${('settle/' + c.name).padEnd(28)} 异常`)
    return
  }
  const total = performance.now() - t0
  const t1 = performance.now()
  const bad = checkSettlement(st)
  const tCheck = performance.now() - t1
  bad.push(...(await glyphViolations([st.nameZh, st.nameJa, ...st.labels.flatMap((l) => [l.text.zh, l.text.ja, l.sub?.zh ?? '', l.sub?.ja ?? ''])])))
  if (total > settleBudget(p.population)) bad.push(`耗时 ${fmtMs(total)} ms 超出预算 ${fmtMs(settleBudget(p.population))} ms`)
  let hist = ''
  if (c.history) {
    const r = checkHistory(p, st)
    bad.push(...r.bad)
    hist = `成长史 ${fmtMs(r.ms)} 拆 ${r.deaths}`
    if (r.ms > settleBudget(p.population) * 1.5) bad.push(`成长史耗时 ${fmtMs(r.ms)} ms 超出预算 ${fmtMs(settleBudget(p.population) * 1.5)} ms`)
  }
  // 只统计不判：改了目标人口是重推一座按新人口规划的城（干道宽度、规划区随之变），不保证留下原来的房子；
  // "城在原地长大"的保证在成长史里（checkHistory）
  let keep = ''
  if (c.growBy) {
    const big = generateSettlement({ ...p, population: Math.round(p.population * c.growBy) })
    keep = `×${c.growBy} 留 ${(keepRatio(st, big) * 100).toFixed(1)}%`
  }
  const known = splitKnown(bad)
  outcomes.push({ name: `settle/${c.name}`, bad, known })
  console.log(
    [
      ('settle/' + c.name).padEnd(28),
      `${st.width}×${st.height}`.padEnd(10),
      `生成 ${fmtMs(total).padStart(5)}`,
      `检查 ${fmtMs(tCheck).padStart(4)}`,
      hist,
      keep,
      `| 人 ${String(st.stats.population).padStart(6)}`,
      `建筑 ${String(st.buildings.length).padStart(5)}`,
      `路 ${String(st.roads.length).padStart(4)}`,
      `墙 ${st.walls.length}`,
      `片区 ${String(st.wards.length).padStart(4)}`,
      bad.length ? `✗ ${bad.length}` : known.length ? `⚠ ${known.length}` : '✓',
    ]
      .filter(Boolean)
      .join(' '),
  )
  printBad(bad, known)
}

// ———————————————————————— 输出 ————————————————————————

function countOf(xs: string[]) {
  const m = new Map<string, number>()
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1)
  return [...m]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${n}`)
    .join('、')
}

function printBad(bad: string[], known: string[] = []) {
  for (const b of VERBOSE ? bad : bad.slice(0, 6)) console.log(`    ✗ ${b}`)
  if (!VERBOSE && bad.length > 6) console.log(`    …… 另有 ${bad.length - 6} 条（-v 全部列出）`)
  for (const b of known) console.log(`    ⚠ ${b}（已知）`)
}

const T0 = performance.now()
if (RUN_WORLD) {
  console.log(`—— 世界（默认宽 ${S}；耗时单位 ms）——`)
  for (const c of WORLD_CASES) if (selected(c.name, !!c.quick)) await runWorld(c)
}
if (RUN_SETTLE) {
  console.log('—— 聚落（耗时单位 ms）——')
  for (const c of SETTLE_CASES) if (selected(c.name, !!c.quick)) await runSettlement(c)
}
const failed = outcomes.filter((o) => o.bad.length)
const skipped = outcomes.filter((o) => o.skipped)
const knownHit = KNOWN.filter((k) => outcomes.some((o) => o.known?.some((b) => k.re.test(b))))
console.log(
  `\n${outcomes.length} 组，${failed.length} 组违反不变量，${skipped.length} 组跳过（缺数据），用时 ${((performance.now() - T0) / 1000).toFixed(1)} s` +
    (checkGlyphs ? '' : '；未做缺字检查（没有 scripts/lib/glyphs.ts）'),
)
if (knownHit.length) {
  console.log('已知问题（不判失败）：')
  for (const k of knownHit) console.log(`  ⚠ ${k.note}`)
}
if (failed.length) {
  for (const o of failed) console.log(`  ${o.name}：${o.bad.length} 条`)
  process.exit(1)
}
