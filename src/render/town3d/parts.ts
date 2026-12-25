/**
 * 建筑的附加构件：挑窗、挑廊、篷布、招牌与幌子、吊货梁、角楼、分体，以及高出屋面的山墙的几种剖面。
 * 都贴着一面墙（Frame：c 为墙的中点，u 沿墙，v 朝外，a 为半长）或一个屋顶框来摆，不含任何文明的做法。
 * 构件伸出平面之外不超过一米：邻屋的墙至少隔一米才算露天（见 facade.ts）。纯函数，在 Worker 中运行
 */
import { lerpP, type P } from '../../settlement/geom'
import { edgeFacing, mid } from './groups'
import { DOWN, MAT, STYLE, UP, WIN, at, block, cap, cone, frameOf, gable, lathe, leanTo, prism, rectOf, shade, sub, taper, tube, turned, v3, wall1, walls, type Frame, type RGB, type Writer } from './mesh'
import type { Facade } from './facade'
import { hashOf, type Site } from './kit'
import { STONE, TIMBER_DARK } from './shared'

/** 多边形第 k 面墙的框：v 为外法线，b 为 0 */
export function edgeFrame(poly: P[], k: number): Frame {
  const p = poly[k]
  const q = poly[(k + 1) % poly.length]
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
  let u: P = [(q[0] - p[0]) / L, (q[1] - p[1]) / L]
  const c: P = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  const m = mid(poly)
  // v = (−u.y, u.x) 要朝外：否则 u 反向
  if (-(c[0] - m[0]) * u[1] + (c[1] - m[1]) * u[0] < 0) u = [-u[0], -u[1]]
  return { c, u, v: [-u[1], u[0]], a: L / 2, b: 0 }
}

/** 一块平面连同它各面墙的开窗开门 */
export interface Part {
  poly: P[]
  fac: Facade
}

/** 四边形沿长边在 t（0 ~ 1，自框的 −u 端量起）处切成两块；fac 随之分开，切口的墙不开窗。不是四边形时返回 null */
export function split(poly: P[], fac: Facade, u: P, t: number): Part[] | null {
  if (poly.length !== 4) return null
  // 找与 u 最平行的一对边：k 与 k + 2
  const par = (k: number) => {
    const a = poly[k]
    const b = poly[(k + 1) % 4]
    return Math.abs((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1])
  }
  const k = par(0) + par(2) >= par(1) + par(3) ? 0 : 1
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => poly[(k + i) % 4])
  const fwd = (b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1] > 0
  const x = fwd ? t : 1 - t
  const e = lerpP(a, b, x)
  const g = lerpP(d, c, x)
  const W = [0, 1, 2, 3].map((i) => fac.win[(k + i) % 4])
  const door = fac.door < 0 ? -1 : (fac.door - k + 4) % 4
  const one = { poly: [a, e, g, d], fac: { win: [W[0], false, W[2], W[3]], door } }
  const two = { poly: [e, b, c, g], fac: { win: [W[0], W[1], W[2], false], door } }
  // 门：沿街的长边切开后留在靠前的一块上，短边的门跟着那一块
  if (door === 1) one.fac.door = -1
  else if (door === 3) two.fac.door = -1
  return fwd ? [one, two] : [two, one]
}

/** 朝着 d 的那面墙开窗；door 为真时门也改开在这里（切掉前面一截之后，露出来的墙） */
export function opened(p: Part, d: P, door = false): Part {
  const k = edgeFacing(p.poly, d)
  return { poly: p.poly, fac: { win: p.fac.win.map((x, i) => x || i === k), door: door ? k : p.fac.door } }
}

/** 把建筑换成它的一块：框、墙随之改变，其余（色调、行当）不变 */
export const partOf = (s: Site, p: Part, floors = s.floors): Site => ({ ...s, b: { ...s.b, poly: p.poly }, f: frameOf(p.poly, s.b.ridge), fac: p.fac, floors })

/** 墙高在整层之外多出来的一截（米）：有的人家檐口压着窗楣，有的带半层的阁楼，一排房子的檐口才不在一条线上 */
export function knee(tone: number): number {
  const t = hashOf(tone, 70)
  return t < 0.3 ? 0 : t < 0.72 ? (t - 0.3) * 1.1 : 0.55 + (t - 0.72) * 1.9
}

