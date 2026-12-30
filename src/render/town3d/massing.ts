/**
 * 聚落 → 沙盘数据：建筑（buildings.ts）、城防与院墙（works.ts、gates.ts）、桥（bridges.ts）、码头与船（harbor.ts）、
 * 小品（props.ts）、树（vegetation.ts）与地形网格（relief.ts）。
 * 纯函数，不依赖 three.js 与 DOM，在 Worker 中运行（见 ui/settlement/history.worker.ts）。
 */
import { centroid, clipConvex, type P } from '../../settlement/geom'
import type { Life } from '../../settlement/history'
import { buildingPalette, dioramaOf, type SettleStyleId } from '../../settlement/themes'
import type { Settlement, Wall } from '../../settlement/types'
import { NEVER, Writer, type TownChunk } from './mesh'
import { facades } from './facade'
import { neighbours } from './neighbours'
import { yards } from './yards'
import { building, riseOf, siteOf } from './buildings'
import { fallOf, ruin } from './ruins'
import { builtIndex, cityWall, enclosure, roadIndex, type WCtx } from './works'
import { crossing, moatBridge } from './bridges'
import { boat, pier } from './harbor'
import { fieldProps, landmarkProp, propBuilding, propIndex, rock, wonder } from './props'
import { heightSampler, hex, waterSampler } from './shared'
import { treeInstances, type TreeBuild } from './vegetation'
import { terrainMesh, type TerrainMesh } from './relief'
import { townKits } from './kits'
import { useOf } from './uses'
import { DetailSink, type DetailBuild } from './detail'

