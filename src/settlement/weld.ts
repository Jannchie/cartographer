import type { Ctx } from './ctx'
import { BoxGrid, bboxOf, dist, edgeDist, lerpP, pointInPoly, polylineLength, resample, segCross, segDist, segPolyDist, type P } from './geom'
import { coexist, everOf, lifeOf as lifeIn, type Life } from './history'
import { SegGrid, type Seg } from './roads'
import type { Road } from './types'
import * as dmath from '../gen/dmath'
import { addTo, interner } from '../gen/util'

/**
 * 路网收尾：干道、街、巷分头生成，又按时间切过段、为房子让过路，会留下几种毛病——
 * - 重合：两条路叠着、或者路面贴着路面并排走了一段：留宽的那条，断开处接上去；
 * - 冒头：穿过别的路以后多出一小截：截到路口；
 * - 差一点：停在别的路跟前或路边上：接到那条路的中心线上；
 * - 线头：伸出去不到两个半路宽就断了，看不出是条巷子：去掉；尽端路伸过了最后一户人家的，退到那户门前；
 * - 孤路：不通别处、两旁又几乎没有房子的一片，或者短得看不出是条路的一片：整片去掉。
 * 只删、只接，不挪路的位置，两旁的房子不受影响。做完以后，每个端头要么正好落在别的路的中心线上，要么是条像样的尽端路。
 */

/** 端头离别的路的路边不到这么多米，就该接上 */
const REACH = 4
/** 叠着走不到这么长（米）的不算重合：斜着并进来的路口本来就有一小段贴着 */
const LAP = 14
/** 尽端路露在外面的一截至少是路宽的这么多倍 */
const STUB = 2.5
/** 路边这么近（米）有房子，这段路就有人用 */
const SERVE = 9
/** 尽端路最多伸过最后一户这么多米 */
const SPARE = 6
/** 不通别处的一片路，从头到尾至少是路宽的这么多倍才留 */
const LONE = 4
/** 城门、桥头、栈桥这么近的端头不剪 */
const KEEP = 9
/** 已经落在中心线上 */
const ON = 0.05

/** 挡路的东西：房子（house）或院墙 */
interface Solid {
  poly: P[]
  l: Life
  house: boolean
}