/**
 * 曲尺形平面：沿 d 的方向（朝主屋以外）在 t 处切开，靠里的一条是主屋，外侧只留一头的翼（占横向的 w），其余空出作院。
 * side 为翼在哪一头（框的 ∓u）。不是四边形时返回 null
 */
export function ell(p: Part, d: P, t: number, w: number, side: number): { main: Part; wing: Part } | null {
  const a = split(p.poly, p.fac, d, t)
  const u: P = [d[1], -d[0]]
  const b = a && split(a[1].poly, a[1].fac, u, side < 0 ? w : 1 - w)
  if (!b) return null
  const wing = side < 0 ? b[0] : b[1]
  return { main: opened(a[0], d), wing: opened(wing, [-u[0] * side, -u[1] * side]) }
}

/** 墙 e 是不是在框 f 的檐面（长边）一侧；否则是山面 */
export const onEaves = (e: Frame, f: Frame) => Math.abs(e.v[0] * f.v[0] + e.v[1] * f.v[1]) > 0.7

/** 翼的屋顶框：屋脊沿 d（主屋朝外的方向），里头一端再伸进主屋的屋面（自己半宽的 k 倍，不超过 max 米），两顶相交成天沟 */
export function wingRoof(f: Frame, d: P, k: number, max = Infinity): Frame {
  const r = Math.abs(f.u[0] * d[0] + f.u[1] * d[1]) > 0.7 ? f : turned(f)
  const n = Math.min(max, r.b * k)
  return sub(r, ((r.u[0] * d[0] + r.u[1] * d[1] > 0 ? -1 : 1) * n) / 2, 0, r.a + n / 2, r.b)
}

/** 正面凹进 d 米做成前廊：返回后退的主体（门开在凹进的墙上）与廊的框（v 朝外） */
export function recess(p: Part, d: number): { main: Part; f: Frame } | null {
  if (p.fac.door < 0) return null
  const e = edgeFrame(p.poly, p.fac.door)
  const k = p.fac.door
  const q = edgeFrame(p.poly, (k + 1) % p.poly.length)
  const a = split(p.poly, p.fac, e.v, 1 - d / (2 * q.a))
  return a && { main: opened(a[0], e.v, true), f: sub(e, 0, -d / 2, e.a, d / 2) }
}

/** 前廊：木地板、一排廊柱、柱头的横枋与单坡的廊顶；y0 为埋脚的高度，g 为廊下的楼面，hi、lo 为廊顶靠墙与檐口处的高度 */
export function porch(w: Writer, f: Frame, y0: number, g: number, hi: number, lo: number, roof: RGB, wood: RGB, deck: RGB, deckFace: number) {
  w.c = deck
  w.face = deckFace
  block(w, rectOf(f), y0, g)
  w.c = wood
  w.face = MAT.plain
  const n = Math.max(2, Math.round((f.a * 2) / 2.5))
  for (let i = 0; i <= n; i++) walls(w, rectOf(sub(f, -f.a + 0.12 + ((f.a * 2 - 0.24) * i) / n, f.b - 0.12, 0.08, 0.08)), g, lo)
  block(w, rectOf(sub(f, 0, f.b - 0.12, f.a, 0.06)), lo - 0.24, lo - 0.02)
  const th = w.roofTh
  w.roofTh = Math.min(th, 0.16)
  leanTo(w, f, hi, lo, 0.35, roof, 0.12)
  w.roofTh = th
}

// —————————————————————— 山墙的剖面（gableWall 的 pts） ——————————————————————

/** 坡屋面在横向 t 处的高度 */
const roofAt = (f: Frame, y: number, k: number, t: number) => y + (f.b - t) * k

/** 阶梯山墙：每边 n 级 */
export function stepped(f: Frame, y: number, k: number, n: number, up = 0.45): [number, number][] {
  const B = f.b + 0.05
  const pts: [number, number][] = [[B, y - 0.6]]
  for (let i = 0; i < n; i++) {
    const h = roofAt(f, y, k, (B * (n - i - 0.6)) / n) + up
    pts.push([(B * (n - i)) / n, h], [(B * (n - i - 0.62)) / n, h])
  }
  pts[pts.length - 1][0] = (B * 0.38) / n
  return pts
}