/** 种子字符串 → 0 ~ 1 的数 */
function seedOf(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

/** Worker 回传的沙盘数据（数组均可转移） */
export interface TownBuild {
  chunks: TownChunk[]
  trees: TreeBuild
  /** 近景的立体细节（见 detail.ts） */
  detail: DetailBuild
  terrain: TerrainMesh
  /** 三角形总数 */
  tris: number
  /** 构建耗时（毫秒） */
  ms: number
}

/** 构建结果里的全部缓冲（交给别的线程时整块转移，不复制） */
export function townBuffers(town: TownBuild): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>()
  const walk = (v: unknown) => {
    if (ArrayBuffer.isView(v)) out.add(v.buffer as ArrayBuffer)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk(town)
  return [...out]
}

/**
 * 由成长史构建全部体块、树与地形网格（历史上出现过的一切，每样带生卒）。
 * 网格按块（约 8 × 8）切分，供视锥裁剪；块的大小不随城市规模变化太多。
 * 生成器会在画幅以外留下东西（画幅外的农家、院墙、野地）：沙盘只到画幅为止，越界的体块整个不建，
 * 城墙在画幅边上断开，码头按画幅裁切——底座之外不悬着任何几何
 */
export function buildTown(st: Settlement, life: Map<object, Life>, ground?: SettleStyleId): TownBuild {
  // 体块的配色：地面主题的沙盘配色，它没有就用默认主题的
  const look = dioramaOf(ground)
  const t0 = performance.now()
  const culture = st.params.culture
  const nx = Math.max(1, Math.min(10, Math.round(st.width / 400)))
  const nz = Math.max(1, Math.min(10, Math.round(st.height / 400)))
  const w = new Writer(st.width, st.height, nx, nz)
  const kit = townKits.get(culture)
  const detail = new DetailSink(kit.facade, kit.storey)
  const c: WCtx = {
    w,
    kit,
    pal: buildingPalette(look, culture),
    H: heightSampler(st.terrain),
    capital: !!st.params.capital,
    town: { seed: seedOf(st.params.seed), temp: st.params.climate?.temp ?? null, rain: st.params.climate?.rain ?? null },
    st,
    water: waterSampler(st.terrain),
    road: roadIndex(st),
    built: builtIndex(st.buildings.filter((b) => b.kind !== 'torii' && (life.get(b)?.died ?? Infinity) === Infinity).map((b) => b.poly)),
  }
  const setLife = (x: object) => {
    const l = life.get(x)
    const gone = !!l && l.died !== Infinity
    w.begin(l?.born ?? 0, gone ? l.died : NEVER)
    // 如今已不在的（占历史总量的三成多）只在回看成长史时出现，不建近景细节
    w.detail = gone ? null : detail
  }
  // 画幅：点、多边形是否整个落在画幅内（留出 m 米：出檐、墙厚）
  const W = st.width
  const D = st.height
  const inside = (p: P, m: number) => p[0] >= m && p[1] >= m && p[0] <= W - m && p[1] <= D - m
  const within = (poly: P[], m: number) => poly.every((p) => inside(p, m))
  const frame: P[] = [[0.3, 0.3], [W - 0.3, 0.3], [W - 0.3, D - 0.3], [0.3, D - 0.3]]

  const fac = facades(st, life)
  // 墓、摊棚、风车这类"建筑"不按房子盖（见 props.ts）
  const props = propIndex(st)
  const sites = st.buildings.map((b, i) => siteOf(c, b, fac[i], useOf(st, b)))
  const rises = sites.map((s) => riseOf(c, s))
  const fits = neighbours(st, life, rises)
  let until = 0
  // 有的东西排进了历史却从没出现过，出生记作无穷大
  for (const l of life.values()) if (Number.isFinite(l.born)) until = Math.max(until, l.born)
  st.buildings.forEach((b, i) => {
    if (!within(b.poly, 1.6)) return
    setLife(b)
    const ct = centroid(b.poly)
    w.at(ct[0], ct[1])
    w.id = i
    const prop = props.of(b)
    w.fit = fits(i)
    if (prop) return propBuilding(c, b, prop)
    const fall = fallOf(sites[i], life.get(b), until)
    if (fall === null) return building(c, sites[i], st)
    // 倒塌之前是完好的房子，之后是废屋
    w.begin(w.born, fall)
    w.detail = null
    building(c, sites[i], st)
    w.collapse(fall)
    w.detail = detail
    ruin(c, sites[i], rises[i].eave)
  })
  w.id = -1
  w.fit = null
  for (const wall of st.walls) {
    setLife(wall)
    cityWall(c, framed(wall, (p) => inside(p, wall.thickness + 3)))
    for (const b of wall.moat?.bridges ?? []) if (inside(b.p, wall.moat!.width + 6)) moatBridge(c, wall, b)
  }
  for (const e of st.enclosures) {
    if (!within(e, 0.8)) continue
    setLife(e)
    enclosure(c, e)
  }
  for (const x of st.crossings) {
    if (!inside(x.a, 4) || !inside(x.b, 4)) continue
    setLife(x)
    crossing(c, x)
  }
  for (const p of st.piers) {
    const q = within(p, 0.3) ? p : clipConvex(p, frame)
    if (q.length < 3) continue
    setLife(p)
    pier(c, q)
  }
  for (const b of st.boats) {
    if (!inside(b.p, b.len * 0.6)) continue
    setLife(b)
    boat(c, b)
  }
  // 小品：地标点（井、喷泉、雕像、水车）、置石、奇观、田里的草垛
  for (const l of st.landmarks) {
    if (!inside(l.p, 5)) continue
    setLife(l)
    landmarkProp(c, l)
  }
  for (const q of st.parkParts) {
    if (q.kind !== 'rock' || !within(q.poly, 1)) continue
    setLife(q)
    rock(c, q)
  }
  const magic = hex(look.magic)
  for (const x of st.wonders) {
    if (x.kind !== 'leyline' && !inside(x.p, x.r * 1.3 + 3)) continue
    setLife(x)
    wonder(c, x, magic)
  }
  for (const f of st.fields) {
    setLife(f)
    fieldProps(c, f)
  }
  yards(c, life, within, setLife)
  const chunks = w.finish()
  const trees = treeInstances(st, life, c.H)
  return { chunks, trees, detail: detail.finish(), terrain: terrainMesh(st, life), tris: chunks.reduce((s, k) => s + k.ids.length, 0), ms: performance.now() - t0 }
}

/** 城墙按画幅收住：画幅外的墙段不建（当作断开），画幅外的塔与城门去掉 */
function framed(wall: Wall, ok: (p: P) => boolean): Wall {
  if (wall.loop.every(ok)) return wall
  const n = wall.loop.length
  return {
    ...wall,
    solid: wall.solid.map((s, i) => s && ok(wall.loop[i]) && ok(wall.loop[(i + 1) % n])),
    towers: wall.towers.filter(ok),
    gates: wall.gates.filter((g) => ok(g.p)),
  }
}