export function weldRoads(ctx: Ctx) {
  const { T, MW, MH } = ctx
  const h = ctx.history
  const lifeOf = (x: object): Life => lifeIn(h, x)
  const all = everOf(ctx, 'roads').filter((r) => {
    const l = lifeOf(r)
    return r.kind !== 'path' && r.kind !== 'stair' && r.line.length > 1 && l.born < l.died
  })
  // 房子、院墙按外框登记到格子里：查某一段路旁边、底下有没有
  const solids = new BoxGrid<Solid>(32)
  const put = (poly: P[], l: Life, house: boolean) => {
    if (l.born < l.died) solids.add(bboxOf(poly), { poly, l, house })
  }
  for (const b of everOf(ctx, 'buildings')) if (b.kind !== 'torii') put(b.poly, lifeOf(b), true)
  for (const e of everOf(ctx, 'enclosures')) put(e, lifeOf(e), false)
  /** r 的路面从 a 铺到 b 会不会压到同时在的房子、院墙 */
  const presses = (r: Road, a: P, b: P) => {
    const hw = r.width / 2 - 0.25
    const l = lifeOf(r)
    return solids.some([Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw], (o) => coexist(l, o.l) && segPolyDist(a, b, o.poly) < hw)
  }
  for (const r of all) r.line = unfold(r.line)
  const roads = dropLaps(ctx, all, lifeOf, presses)
  const lives = roads.map(lifeOf)
  const both = (i: number, j: number) => coexist(lives[i], lives[j])

  const anchors: P[] = ctx.out.crossings.flatMap((c) => [c.a, c.b])
  for (const w of ctx.out.walls) for (const g of w.gates) anchors.push(g.p)
  for (const p of ctx.out.piers) anchors.push(...p)
  const kept = (q: P) => q[0] < KEEP || q[1] < KEEP || q[0] > MW - KEEP || q[1] > MH - KEEP || anchors.some((a) => dist(a, q) < KEEP)
  /** a → b 这一小段修得了路：不下水、不穿墙。born 是这条路修的时刻：那时已经拆掉的老城墙不挡路（走廊还登记着，见 Ctx.razedWalls） */
  const clear = (a: P, b: P, born: number) => {
    const razed = ctx.razedWalls.filter((w) => w.died <= born)
    for (const w of razed) ctx.corridors.suspend(w.from, w.to, true)
    const n = Math.ceil(dist(a, b))
    let ok = true
    for (let k = 1; k <= n && ok; k++) {
      const q = lerpP(a, b, k / n)
      ok = T.waterAt(q) >= 1 && !ctx.corridors.hits(q, 0, ['wall'])
    }
    for (const w of razed) ctx.corridors.suspend(w.from, w.to, false)
    return ok
  }

  /** q 旁边（离路边 SERVE 米以内）有没有和这条路（生卒 l）同时在的房子 */
  const served = (q: P, hw: number, l: Life) => {
    const R = hw + SERVE
    return solids.some([q[0] - R, q[1] - R, q[0] + R, q[1] + R], (b) => b.house && coexist(l, b.l) && (pointInPoly(q, b.poly) || edgeDist(q, b.poly) < R))
  }

  const gone = new Set<number>()
  /** 各个端头接在哪条路上（-1 还没看过，-2 是定下来的尽端）：那条路没动过就不必再看 */
  const state = new Int32Array(roads.length * 2).fill(-1)
  let touched = new Set<number>()
  // 剪掉一截可能让接在它上面的路又悬空，再来一遍
  for (let pass = 0; pass < 8; pass++) {
    const net = new SegGrid()
    roads.forEach((r, i) => !gone.has(i) && net.add(r.line, r.width / 2, i))
    /** 离 q 最近的别的路（按到中心线的距离）。先看不比它早拆的：接在早拆的路上，那条路一拆又悬空了 */
    const nearest = (q: P, i: number, reach: number) => nearestOf(q, i, reach, true) ?? nearestOf(q, i, reach, false)
    const nearestOf = (q: P, i: number, reach: number, lasting: boolean) => {
      let best: { p: P; d: number; s: Seg } | null = null
      for (const s of net.around(q, reach)) {
        if (s.road === i || gone.has(s.road!) || !both(i, s.road!) || (lasting && lives[s.road!].died < lives[i].died)) continue
        const { d, t } = segDist(q, s.a, s.b)
        if (d <= reach && (!best || d < best.d)) best = { p: lerpP(s.a, s.b, t), d, s }
      }
      return best
    }
    let changed = false
    // 这一遍里改过端头的路：索引里还是它的旧样子，别的路下一遍再往它上面接（不然两个端头会互相追着挪）
    const moved = new Set<number>()
    const dead = gone.size
    for (let i = 0; i < roads.length; i++) {
      if (gone.has(i)) continue
      const st = [state[i * 2], state[i * 2 + 1]]
      if (st.every((v) => v === -2 || (v >= 0 && !touched.has(v))) && !touched.has(i)) continue
      const r = roads[i]
      if (dist(r.line[0], r.line[r.line.length - 1]) < 1) continue
      for (const head of [true, false]) {
        // 从这一头往里排
        let line = head ? r.line : [...r.line].reverse()
        const e = line[0]
        const hit = nearest(e, i, r.width / 2 + 8 + REACH)
        const slot = i * 2 + (head ? 0 : 1)
        state[slot] = -1
        if (hit && hit.d <= ON) {
          state[slot] = hit.s.road!
          continue
        }
        if (hit && moved.has(hit.s.road!)) {
          changed = true
          continue
        }
        const firm = kept(e)
        const total = polylineLength(line)
        const put = (l: P[]) => {
          line = l
          r.line = head ? l : [...l].reverse()
          changed = true
          moved.add(i)
        }
        // 往里走，碰到的头一个路口：离端头多远、落在哪
        let at = Infinity
        let cut: { k: number; p: P } | null = null
        let hw = 0
        let by = -1
        const look = Math.min(total, Math.max(16, r.width * STUB + 8))
        for (let k = 0, s0 = 0; k + 1 < line.length && s0 < look && !cut; k++) {
          const a = line[k]
          const b = line[k + 1]
          const L = dist(a, b)
          if (L < 1e-6) continue
          const mid = lerpP(a, b, 0.5)
          for (const s of net.around(mid, L / 2 + 1)) {
            if (s.road === i || gone.has(s.road!) || !both(i, s.road!) || lives[s.road!].died < lives[i].died) continue
            const x = segCross(a, b, s.a, s.b)
            // 没有真的交叉时，别的路的端头落在这一段上也算路口
            let t = x ? x.t : -1
            if (!x)
              for (const q of [s.a, s.b]) {
                const o = segDist(q, a, b)
                if (o.d < 0.3) t = o.t
              }
            if (t < 0 || s0 + t * L >= at || s0 + t * L < ON) continue
            at = s0 + t * L
            cut = { k, p: lerpP(a, b, t) }
            hw = s.hw
            by = s.road!
          }
          s0 += L
        }
        if (moved.has(by)) {
          changed = true
          continue
        }
        const tail = at - hw
        if (cut && !firm && tail < r.width * STUB) {
          // 冒头、短线头：截到路口。整条都是线头的（路口就是另一头）去掉
          const rest = [cut.p, ...line.slice(cut.k + 1)]
          if (rest.length < 2 || polylineLength(rest) < 1) {
            gone.add(i)
            changed = true
            break
          }
          if (dist(rest[0], rest[1]) < 0.5 && rest.length > 2) rest.splice(1, 1)
          put(rest)
          continue
        }
        if (hit && hit.d - hit.s.hw < r.width / 2 + REACH) {
          // 差一点：接上去。离得很近就挪端点，不另添一小段折线
          const prev = line[1]
          const hook = (e[0] - prev[0]) * (hit.p[0] - e[0]) + (e[1] - prev[1]) * (hit.p[1] - e[1]) < -0.3 * dist(e, prev) * hit.d
          const from = hit.d < 3 || hook ? prev : e
          if ((dist(from, hit.p) > 1 || line.length > 2) && (hit.d <= hit.s.hw + r.width / 2 || clear(e, hit.p, lives[i].born)) && !presses(r, from, hit.p) && !(hook && line.length < 3)) {
            put(from === e ? [hit.p, ...line] : [hit.p, ...line.slice(1)])
            continue
          }
        }
        // 尽端路：从端头往里走到头一处有房子的地方，或者头一个路口；出城的大路不剪
        state[slot] = -2
        if (firm || r.kind === 'highway') continue
        let k = 0
        let q = e
        let back = 0
        let s0 = 0
        const joined = (p: P) => !!nearestOf(p, i, 1.5, true)
        for (; k + 1 < line.length && !(served(q, r.width / 2, lives[i]) || (back > 0 && joined(q))); ) {
          const L = dist(line[k], line[k + 1])
          back += 2
          while (k + 1 < line.length && back > s0 + dist(line[k], line[k + 1])) s0 += dist(line[k], line[++k])
          if (k + 1 < line.length) q = lerpP(line[k], line[k + 1], (back - s0) / (dist(line[k], line[k + 1]) || L))
        }
        if (back < SPARE) continue
        if (k + 1 >= line.length || total - back < r.width * STUB) {
          // 一路都没有人家：另一头也悬空，或者只剩一小截
          gone.add(i)
          changed = true
          break
        }
        put([q, ...line.slice(k + 1)])
        state[slot] = -1
      }
    }
    if (!changed) break
    touched = moved
    if (gone.size > dead) for (const g of gone) touched.add(g)
  }

  // 孤零零的一片路：不通大路、城门、桥头，也不出画，两旁又几乎没有人家
  const root = roads.map((_, i) => i)
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])))
  const net = new SegGrid()
  roads.forEach((r, i) => !gone.has(i) && net.add(r.line, r.width / 2, i))
  for (const s of net.segs)
    for (const o of net.around(lerpP(s.a, s.b, 0.5), dist(s.a, s.b) / 2 + 1)) {
      if (find(o.road!) === find(s.road!)) continue
      if (segCross(s.a, s.b, o.a, o.b) || segDist(s.a, o.a, o.b).d < 1 || segDist(s.b, o.a, o.b).d < 1) root[find(o.road!)] = find(s.road!)
    }
  const linked = new Set<number>()
  roads.forEach((r, i) => {
    if (!gone.has(i) && (r.kind === 'highway' || kept(r.line[0]) || kept(r.line[r.line.length - 1]))) linked.add(find(i))
  })
  const lone = new Map<number, { n: number; used: number; w: number; bb: [number, number, number, number] }>()
  roads.forEach((r, i) => {
    if (gone.has(i) || linked.has(find(i))) return
    const c = lone.get(find(i)) ?? { n: 0, used: 0, w: 0, bb: [Infinity, Infinity, -Infinity, -Infinity] }
    c.w = Math.max(c.w, r.width)
    for (const q of resample(r.line, 6)) {
      c.n++
      if (served(q, r.width / 2, lives[i])) c.used++
      c.bb = [Math.min(c.bb[0], q[0]), Math.min(c.bb[1], q[1]), Math.max(c.bb[2], q[0]), Math.max(c.bb[3], q[1])]
    }
    lone.set(find(i), c)
  })
  roads.forEach((_, i) => {
    const c = gone.has(i) ? undefined : lone.get(find(i))
    // 两旁没什么人家的，和从头到尾不到几个路宽的（旁边有房子也看不出是条路）
    if (c && (c.used < c.n * 0.25 || dmath.hypot(c.bb[2] - c.bb[0], c.bb[3] - c.bb[1]) < c.w * LONE)) gone.add(i)
  })
  if (!gone.size) return
  const out = new Set([...gone].map((i) => roads[i]))
  ctx.out.roads = ctx.out.roads.filter((r) => !out.has(r))
  h.past = h.past.filter((x) => !out.has(x.item as Road))
}

