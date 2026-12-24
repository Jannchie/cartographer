import * as dmath from '../gen/dmath'
import { addTo, interner } from '../gen/util'
import { dist, lerpP, segCross, segDist, type P } from '../settlement/geom'
import { SegGrid, type Seg } from '../settlement/roads'
import type { Road } from '../settlement/types'

// 路口的圆角：两条路的路边在内角处用一段弧相接（二维地图与沙盘地面共用）

/** 路口两条路之间内角上补的一块：近似三角形，斜边是往里凹的弧（用几段折线） */
export interface RoadCorner {
  kind: Road['kind']
  poly: P[]
  /** 往外放出路缘宽的同一块 */
  curb: P[]
}

/** 画法的先后：两条路里先画的那种铺这块圆角，后画的压在上面 */
const LAYER: Partial<Record<Road['kind'], number>> = { highway: 0, lane: 1, street: 2, main: 2 }
/** 路缘宽 */
const CURB = 0.4
/** 两条路的方向差在这个范围里才有内角可补（弧度） */
const MIN_ANGLE = 0.3
const MAX_ANGLE = 2.75

interface Arm {
  a: number
  u: P
  hw: number
  len: number
  kind: Road['kind']
}

const cornerMemo = new WeakMap<Road[], RoadCorner[]>()
const interned = interner<RoadCorner>(40000)
/** 一个路口的各块圆角只看路口的位置与哪几条路经过：成长动画里同一个路口不必重算 */
const junctions = interner<RoadCorner[]>(20000)
const roadIds = new WeakMap<Road, number>()
let roadNext = 0
const idOf = (r: Road) => {
  let id = roadIds.get(r)
  if (id === undefined) roadIds.set(r, (id = roadNext++))
  return id
}
/** 换了一座城：旧城的路口不会再命中，放掉 */
export function clearRoadCorners() {
  interned.clear()
  junctions.clear()
}

/**
 * 各个路口内角的圆角：两条路的路边在这里用一段弧相接，而不是硬生生的折角。
 * 同样的路口总给同一个对象（地面贴图按对象认哪一块没变）
 */
export function roadCorners(roads: Road[]): RoadCorner[] {
  let out = cornerMemo.get(roads)
  if (!out) cornerMemo.set(roads, (out = buildCorners(roads)))
  return out
}

function buildCorners(all: Road[]): RoadCorner[] {
  const roads = all.filter((r) => LAYER[r.kind] !== undefined && r.line.length > 1)
  const net = new SegGrid()
  roads.forEach((r, i) => net.add(r.line, r.width / 2, i))
  // 路口：端头落在别的路上的地方，与两条路交叉的地方；挨在一起的并成一个
  const cells = new Map<number, P[]>()
  const nodes: P[] = []
  const add = (p: P) => {
    const cx = Math.floor(p[0] / 4)
    const cy = Math.floor(p[1] / 4)
    for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) if (cells.get(y * 65536 + x)?.some((q) => dist(p, q) < 1.5)) return
    addTo(cells, cy * 65536 + cx, p)
    nodes.push(p)
  }
  roads.forEach((r, i) => {
    for (const e of [r.line[0], r.line[r.line.length - 1]]) for (const s of net.around(e, 1)) if (s.road !== i && segDist(e, s.a, s.b).d < 0.6) { add(e); break }
  })
  net.segs.forEach((s) => {
    const m = lerpP(s.a, s.b, 0.5)
    for (const o of net.around(m, dist(s.a, s.b) / 2)) {
      if (o.road! <= s.road!) continue
      const x = segCross(s.a, s.b, o.a, o.b)
      if (x) add(lerpP(s.a, s.b, x.t))
    }
  })
  return nodes.flatMap((J) => {
    // 从路口伸出去的各条路臂
    const best = new Map<number, { d: number; s: Seg; p: P }>()
    for (const s of net.around(J, 1.5)) {
      const { d, t } = segDist(J, s.a, s.b)
      if (d < 1.5 && d < (best.get(s.road!)?.d ?? Infinity)) best.set(s.road!, { d, s, p: lerpP(s.a, s.b, t) })
    }
    if (best.size < 2) return []
    return junctions(`${J}|${[...best.keys()].map((i) => idOf(roads[i]))}`, () => cornersAt(J, [...best].map(([i, b]) => ({ ...b, road: roads[i] }))))
  })
}