/** 涡卷山墙：两重鼓出的弧肩，顶上一段短的平头 */
export function scrolled(f: Frame, y: number, k: number): [number, number][] {
  const B = f.b + 0.05
  const H = f.b * k
  const pts: [number, number][] = [[B, y - 0.6], [B, y + 0.35]]
  const lobe = (t0: number, t1: number, h0: number, h1: number) => {
    for (let i = 1; i <= 4; i++) {
      const a = (i / 4) * Math.PI * 0.5
      pts.push([t0 + (t1 - t0) * (1 - Math.cos(a)), h0 + (h1 - h0) * Math.sin(a)])
    }
  }
  lobe(B, B * 0.56, y + 0.35, y + H * 0.52)
  pts.push([B * 0.56, y + H * 0.64])
  lobe(B * 0.5, B * 0.2, y + H * 0.64, y + H + 0.3)
  pts.push([B * 0.2, y + H + 0.75])
  return pts
}

/** 直边的封火山墙：沿屋面高出 up */
export const coped = (f: Frame, y: number, k: number, up = 0.35): [number, number][] => [
  [f.b + 0.05, y - 0.6],
  [f.b + 0.05, y + up],
  [0.35, y + f.b * k + up],
]

// —————————————————————— 墙上的构件 ——————————————————————

export interface OrielLook {
  wall: RGB
  face: number
  style?: number
  roof: RGB
  /** 顶：披檐、两坡小山花、平顶 */
  top: 'pent' | 'gable' | 'flat'
  /** 上半截是一整面窗格（窗下墙高 0.8 米）：窗格的木色 */
  pane?: RGB
  /** 底下的托：斜收的托座或两根牛腿 */
  corbel?: boolean
}

/** 挑窗：贴着墙 e、中心在 s 处，半宽 hw、挑出 d，自 y0 到 y1 */
export function oriel(w: Writer, e: Frame, s: number, hw: number, d: number, y0: number, y1: number, o: OrielLook) {
  const f = sub(e, s, d / 2 - 0.05, hw, d / 2 + 0.05)
  const r = rectOf(f)
  const style = w.style
  w.c = o.wall
  w.face = o.face
  w.style = o.style ?? 0
  walls(w, r, y0, o.pane ? y0 + 0.8 : y1)
  if (o.pane) {
    w.c = o.pane
    w.face = MAT.lattice
    w.style = 0
    walls(w, r, y0 + 0.8, y1)
  }
  w.style = style
  w.c = shade(o.wall, 0.6)
  w.face = MAT.plain
  if (o.corbel) {
    const lo = rectOf(sub(e, s, 0.06, hw * 0.55, 0.06))
    taper(w, lo, r, y0 - Math.min(0.9, d), y0)
  } else {
    block(w, r, y0 - 0.1, y0)
    for (const x of [-hw * 0.7, hw * 0.7]) block(w, rectOf(sub(e, s + x, d * 0.35, 0.06, d * 0.35)), y0 - 0.28, y0 - 0.1)
  }
  const th = w.roofTh
  w.roofTh = Math.min(th, 0.1)
  if (o.top === 'pent') leanTo(w, f, y1 + d * 0.6, y1, 0.12, o.roof, 0.12)
  else if (o.top === 'gable') gable(w, turned({ ...f, a: hw }), y1, 1, 0.14, o.roof, o.wall)
  else {
    w.c = shade(o.wall, 0.8)
    block(w, rectOf(f, 0.08), y1, y1 + 0.12)
  }
  w.roofTh = th
}

/**
 * 挑廊 / 外廊：贴着墙 e，从 s0 到 s1，楼面高 y、挑出 d；柱自 g（给出时落地，否则只从楼面起）到檐下 y1，栏杆为木格或直棂
 */
