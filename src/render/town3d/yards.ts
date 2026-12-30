/**
 * 院落的造景：在院墙围着的院子、屋后的园地与合院的天井里找空当，摆上各文明的家什与小景（见 kits.ts 的 YardKit）。
 * 靠墙的（柴垛、水缸、晾架）贴着院边、背对着墙；当中的（菜畦、水池、石桌）落在开阔处。
 * 避开房屋、道路、水面、树干、院墙与彼此；位置与取舍只由坐标的哈希决定，同一座城每次相同。
 * 全部是近景细节的实例（detail.ts），走远了缩进地里，不进体块网格。纯函数，在 Worker 中运行
 */
import { BoxGrid, area, bboxOf, edgeDist, perp, pointInPoly, rot, type BBox, type P, type Poly } from '../../settlement/geom'
import type { Life } from '../../settlement/history'
import { GRAIN, SHAPE } from './detail'
import { sub, type Frame, type RGB, type Writer } from './mesh'
import { mid } from './groups'
import { wardAt } from '../../settlement/wardAt'
import { hash } from './worksMesh'
import type { WCtx } from './works'

type V3 = readonly [number, number, number]
/** 家什画到多远（米） */
const REACH = 170

/** 一件家什的画笔：坐标都在它自己的框里（s 沿墙、t 离墙朝外、高度自地面量起），单位米 */
export class Yard {
  constructor(
    private w: Writer,
    readonly f: Frame,
    /** 地面高度 */
    readonly g: number,
    /** 这一件的随机数（0 ~ 1） */
    readonly tone: number,
  ) {}
  /** 第 k 个随机数 */
  h(k: number): number {
    return hash(this.f.c[0], this.f.c[1], 40 + k)
  }
  private add(shape: number, s: number, t: number, y: number, X: V3, Y: V3, hx: number, hy: number, hz: number, col: RGB, grain: number) {
    const { c, u, v } = this.f
    this.w.detail?.add(shape, c[0] + u[0] * s + v[0] * t, this.g + y, c[1] + u[1] * s + v[1] * t, X, Y, hx, hy, hz, col, grain, REACH, this.w)
  }
  /** 局部框里的水平方向：自 u 转 turn 弧度 */
  private dir(turn: number): V3 {
    const { u, v } = this.f
    const x = Math.cos(turn)
    const y = Math.sin(turn)
    return [u[0] * x + v[0] * y, 0, u[1] * x + v[1] * y]
  }
  /** 立着的长方体：高 y0 ~ y1（y0 为 0 时脚埋进地里），半长 a（沿 s）、半宽 b；turn 为水平转角 */
  box(s: number, t: number, y0: number, y1: number, a: number, b: number, col: RGB, grain: number = GRAIN.plain, turn = 0) {
    const lo = y0 > 0 ? y0 : -0.3
    this.add(SHAPE.box, s, t, (lo + y1) / 2, this.dir(turn), [0, 1, 0], a, (y1 - lo) / 2, b, col, grain)
  }
  /** 插在地里的细杆：高 h，半长 a、半宽 b；各歪一点 */
  post(s: number, t: number, h: number, a: number, b: number, col: RGB, grain: number = GRAIN.wood) {
    const X = this.dir(0)
    const k = (hash(this.f.c[0] + s, this.f.c[1] + t, 90) - 0.5) * 0.14
    const l = Math.sqrt(1 + k * k)
    this.add(SHAPE.box, s, t, (h - 0.3) / 2, X, [(-X[2] * k) / l, 1 / l, (X[0] * k) / l], a, (h + 0.3) / 2, b, col, grain)
  }
  /** 八角的柱（桶、缸、圆石墩）：过中心的四条，两两错开 45 度；细的只用一个方柱 */
  drum(s: number, t: number, y0: number, y1: number, r: number, col: RGB, grain: number = GRAIN.plain) {
    if (r < 0.16) return this.box(s, t, y0, y1, r * 0.85, r * 0.85, col, grain, this.tone)
    for (let k = 0; k < 4; k++) this.box(s, t, y0, y1 - k * 0.0015, r, r * 0.415, col, grain, (k * Math.PI) / 4 + this.tone)
  }
  /** 半圆的条（叶垄、原木、灌木团）：底高 y，半长 a，拱高 h，半宽 b */
  roll(s: number, t: number, y: number, a: number, h: number, b: number, col: RGB, grain: number = GRAIN.crop, turn = 0) {
    this.add(SHAPE.roll, s, t, y, this.dir(turn), [0, 1, 0], a, h, b, col, grain)
  }
  /** 修剪成团的灌木 */
  bush(s: number, t: number, r: number, col: RGB, y = 0) {
    for (const k of [0, 1.05, 2.1]) this.roll(s, t, y - 0.05, r * 0.82, r * (0.95 - k * 0.04), r * 0.78, col, GRAIN.crop, k + this.tone * 3)
  }
  /** 斜板：中心 (s, t, y)，沿 s 半长 a，沿坡半宽 b，坡朝 +t 降下 k（正切） */
  slope(s: number, t: number, y: number, a: number, b: number, k: number, col: RGB, grain: number) {
    const { u, v } = this.f
    const L = Math.sqrt(1 + k * k)
    this.add(SHAPE.box, s, t, y, [u[0], 0, u[1]], [(v[0] * k) / L, 1 / L, (v[1] * k) / L], a, 0.03, b * L, col, grain)
  }
  /** 小两坡：檐口高 y，半长 a、半宽 b、坡度 k */
  roof(s: number, t: number, y: number, a: number, b: number, k: number, col: RGB, grain: number = GRAIN.shingle) {
    for (const e of [-1, 1]) this.slope(s, t + (e * b) / 2, y + (b * k) / 2, a, b / 2 + 0.03, k * e, col, grain)
  }
}

