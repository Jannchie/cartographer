/**
 * 贴邻的收束：出檐、山面出挑、篷布、挑窗伸进隔壁的房子时，收回到隔壁的墙外。
 * 平面互不重叠（占地登记保证），穿插只来自伸出平面的构件；在写顶点处统一处理，各文明的屋顶与附件不必逐个避让。
 * 整面墙外有房子的，这面墙上的出檐一起收到两家之间的中线（檐口仍是直的，两家的檐也不互相扎）；只碰到一角的逐点收。
 * 顶点的去处只由它的位置决定：相邻三角形共用的点挪到同一处，不裂缝。纯函数，在 Worker 中运行
 */
import { BoxGrid, bboxOf, clipHalf, pointInPoly, signedArea, type BBox, type P } from '../../settlement/geom'
import type { Life } from '../../settlement/history'
import type { Building, Settlement } from '../../settlement/types'
import type { Fit, V3 } from './detail'
import type { Rise } from './buildings'

/** 构件伸出平面的上限（米）：再远的房子不必查 */
const REACH = 1.6
/** 收回到墙外这么远（米）：不与隔壁的墙共面 */
const CLEAR = 0.03
const CELL = 24

interface Near {
  poly: Building['poly']
  box: BBox
  /** 把两家隔开的那面墙（自己整个在它外侧）：起点与外法线。只往这一侧收，不会从隔壁的正面或另一头穿出去 */
  walls: [number, number, number, number][]
  /** 隔壁屋面的大致高度：比它高的出檐盖在隔壁屋顶上面，不动 */
  top: number
}

/** 自家一面墙外能伸多远：起点、外法线、上限（米）与管到的高度 */
type Limit = [number, number, number, number, number, number]
/** 沿墙挨着这么长（米）才按整面墙收；只碰到一角的逐点收 */
const ALONG = 0.4

/** 一面墙：两端、长度、单位走向与外法线 */
interface Side {
  p: P
  q: P
  L: number
  u: P
  n: P
}
function sidesOf(poly: P[]): Side[] {
  const mine = signedArea(poly) > 0 ? 1 : -1
  return poly.map((p, k) => {
    const r = poly[(k + 1) % poly.length]
    const L = Math.hypot(r[0] - p[0], r[1] - p[1])
    const u: P = [(r[0] - p[0]) / (L || 1), (r[1] - p[1]) / (L || 1)]
    return { p, q: r, L, u, n: [u[1] * mine, -u[0] * mine] }
  })
}