export function gallery(w: Writer, e: Frame, s0: number, s1: number, d: number, y: number, y1: number, g: number | null, col: RGB, roof: RGB | null) {
  const L = s1 - s0
  if (L < 1.6) return
  const f = sub(e, (s0 + s1) / 2, d / 2, L / 2, d / 2)
  w.c = shade(col, 0.95)
  w.face = MAT.plain
  block(w, rectOf(f), y - 0.16, y)
  const n = Math.max(1, Math.round(L / 2.6))
  w.c = col
  for (let i = 0; i <= n; i++) {
    const q = sub(e, s0 + 0.08 + ((L - 0.16) * i) / n, d - 0.08, 0.075, 0.075)
    walls(w, rectOf(q), g ?? y, y1)
  }
  // 栏杆：正面与两端
  w.face = MAT.lattice
  block(w, rectOf(sub(f, 0, d / 2 - 0.05, L / 2, 0.04)), y + 0.12, y + 0.95)
  for (const s of [-1, 1]) block(w, rectOf(sub(f, s * (L / 2 - 0.04), 0, 0.04, d / 2)), y + 0.12, y + 0.95)
  w.face = MAT.plain
  block(w, rectOf(sub(f, 0, d / 2 - 0.05, L / 2 + 0.05, 0.07)), y + 0.95, y + 1.03)
  if (!roof) return
  const th = w.roofTh
  w.roofTh = Math.min(th, 0.12)
  leanTo(w, f, y1 + 0.35, y1, 0.15, roof, 0.15)
  w.roofTh = th
}

/** 铺面的篷布：自墙上 y 处斜挑出 d，条纹宽 stripe（0 为素色），两根撑杆 */
export function awning(w: Writer, e: Frame, s0: number, s1: number, d: number, y: number, col: RGB, stripe = 0.32) {
  const drop = d * 0.42
  const P = (s: number, t: number, h: number) => v3(at(e, s, t), h)
  const uv: [number, number, number] = [0, stripe, 0]
  const o = at(e, s0, 0)
  w.c = col
  w.face = MAT.cloth
  w.uvOf = (p) => ((uv[0] = (p[0] - o[0]) * e.u[0] + (p[2] - o[1]) * e.u[1]), uv)
  w.quadOut(P(s0, 0, y), P(s1, 0, y), P(s1, d, y - drop), P(s0, d, y - drop), [e.v[0], 2, e.v[1]])
  w.quadOut(P(s0, 0, y - 0.03), P(s1, 0, y - 0.03), P(s1, d, y - drop - 0.03), P(s0, d, y - drop - 0.03), [-e.v[0], -2, -e.v[1]])
  w.quadOut(P(s0, d, y - drop), P(s1, d, y - drop), P(s1, d, y - drop - 0.26), P(s0, d, y - drop - 0.26), [e.v[0], 0, e.v[1]])
  w.uvOf = null
  w.c = TIMBER_DARK
  w.face = MAT.plain
  for (const s of [s0 + 0.06, s1 - 0.06]) block(w, rectOf(sub(e, s, d / 2, 0.03, d / 2)), y - drop - 0.08, y - drop - 0.03)
}

/** 挂在横杆上的招牌（垂直于墙）：杆自 y 处挑出 */
export function sign(w: Writer, e: Frame, s: number, y: number, col: RGB) {
  w.c = [38, 36, 35]
  w.face = MAT.plain
  block(w, rectOf(sub(e, s, 0.45, 0.025, 0.45)), y, y + 0.05)
  w.c = col
  block(w, rectOf(sub(e, s, 0.55, 0.035, 0.3)), y - 0.62, y - 0.06)
}

/** 竖挂的布幌子（东亚铺面）：一条窄长的布，垂直于墙 */
export function banner(w: Writer, e: Frame, s: number, y: number, h: number, col: RGB) {
  w.c = TIMBER_DARK
  w.face = MAT.plain
  block(w, rectOf(sub(e, s, 0.4, 0.03, 0.4)), y, y + 0.06)
  w.c = col
  w.face = MAT.cloth
  block(w, rectOf(sub(e, s, 0.48, 0.015, 0.27)), y - h, y)
}