/** 一种家什或小景 */
export interface YardItem {
  /** 占地的半径（米，不超过 1.8） */
  r: number
  /** 靠着院边，还是摆在当中 */
  at: 'edge' | 'open'
  weight: number
  /** 可以成排地挨着摆几份（菜畦） */
  row?: boolean
  /** 院子至少多大（平方米）才摆 */
  min?: number
  draw(y: Yard): void
}

/** 各文明通用的家什：形状与占地在这里，多常见、多大的院子才摆由各文明定 */
type Shape = Omit<YardItem, 'weight' | 'min'>

/** 摆在院子里的东西：围墙里的院子、屋后敞开的园地、合院的天井 */
export interface YardKit {
  walled: YardItem[]
  garden: YardItem[]
  court: YardItem[]
}

const SKIP = new Set(['cemetery', 'park', 'castle', 'temple', 'barracks', 'noble'])
const CELL = 8

/** 全城的院落造景 */
export function yards(c: WCtx, life: Map<object, Life>, within: (p: Poly, m: number) => boolean, setLife: (x: object) => void) {
  const { st, kit, H } = c
  if (!kit.yard) return
  // 已经占用的地方：树干与摆好的东西
  const taken = new BoxGrid<{ p: P; r: number }>(CELL)
  const around = (p: P, r: number): BBox => [p[0] - r, p[1] - r, p[0] + r, p[1] + r]
  const take = (p: P, r: number) => taken.add(around(p, r), { p, r })
  const clash = (p: P, r: number) => taken.some(around(p, r), (q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) < r + q.r)
  for (const t of st.trees) if ((life.get(t)?.died ?? Infinity) === Infinity) take(t.p, 0.5)
  for (const l of st.landmarks) take(l.p, 2.6)

  const furnish = (owner: object, poly: Poly, items: readonly YardItem[], wall: number) => {
    if (!items.length || (life.get(owner)?.died ?? Infinity) !== Infinity || !within(poly, 1)) return
    const S = area(poly)
    if (S < 14) return
    const ct = mid(poly)
    if (H(ct[0], ct[1]) < 0) return
    const box = bboxOf(poly)
    const u = longest(poly)
    const n = Math.min(9, Math.max(1, Math.round(Math.sqrt(S) / 3.4 + hash(ct[0], ct[1], 1) * 1.6 - 0.6)))
    // 已经摆下的：后来的先往它们旁边放，聚成一角，不撒得满院都是
    const set: { f: Frame; r: number }[] = []
    setLife(owner)
    c.w.at(ct[0], ct[1])
    let last = null as YardItem | null
    const used = new Set<YardItem>()
    for (let i = 0; i < n; i++) {
      const again: YardItem | null = last?.row && hash(ct[0], ct[1], 60 + i) < 0.62 ? last : null
      const it: YardItem | null = again ?? choose(items, S, hash(ct[0], ct[1], 10 + i))
      // 除了菜畦，一座院子里同一样只摆一份
      if (!it || (used.has(it) && !it.row)) continue
      for (let k = 0; k < 9; k++) {
        const a = hash(ct[0], ct[1], 100 + i * 17 + k)
        const b = hash(ct[0], ct[1], 300 + i * 17 + k)
        const by = k < 5 && set.length && it.at === 'open' ? set[set.length - 1 - (k % Math.min(2, set.length))] : null
        const f = by ? beside(by, it.r, k) : it.at === 'edge' ? edgeSpot(poly, a, it.r + wall) : openSpot(box, u, a, b)
        const p = f.c
        if (!pointInPoly(p, poly) || edgeDist(p, poly) < it.r + wall - 0.05 || c.built(p, it.r + 0.45) || clash(p, it.r + 0.2)) continue
        if (c.water(p[0], p[1]) < it.r + 1) continue
        const road = c.road(p, 12)
        if (road && road.d < road.width / 2 + it.r + 0.3) continue
        const at = [H(p[0] - it.r, p[1]), H(p[0] + it.r, p[1]), H(p[0], p[1] - it.r), H(p[0], p[1] + it.r)]
        const lo = Math.min(...at)
        const hi = Math.max(...at)
        if (hi - lo > 0.3 + it.r * 0.12) continue
        take(p, it.r)
        set.push({ f, r: it.r })
        // 摆得不那么正：靠墙的歪得少，当中的多些（后来的仍挨着摆正的框排）
        it.draw(new Yard(c.w, askew(f, (hash(p[0], p[1], 8) - 0.5) * (it.at === 'edge' ? 0.14 : 0.3)), (lo + hi) / 2, hash(p[0], p[1], 7)))
        last = it
        used.add(it)
        break
      }
    }
  }

  const done = new BoxGrid<Poly>(24)
  for (const e of st.enclosures) {
    const t = wardAt(st, mid(e))?.type
    if (t && SKIP.has(t)) continue
    furnish(e, e, kit.yard.walled, 0.45)
    done.add(bboxOf(e), e)
  }
  for (const g of st.greens) {
    if (g.kind !== 'garden' && g.kind !== 'courtyard') continue
    const p = mid(g.poly)
    if (done.at(p).some((e) => pointInPoly(p, e))) continue
    furnish(g, g.poly, g.kind === 'garden' ? kit.yard.garden : kit.yard.court, 0.25)
  }
}