/** 整城的邻屋查询：rises 为各栋檐口与屋面的高度；返回第 i 栋的收束函数 */
export function neighbours(st: Settlement, life: Map<object, Life>, rises: readonly Rise[]): (i: number) => Fit | null {
  const B = st.buildings
  const boxes = B.map((b) => bboxOf(b.poly))
  const lives = B.map((b) => life.get(b))
  const grid = new BoxGrid<number>(CELL)
  B.forEach((b, i) => {
    if (b.kind !== 'torii') grid.add(boxes[i], i)
  })
  const alive = (i: number, j: number) => {
    const a = lives[i]
    const b = lives[j]
    return !a || !b || (a.born < b.died && b.born < a.died)
  }
  // 各栋的墙：一栋要被它的每家邻屋用到，只算一次
  const cache: (Side[] | undefined)[] = []
  const sides = (j: number) => (cache[j] ??= sidesOf(B[j].poly))
  return (i) => {
    const b = B[i]
    // 组合地标的部件之间是有意叠放的
    if (b.part) return null
    const q = boxes[i]
    const mine = sides(i)
    // 自家檐口的高度：隔壁屋面比它高的，不论高低一律收（山面两头收得一样，博风不歪）
    const eave = rises[i].eave - 0.6
    const limits: Limit[] = []
    const near: Near[] = []
    for (const j of grid.near([q[0] - REACH, q[1] - REACH, q[2] + REACH, q[3] + REACH])) {
      const o = boxes[j]
      if (j === i || o[0] > q[2] + REACH || o[2] < q[0] - REACH || o[1] > q[3] + REACH || o[3] < q[1] - REACH) continue
      const n = B[j]
      if ((b.group !== undefined && b.group === n.group) || !alive(i, j)) continue
      let walls: Near['walls'] = []
      let far = -Infinity
      for (const { p, L, n: m } of sides(j)) {
        if (L < 0.05) continue
        // 自己离这面墙最近的一角在墙外多远：最大的就是隔开两家的墙
        let gap = Infinity
        for (const v of b.poly) gap = Math.min(gap, (v[0] - p[0]) * m[0] + (v[1] - p[1]) * m[1])
        if (gap > far + 0.02) {
          far = gap
          walls = [[p[0], p[1], m[0], m[1]]]
        } else if (gap > far - 0.02) walls.push([p[0], p[1], m[0], m[1]])
      }
      if (far < -REACH) continue
      const top = rises[j].top > eave ? Infinity : rises[j].top
      near.push({ poly: n.poly, box: o, walls, top })
      // 边数多的是圆塔一类：没有整面的墙可收
      if (mine.length > 6) continue
      for (const s of mine) {
        const d = facingGap(n.poly, s)
        if (d !== null) limits.push([s.p[0], s.p[1], s.n[0], s.n[1], Math.max(0, d / 2 - 0.01), top])
      }
    }
    if (!near.length) return null
    // 自家各面墙的外法线：没伸出平面的顶点（占绝大多数）不必往下查
    const own = new Float64Array(mine.flatMap(({ p, n }) => [n[0], n[1], n[0] * p[0] + n[1] * p[1]]))
    const inside = (x: number, z: number) => {
      for (let k = 0; k < own.length; k += 3) if (own[k] * x + own[k + 1] * z - own[k + 2] > 1e-4) return false
      return true
    }
    const pull = (p: V3): V3 => {
      let q = p
      for (const l of limits) {
        const over = (q[0] - l[0]) * l[2] + (q[2] - l[1]) * l[3] - l[4]
        if (over > 1e-4 && over < REACH && p[1] < l[5]) q = [q[0] - l[2] * over, q[1], q[2] - l[3] * over]
      }
      return q
    }
    const push = (p: V3): V3 => {
      for (const n of near) {
        const o = n.box
        if (p[0] <= o[0] || p[0] >= o[2] || p[2] <= o[1] || p[2] >= o[3] || p[1] > n.top) continue
        if (!pointInPoly([p[0], p[2]], n.poly)) continue
        let best = Infinity
        let x = p[0]
        let z = p[2]
        for (const [ax, az, nx, nz] of n.walls) {
          const d = -((p[0] - ax) * nx + (p[2] - az) * nz)
          if (d < 0 || d >= best) continue
          best = d
          x = p[0] + nx * (d + CLEAR)
          z = p[2] + nz * (d + CLEAR)
        }
        // 伸得比构件的上限还深：是本来就叠在一起的房子，不动
        if (best <= REACH) return [x, p[1], z]
      }
      return p
    }
    return (p) => (inside(p[0], p[2]) ? p : push(pull(p)))
  }
}

/** 墙 s 正对着的一条里，隔壁离墙最近多少米；没有挨着、挨得不够长或太远时为 null */
function facingGap(poly: P[], s: Side): number | null {
  const { p, L, u, n } = s
  if (L < 0.5) return null
  const span = (q: P[]) => {
    const r = [Infinity, -Infinity, Infinity, -Infinity]
    for (const v of q) {
      const x = (v[0] - p[0]) * u[0] + (v[1] - p[1]) * u[1]
      const d = (v[0] - p[0]) * n[0] + (v[1] - p[1]) * n[1]
      if (x < r[0]) r[0] = x
      if (x > r[1]) r[1] = x
      if (d < r[2]) r[2] = d
      if (d > r[3]) r[3] = d
    }
    return r
  }
  // 大多数不在这面墙的对面：先按投影排除，剩下的才裁
  const [x0, x1, d0, d1] = span(poly)
  if (d0 > REACH * 1.2 || d1 < -0.3 || x1 < ALONG || x0 > L - ALONG) return null
  const strip = clipHalf(clipHalf(poly, p, [-u[0], -u[1]]), s.q, u)
  if (strip.length < 3) return null
  const [s0, s1, d] = span(strip)
  return d < -0.3 || d > REACH * 1.2 || s1 - s0 < ALONG ? null : d
}