/** 去掉折线里原路折返的尖刺（转角超过约 150°） */
function unfold(line: P[]): P[] {
  const out: P[] = []
  for (const q of line) {
    while (out.length > 1) {
      const a = out[out.length - 2]
      const b = out[out.length - 1]
      const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], q[0] - b[0], q[1] - b[1]]
      if (ux * vx + uy * vy > -0.86 * dmath.hypot(ux, uy) * dmath.hypot(vx, vy)) break
      out.pop()
    }
    if (!out.length || dist(out[out.length - 1], q) > 0.05) out.push(q)
  }
  return out.length > 1 && out.length < line.length ? out : line
}

/** 去掉重合的段落，返回还在的路（拆成几截的换成新的几条） */
function dropLaps(ctx: Ctx, all: Road[], lifeOf: (x: object) => Life, presses: (r: Road, a: P, b: P) => boolean): Road[] {
  const h = ctx.history
  const RANK: Partial<Record<Road['kind'], number>> = { highway: 0, main: 0, street: 1, lane: 2 }
  const order = all.map((_, i) => i).sort((a, b) => RANK[all[a].kind]! - RANK[all[b].kind]! || all[b].width - all[a].width || a - b)
  const net = new SegGrid()
  const swap = new Map<Road, Road[]>()
  for (const i of order) {
    const r = all[i]
    const l = lifeOf(r)
    const hw = r.width / 2
    const pts = resample(r.line, 2)
    const n = pts.length
    // 和别的（一直都在的）路路面相叠或相贴、方向又大体一致。周围的线段一次取几个点的
    let segs: Seg[] = []
    const on = pts.map((q, k) => {
      if (k % 8 === 0) segs = net.around(pts[Math.min(n - 1, k + 4)], hw + 20).filter((s) => { const o = lifeOf(all[s.road!]); return o.born <= l.born && o.died >= l.died })
      if (!segs.length) return null
      const a = pts[Math.max(0, k - 1)]
      const b = pts[Math.min(n - 1, k + 1)]
      const L = dist(a, b) || 1
      for (const s of segs) {
        const { d, t } = segDist(q, s.a, s.b)
        if (d >= hw + s.hw + 0.5) continue
        const M = dist(s.a, s.b) || 1
        if (Math.abs((b[0] - a[0]) * (s.b[0] - s.a[0]) + (b[1] - a[1]) * (s.b[1] - s.a[1])) > 0.94 * L * M) return lerpP(s.a, s.b, t)
      }
      return null
    })
    const parts: P[][] = []
    let cur: P[] = []
    let hit = false
    for (let k = 0; k < n; ) {
      if (!on[k]) {
        cur.push(pts[k++])
        continue
      }
      let e = k
      while (e < n && on[e]) e++
      if ((e - 1 - k) * 2 < LAP) for (; k < e; k++) cur.push(pts[k])
      else {
        hit = true
        // 断开处退两步再接过去：斜着并进来，不拐直角
        const free = (a: P | undefined, b: P) => !!a && !presses(r, a, b)
        if (cur.length > 4 && free(cur[cur.length - 3], on[k]!)) cur.length -= 2
        if (cur.length) parts.push(free(cur[cur.length - 1], on[k]!) ? [...cur, on[k]!] : cur)
        const from = on[e - 1]!
        k = e + 6 < n && !on[e + 1] && !on[e + 2] && free(pts[e + 2], from) ? e + 2 : e
        cur = e < n && free(pts[k], from) ? [from] : []
      }
    }
    if (!hit) {
      net.add(r.line, hw, i)
      continue
    }
    if (cur.length > 1) parts.push(cur)
    const next = parts.filter((q) => polylineLength(q) > 3).map((line, k) => ({ ...r, line, name: k ? undefined : r.name }))
    for (const x of next) {
      if (h.life.has(r)) h.life.set(x, { ...l })
      net.add(x.line, hw, i)
    }
    swap.set(r, next)
  }
  if (!swap.size) return all
  ctx.out.roads = ctx.out.roads.flatMap((r) => swap.get(r) ?? [r])
  h.past = h.past.flatMap((x) => swap.get(x.item as Road)?.map((item) => ({ key: x.key, item })) ?? [x])
  return all.flatMap((r) => swap.get(r) ?? [r])
}

// —————————————————————— 路口的圆角 ——————————————————————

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
  const out: RoadCorner[] = []
  for (const J of nodes) {
    // 从路口伸出去的各条路臂
    const best = new Map<number, { d: number; s: Seg; p: P }>()
    for (const s of net.around(J, 1.5)) {
      const { d, t } = segDist(J, s.a, s.b)
      if (d < 1.5 && d < (best.get(s.road!)?.d ?? Infinity)) best.set(s.road!, { d, s, p: lerpP(s.a, s.b, t) })
    }
    const arms: Arm[] = []
    for (const [id, b] of best) {
      const { line, width, kind } = roads[id]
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
    if (arms.length < 3) continue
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
  }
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