/** 框水平转 t 弧度 */
function askew(f: Frame, t: number): Frame {
  const u = rot(f.u, t)
  return { ...f, u, v: perp(u) }
}

/** 挨着已经摆下的一件：前后左右轮着试，朝向相同 */
function beside(q: { f: Frame; r: number }, r: number, k: number): Frame {
  const d = q.r + r + 0.3
  return sub(q.f, k % 4 === 0 ? d : k % 4 === 1 ? -d : 0, k % 4 === 2 ? d : k % 4 === 3 ? -d : 0, 0, 0)
}

function choose(items: readonly YardItem[], S: number, t: number): YardItem | null {
  const ok = items.filter((i) => S >= (i.min ?? 0))
  let x = t * ok.reduce((s, i) => s + i.weight, 0)
  for (const i of ok) if ((x -= i.weight) < 0) return i
  return ok[ok.length - 1] ?? null
}

/** 院边上的一处：v 朝院内 */
function edgeSpot(poly: Poly, t: number, d: number): Frame {
  let total = 0
  const L = poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length]
    const l = Math.hypot(q[0] - p[0], q[1] - p[1])
    total += l
    return l
  })
  let x = t * total
  let i = 0
  while (i < poly.length - 1 && x > L[i]) x -= L[i++]
  const p = poly[i]
  const q = poly[(i + 1) % poly.length]
  const l = L[i] || 1
  let u: P = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]
  const c0: P = [p[0] + u[0] * x, p[1] + u[1] * x]
  if (!pointInPoly([c0[0] - u[1] * 0.2, c0[1] + u[0] * 0.2], poly)) u = [-u[0], -u[1]]
  const f: Frame = { c: c0, u, v: [-u[1], u[0]], a: 0, b: 0 }
  return sub(f, 0, d, 0, 0)
}

/** 最长一边的方向 */
function longest(poly: Poly): P {
  let u: P = [1, 0]
  let bl = 0
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    const l = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (l > bl) {
      bl = l
      u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]
    }
  })
  return u
}