/** 路口 J 的各块圆角；at 是经过这里的每条路离它最近的一段 */
function cornersAt(J: P, at: { s: Seg; p: P; road: Road }[]): RoadCorner[] {
  const out: RoadCorner[] = []
  const arms: Arm[] = []
  for (const b of at) {
    const { line, width, kind } = b.road
    const k = line.indexOf(b.s.a)
    for (const dir of [1, -1]) {
      // 沿路走出去几米定方向
      let q = b.p
      let len = 0
      for (let j = dir > 0 ? k + 1 : k; j >= 0 && j < line.length && len < 7; j += dir) {
        len += dist(q, line[j])
        q = line[j]
      }
      const D = dist(J, q)
      if (D < 2.5) continue
      const u: P = [(q[0] - J[0]) / D, (q[1] - J[1]) / D]
      arms.push({ a: dmath.atan2(u[1], u[0]), u, hw: width / 2, len: D, kind })
    }
  }
  if (arms.length < 3) return out
  arms.sort((x, y) => x.a - y.a)
  // 几乎同向的（重合的两段）只留宽的
  const list: Arm[] = []
  for (const x of arms) {
    const last = list[list.length - 1]
    if (last && x.a - last.a < MIN_ANGLE) {
      if (x.hw > last.hw) list[list.length - 1] = x
    } else list.push(x)
  }
  list.forEach((x, k) => {
    const y = list[(k + 1) % list.length]
    const th = (y.a - x.a + Math.PI * 2) % (Math.PI * 2)
    if (th < MIN_ANGLE || th > MAX_ANGLE) return
    const c = corner(J, x, y, th)
    if (c) out.push(c)
  })
  return out
}

/** 相邻两条路臂 x、y（y 在 x 逆时针 th 处）之间的圆角 */
function corner(J: P, x: Arm, y: Arm, th: number): RoadCorner | null {
  const sin = dmath.sin(th)
  const cos = dmath.cos(th)
  const kind = LAYER[x.kind]! <= LAYER[y.kind]! ? x.kind : y.kind
  const make = (pad: number): P[] | null => {
    const hx = x.hw + pad
    const hy = y.hw + pad
    // 两条路边的交点沿各自的路离路口多远
    const cx = (hy + hx * cos) / sin
    const cy = (hx + hy * cos) / sin
    // 弧的半径约为窄的那条路的宽；夹角越尖切点退得越远
    const t = Math.min(6, ((Math.min(x.hw, y.hw) * 1.5) / dmath.sin(th / 2)) * dmath.cos(th / 2) + 0.6, x.len - Math.max(0, cx), y.len - Math.max(0, cy))
    if (!(t > 0.4)) return null
    const C: P = [J[0] + x.u[0] * cx - x.u[1] * hx, J[1] + x.u[1] * cx + x.u[0] * hx]
    const A: P = [C[0] + x.u[0] * t, C[1] + x.u[1] * t]
    const B: P = [C[0] + y.u[0] * t, C[1] + y.u[1] * t]
    const arc: P[] = []
    for (let k = 0; k <= 5; k++) {
      const v = k / 5
      const p = lerpP(A, C, v)
      arc.push(lerpP(p, lerpP(C, B, v), v))
    }
    return [J, [J[0] + x.u[0] * (cx + t), J[1] + x.u[1] * (cx + t)], ...arc, [J[0] + y.u[0] * (cy + t), J[1] + y.u[1] * (cy + t)]]
  }
  const poly = make(0)
  if (!poly) return null
  const key = `${kind}|${poly.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')}`
  return interned(key, () => ({ kind, poly, curb: make(CURB) ?? poly }))
}