/** 门口垂的短布帘（和式的暖帘） */
export function curtain(w: Writer, e: Frame, s: number, hw: number, y: number, h: number, col: RGB) {
  const n = Math.max(2, Math.round((hw * 2) / 0.55))
  const q = (hw * 2) / n
  for (let i = 0; i < n; i++) {
    w.c = col
    w.face = MAT.cloth
    block(w, rectOf(sub(e, s - hw + q * (i + 0.5), 0.16, q * 0.46, 0.012)), y - h, y)
  }
}

/** 山墙尖上的吊货梁：带小披顶的挑梁，下面垂着绳与一只货包；end 为 ±1（框的哪一端） */
export function hoist(w: Writer, f: Frame, end: number, y: number, roof: RGB) {
  const X = f.a * end
  const g = sub(f, X + 0.45 * end, 0, 0.55, 0.09)
  w.c = TIMBER_DARK
  w.face = MAT.plain
  block(w, rectOf(g), y, y + 0.18)
  const th = w.roofTh
  w.roofTh = 0.05
  const gw = w.gableWin
  w.gableWin = false
  gable(w, sub(f, X + 0.5 * end, 0, 0.5, 0.42), y + 0.2, 0.8, 0.08, roof, TIMBER_DARK)
  w.gableWin = gw
  w.roofTh = th
  // 吊货口的门板
  w.c = shade(TIMBER_DARK, 1.35)
  w.face = MAT.board
  block(w, rectOf(sub(f, X + 0.03 * end, 0, 0.05, 0.6)), y - 1.95, y - 0.12)
  w.c = [120, 104, 78]
  w.face = MAT.plain
  block(w, rectOf(sub(f, X + 0.82 * end, 0, 0.015, 0.015)), y - 1.7, y)
  prism(w, rectOf(sub(f, X + 0.82 * end, 0, 0.24, 0.24)), y - 2.2, y - 1.7)
}

/** 角楼：自 y0 起挑出墙角的圆筒（下面收成托座），圆锥顶 */
export function turret(w: Writer, p: P, r: number, y0: number, y1: number, h: number, wall: RGB, face: number, roof: RGB) {
  w.c = wall
  w.face = face & 63
  lathe(w, p, y0 - r * 1.3, [[r * 0.18, 0], [r * 0.7, r * 0.7], [r, r * 1.3], [r, r * 1.3 + (y1 - y0)]], 12)
  w.c = shade(wall, 0.85)
  w.face = MAT.plain
  lathe(w, p, y0 - 0.1, [[r, 0], [r + 0.1, 0.03], [r + 0.1, 0.2], [r, 0.24]], 12)
  cone(w, p, r * 1.18, y1, h, roof, 12)
}

/** 屋顶上的小方亭（采光亭、钟亭）：四面百叶，攒尖或小两坡 */
export function cupola(w: Writer, f: Frame, y: number, r: number, h: number, wall: RGB, roof: RGB) {
  const q: Frame = { ...f, a: r, b: r }
  w.c = wall
  w.face = MAT.board | WIN
  w.style = STYLE.vents
  walls(w, rectOf(q), y, y + h)
  w.style = 0
  w.c = roof
  const top = rectOf(q, 0.22)
  const a = v3(q.c, y + h + r * 1.7)
  for (let i = 0; i < 4; i++) {
    const p0 = top[i]
    const p1 = top[(i + 1) % 4]
    w.face = w.roofFace
    w.c = roof
    w.triOut(v3(p0, y + h), v3(p1, y + h), a, [(p0[0] + p1[0]) / 2 - q.c[0], 0.6, (p0[1] + p1[1]) / 2 - q.c[1]])
  }
}

/** 贴墙的室外楼梯：自 s0 处的地面 g 沿墙升到 s1 处的楼面 y，宽 d */
export function outerStair(w: Writer, e: Frame, s0: number, s1: number, d: number, g: number, y: number, col: RGB = STONE, face: number = MAT.stone) {
  const n = Math.max(2, Math.min(12, Math.round((y - g) / 0.32)))
  for (let i = 0; i < n; i++) {
    const a = s0 + ((s1 - s0) * i) / n
    const b = s0 + ((s1 - s0) * (i + 1)) / n
    const r = rectOf(sub(e, (a + b) / 2, d / 2, Math.abs(b - a) / 2, d / 2))
    const h = g + ((y - g) * (i + 1)) / n
    w.c = col
    w.face = face
    const k = edgeFacing(r, e.v)
    wall1(w, r[k], r[(k + 1) % 4], g - 0.6, h, e.v)
    walls(w, r, h - (y - g) / n - 0.02, h)
    cap(w, r, h)
  }
}