/** 当中的一处：朝向为 u */
const openSpot = (box: BBox, u: P, a: number, b: number): Frame => ({ c: [box[0] + (box[2] - box[0]) * (0.15 + a * 0.7), box[1] + (box[3] - box[1]) * (0.15 + b * 0.7)], u, v: [-u[1], u[0]], a: 0, b: 0 })

// —————————————————————— 各文明通用的几样 ——————————————————————

const SOIL: RGB = [92, 72, 52]
const WOOD: RGB = [118, 96, 72]
const CROPS: RGB[] = [[92, 124, 62], [112, 138, 70], [78, 108, 66], [134, 142, 82], [98, 120, 92]]
const BLOOM: RGB[] = [[196, 92, 96], [214, 168, 86], [176, 128, 176], [226, 214, 190]]

/** 菜畦：两三条垄好的地，几样菜，偶尔插着豆架；edge 为畦边的材料（木板、石、砖）；不给时只是土垄 */
export const beds = (edge?: RGB): Shape => ({
  r: 1.75,
  at: 'open',
  row: true,
  draw(y) {
    const n = 2 + Math.floor(y.h(1) * 2)
    for (let i = 0; i < n; i++) {
      // 各垄长短不一，两头不齐
      const t = (i - (n - 1) / 2) * 1.05 + (y.h(20 + i) - 0.5) * 0.12
      const k = 0.72 + 0.28 * y.h(24 + i)
      const s = (1 - k) * (y.h(28 + i) - 0.5) * 2.6
      if (edge) y.box(s, t, 0, 0.16, 1.45 * k, 0.42, edge, GRAIN.wood)
      y.box(s, t, 0, edge ? 0.17 : 0.12, 1.39 * k, 0.36, SOIL)
      const col = CROPS[Math.floor(y.h(2 + i) * CROPS.length)]
      if (y.h(5 + i) > 0.78) {
        // 豆架
        for (let j = 0; j < 4; j++) y.post(s + (-1.1 + j * 0.73) * k, t, 1.2 + y.h(32 + j) * 0.3, 0.02, 0.02, WOOD)
        // 藤叶一段高一段低，中间有缺
        for (let j = 0; j < 3; j++) {
          const r = y.h(36 + i * 3 + j)
          if (r > 0.12) y.box(s + (j - 1) * 0.76 * k, t, 0.35, 0.85 + r * 0.5, 0.39 * k, 0.07 + r * 0.04, col, GRAIN.crop)
        }
      } else
        for (const e of [-0.17, 0.17])
          // 菜一段段地长，收过的地方空着
          for (let j = 0; j < 3; j++) {
            const r = y.h(45 + i * 6 + j + (e > 0 ? 3 : 0))
            if (r > 0.14) y.roll(s + (j - 1) * 0.87 * k, t + e, 0.13, 0.42 * k, 0.13 + r * 0.22, 0.1 + r * 0.06, col)
          }
    }
  },
})

/** 花圃：一圈矮边里几丛花 */
export const flowers = (edge: RGB): Shape => ({
  r: 1.15,
  at: 'edge',
  draw(y) {
    y.box(0, 0, 0, 0.2, 1.05, 0.62, edge, GRAIN.stone)
    y.box(0, 0, 0, 0.22, 0.95, 0.52, SOIL)
    for (let i = 0; i < 4; i++) y.bush(-0.7 + i * 0.47, (y.h(i) - 0.5) * 0.4, 0.26 + y.h(4 + i) * 0.1, i & 1 ? CROPS[2] : BLOOM[Math.floor(y.h(8 + i) * 4)], 0.2)
  },
})

/** 柴垛：码好的劈柴，上面搭一片遮雨的板 */
export const woodpile = (cover: RGB, grain: number = GRAIN.shingle): Shape => ({
  r: 1.1,
  at: 'edge',
  draw(y) {
    for (const s of [-0.95, 0.95]) y.box(s, 0, 0, 1.25, 0.05, 0.3, WOOD, GRAIN.wood)
    for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) y.roll(-0.72 + i * 0.29 + (j & 1 ? 0.06 : 0), 0, 0.02 + j * 0.25, 0.3, 0.25, 0.14, [140 + y.h(i + j * 6) * 24, 112, 82], GRAIN.wood, Math.PI / 2)
    y.slope(0, 0.02, 1.34, 1.15, 0.46, 0.28, cover, grain)
  },
})

/** 几口桶或缸：lid 为口沿里的颜色（水面、盖板） */
export const jars = (col: RGB, lid: RGB, grain: number, squat = 1): Shape => ({
  r: 1,
  at: 'edge',
  draw(y) {
    const n = 2 + Math.floor(y.h(1) * 2)
    for (let i = 0; i < n; i++) {
      const s = (i - (n - 1) / 2) * 0.68
      const t = (y.h(3 + i) - 0.5) * 0.3
      const r = 0.25 + y.h(6 + i) * 0.07
      const top = (0.62 + y.h(9 + i) * 0.2) * squat
      y.drum(s, t, 0, top, r, col, grain)
      y.drum(s, t, top, top + 0.02, r * 0.8, lid)
    }
  },
})

/** 晾衣绳：两根杆，绳上搭着几块布 */
export const clothesline = (cols: readonly RGB[]): Shape => ({
  r: 1.7,
  at: 'open',
  draw(y) {
    for (const s of [-1.55, 1.55]) y.post(s, 0, 1.95, 0.04, 0.04, WOOD)
    y.box(0, 0, 1.86, 1.88, 1.55, 0.012, [196, 186, 166])
    for (let i = 0; i < 4; i++) {
      if (y.h(i) < 0.15) continue
      y.box(-1.1 + i * 0.73, 0, 1.86 - 0.55 - y.h(5 + i) * 0.4, 1.87, 0.24 + y.h(9 + i) * 0.08, 0.015, cols[Math.floor(y.h(12 + i) * cols.length)])
    }
  },
})

/** 棚架下的桌凳：架上爬满藤叶 */
export const arbor = (wood: RGB, table: RGB): Shape => ({
  r: 1.6,
  at: 'open',
  draw(y) {
    for (let i = 0; i < 3; i++) for (const e of [-1, 1]) y.post(-1.3 + 1.3 * i, e * 0.95, 2.1, 0.05, 0.05, wood)
    for (const e of [-1, 1]) y.box(0, e * 0.95, 2.1, 2.18, 1.42, 0.04, wood, GRAIN.wood)
    for (let i = 0; i < 5; i++) y.box(-1.2 + i * 0.6, 0, 2.18, 2.23, 0.035, 1.1, wood, GRAIN.wood)
    for (let i = 0; i < 6; i++) y.roll(-1.05 + (i % 3) * 1.0 + y.h(i) * 0.2, (i < 3 ? -0.5 : 0.45) + y.h(6 + i) * 0.15, 2.16, 0.5 + y.h(12 + i) * 0.15, 0.2, 0.46, CROPS[i % 3], GRAIN.crop, y.h(20 + i) * 0.6)
    y.box(0, 0, 0.66, 0.74, 0.62, 0.34, table, GRAIN.wood)
    y.box(0, 0, 0, 0.66, 0.4, 0.06, table, GRAIN.wood)
    for (const e of [-1, 1]) y.box(0, e * 0.62, 0, 0.42, 0.6, 0.11, table, GRAIN.wood)
  },
})

/** 鸡舍：架空的小木屋连一段矮栅，几只鸡 */
export const coop = (roof: RGB, grain: number): Shape => ({
  r: 1.55,
  at: 'edge',
  draw(y) {
    for (const s of [-0.95, -0.15]) for (const t of [-0.35, 0.35]) y.box(s, t, 0, 0.4, 0.04, 0.04, WOOD, GRAIN.wood)
    y.box(-0.55, 0, 0.4, 1.05, 0.48, 0.42, [134, 106, 78], GRAIN.wood)
    y.box(-0.06, 0, 0.45, 0.85, 0.02, 0.14, [48, 38, 30])
    y.roof(-0.55, 0, 1.03, 0.58, 0.54, 0.7, roof, grain)
    for (let i = 0; i < 6; i++) y.post(0.1 + i * 0.27, 0.62, 0.55, 0.02, 0.02, WOOD)
    y.box(0.78, 0.62, 0.4, 0.44, 0.7, 0.015, WOOD, GRAIN.wood)
    for (let i = 0; i < 3; i++) {
      const s = 0.35 + y.h(i) * 0.9
      const t = -0.35 + y.h(4 + i) * 0.75
      const col: RGB = y.h(8 + i) > 0.5 ? [222, 214, 198] : [148, 90, 58]
      y.roll(s, t, 0.12, 0.13, 0.16, 0.08, col, GRAIN.plain, y.h(12 + i) * 6)
      y.box(s + 0.1, t, 0.24, 0.36, 0.035, 0.035, col)
    }
  },
})