/** 工坊的大烟囱：下大上小的方筒，顶上两道线脚 */
export function stack(w: Writer, p: P, f: Frame, r: number, y0: number, y1: number, col: RGB, face: number = MAT.brick) {
  const q = (k: number): P[] => rectOf({ c: p, u: f.u, v: f.v, a: r * k, b: r * k })
  w.c = col
  w.face = face
  taper(w, q(1.35), q(0.85), y0, y1)
  w.c = shade(col, 0.85)
  w.face = MAT.plain
  block(w, q(1.05), y1 - 0.12, y1 + 0.16)
  w.c = [30, 28, 27]
  cap(w, q(0.6), y1 + 0.17)
}

/** 晾着的布匹：两根杆子间一排长幅的布，长 L（沿 f.u），高 y */
export function drying(w: Writer, f: Frame, g: number, h: number, cols: readonly RGB[], seed: number) {
  w.c = TIMBER_DARK
  w.face = MAT.plain
  for (const s of [-f.a, f.a]) tube(w, at(f, s, 0), 0.06, 0.05, g - 0.3, g + h, 5)
  block(w, rectOf({ ...f, b: 0.04 }), g + h - 0.08, g + h)
  const n = Math.max(2, Math.floor((f.a * 2) / 0.8))
  for (let i = 0; i < n; i++) {
    w.c = cols[Math.floor((seed * 97 + i * 1.7) % cols.length)]
    w.face = MAT.cloth
    block(w, rectOf(sub(f, -f.a + ((i + 0.5) * f.a * 2) / n, 0, (f.a / n) * 0.84, 0.02)), g + h * (0.18 + 0.12 * ((i * 7) % 3)), g + h - 0.06)
  }
}

/** 折线屋面陡坡上的平顶窗屋：正面在横向 t 处，窗下自 y 起；进深 d 收进屋面 */
export function boxDormer(w: Writer, f: Frame, s: number, sgn: number, t: number, y: number, d: number, wall: RGB, face: number, roof: RGB, hw = 0.55, h = 1.45) {
  const P = (x: number, q: number, yy: number) => v3(at(f, s + x, q * sgn), yy)
  const out: [number, number, number] = [f.v[0] * sgn, 0, f.v[1] * sgn]
  const a = at(f, s - hw * sgn, t * sgn)
  const uv: [number, number, number] = [0, 2 * hw + 1024 * STYLE.attic, y - 0.3]
  w.c = wall
  w.face = (face & 63) | WIN
  w.uvOf = (p) => ((uv[0] = ((p[0] - a[0]) * f.u[0] + (p[2] - a[1]) * f.u[1]) * sgn), uv)
  w.quadOut(P(-hw, t, y - 0.3), P(hw, t, y - 0.3), P(hw, t, y + h), P(-hw, t, y + h), out)
  w.uvOf = null
  w.face = face & 63
  for (const e of [-1, 1]) w.quadOut(P(hw * e, t, y - 0.3), P(hw * e, t, y + h), P(hw * e, t - d, y + h), P(hw * e, t - d, y - 0.3), [f.u[0] * e, 0, f.u[1] * e])
  const o = 0.12
  w.c = roof
  w.face = MAT.metal
  w.quadOut(P(-hw - o, t + o, y + h), P(hw + o, t + o, y + h), P(hw + o, t - d, y + h + 0.25), P(-hw - o, t - d, y + h + 0.25), UP)
  w.c = shade(roof, 0.7)
  w.face = MAT.plain
  w.quadOut(P(-hw - o, t + o, y + h), P(hw + o, t + o, y + h), P(hw + o, t + o, y + h - 0.1), P(-hw - o, t + o, y + h - 0.1), out)
  w.quadOut(P(-hw - o, t + o, y + h - 0.1), P(hw + o, t + o, y + h - 0.1), P(hw + o, t, y + h - 0.1), P(-hw - o, t, y + h - 0.1), DOWN)
}
