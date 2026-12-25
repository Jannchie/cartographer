/**
 * 各文明通用的公共场所：竞技场与比武场的阶梯看台、擂台、宣讲台、露天的木戏台。
 * 看台面向场地的中心（Use.at）。套件给了自己的戏台（TownKit.stage）时用它的。纯函数，在 Worker 中运行
 */
import { centroid, type P } from '../../settlement/geom'
import { finial, stairs, type Site } from './kit'
import { edgeFrame } from './parts'
import { MAT, STYLE, WIN, annulus, at, block, cap, circle, gable, leanTo, prism, rectOf, shade, sub, tent, tube, v3, walls, type Frame, type RGB, type V3 } from './mesh'
import { STONE, TIMBER, TIMBER_DARK, hex, type Ctx } from './shared'

const CLOTH: RGB[] = ['#9c4034', '#44617f', '#b3903f', '#5c7650'].map(hex)

/** 属于这些场所的建筑在这里盖，返回 true */
export function venue(c: Ctx, s: Site): boolean {
  const { b, use, f } = s
  if (b.kind !== 'civic' || !use.at) return false
  switch (use.mark) {
    case 'amphitheater':
      if (b.poly.length !== 4) return false
      cavea(c, s)
      return true
    case 'arena':
      if (f.a < f.b * 1.6) ring(c, s)
      else stand(c, s)
      return true
    case 'pulpit':
      pulpit(c, s)
      return true
    case 'stage':
      if (c.kit.stage) c.kit.stage(c, s, facing(s))
      else stage(c, s, facing(s))
      return true
  }
  return false
}

/** 正面朝着场地中心的框：v 朝前（观众、场地），u 沿台口 */
function facing(s: Site): Frame {
  const { f, use } = s
  const d: P = [use.at![0] - f.c[0], use.at![1] - f.c[1]]
  const dv = d[0] * f.v[0] + d[1] * f.v[1]
  const du = d[0] * f.u[0] + d[1] * f.u[1]
  if (Math.abs(du) > Math.abs(dv)) {
    const k = du > 0 ? 1 : -1
    const v: P = [f.u[0] * k, f.u[1] * k]
    return { c: f.c, u: [v[1], -v[0]], v, a: f.b, b: f.a }
  }
  const k = dv > 0 ? 1 : -1
  return { ...f, u: [f.u[0] * k, f.u[1] * k], v: [f.v[0] * k, f.v[1] * k] }
}

/** 圆形竞技场的一段：外墙是叠层的拱廊，里面一级级降到场地 */
function cavea(c: Ctx, s: Site) {
  const { w } = c
  const { b, g1, base, use } = s
  // poly 为 [外 k, 外 k + 1, 内 k + 1, 内 k]（见 settlement/civic.ts）；按到场心的距离认内外
  const o = use.at!
  const far = [...b.poly].sort((p, q) => Math.hypot(q[0] - o[0], q[1] - o[1]) - Math.hypot(p[0] - o[0], p[1] - o[1]))
  const outer = b.poly.indexOf(far[0]) + b.poly.indexOf(far[1]) === 1 ? [0, 1, 2, 3] : [1, 0, 3, 2]
  const [A, B, C, D] = outer.map((i) => b.poly[i])
  const depth = Math.hypot((A[0] + B[0] - C[0] - D[0]) / 2, (A[1] + B[1] - C[1] - D[1]) / 2)
  const H = Math.min(18.4, 4.6 * Math.max(2, Math.round(depth / 5)))
  const stone = shade(hex('#c3b394'), 0.94 + (Math.floor(s.tone * 5) % 3) * 0.03)
  const n = Math.max(4, Math.min(9, Math.round(depth / 1.6)))
  const mixP = (p: P, q: P, t: number): P => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
  // 高度按全场统一：地面高低不平时各段墙顶仍大致齐平
  const top = g1 + H
  const lo = g1 + 1.8
  w.c = stone
  w.face = MAT.stone | WIN
  w.style = STYLE.tiers
  const mn: V3 = [A[0] + B[0] - C[0] - D[0], 0, A[1] + B[1] - C[1] - D[1]]
  const wallTo = (p: P, q: P, y0: number, y1: number, out: P) => {
    walls(w, [p, q, mixP(q, [q[0] - out[0], q[1] - out[1]], 0.35), mixP(p, [p[0] - out[0], p[1] - out[1]], 0.35)], y0, y1)
  }
  const ml = Math.hypot(mn[0], mn[2]) || 1
  const out: P = [mn[0] / ml, mn[2] / ml]
  // 外墙（连女儿墙）
  wallTo(A, B, base, top + 0.9, out)
  w.style = 0
  w.face = MAT.stone
  w.c = shade(stone, 1.05)
  cap(w, [A, B, mixP(B, C, 0.5 / depth), mixP(A, D, 0.5 / depth)], top + 0.9)
  // 台阶：踏面与踢面，两端的侧墙
  for (let i = 0; i < n; i++) {
    const t0 = i / n
    const t1 = (i + 1) / n
    const y = top - ((top - lo) * i) / (n - 1)
    const p0 = mixP(A, D, t0)
    const q0 = mixP(B, C, t0)
    const p1 = mixP(A, D, t1)
    const q1 = mixP(B, C, t1)
    w.c = shade(stone, i % 2 ? 1.02 : 0.94)
    w.face = MAT.paving
    cap(w, [p0, q0, q1, p1], y)
    w.face = MAT.stone
    const yn = i === n - 1 ? base : top - ((top - lo) * (i + 1)) / (n - 1)
    w.quadOut(v3(p1, yn), v3(q1, yn), v3(q1, y), v3(p1, y), [-mn[0], 0, -mn[2]])
    for (const [p, q, r] of [[p0, p1, q0], [q0, q1, p0]] as [P, P, P][]) w.quadOut(v3(p, base), v3(q, base), v3(q, y), v3(p, y), [p[0] - r[0], 0, p[1] - r[1]])
  }
}

/** 比武场的木看台：几级长凳，后半有条纹布的顶棚 */
function stand(c: Ctx, s: Site) {
  const { w } = c
  const { g1, base, tone } = s
  const f = facing(s)
  const n = Math.max(3, Math.round((f.b * 2) / 0.95))
  const step = (f.b * 2) / n
  for (let i = 0; i < n; i++) {
    const h = g1 + 0.5 + (n - 1 - i) * 0.55
    const q = sub(f, 0, -f.b + step * (i + 0.5), f.a, step / 2)
    w.c = shade(TIMBER, 0.95 + (i % 2) * 0.15)
    w.face = MAT.board
    walls(w, rectOf(q), i === 0 ? base : h - 0.9, h)
    w.face = MAT.plain
    cap(w, rectOf(q), h)
  }
  const roof = g1 + 0.5 + (n - 1) * 0.55 + 2.3
  const m = Math.max(3, Math.round(f.a / 1.9))
  w.c = TIMBER_DARK
  w.face = MAT.plain
  for (let i = 0; i <= m; i++)
    for (const [t, y] of [[-f.b + 0.1, roof + 0.5], [f.b * 0.35, roof]] as const) {
      const q = at(f, -f.a + 0.1 + ((f.a * 2 - 0.2) * i) / m, t)
      walls(w, rectOf({ c: q, u: f.u, v: f.v, a: 0.07, b: 0.07 }), g1, y)
    }
  // 顶棚分段换色
  const seg = Math.max(2, Math.round(f.a / 3))
  for (let i = 0; i < seg; i++) {
    const a0 = -f.a + (f.a * 2 * i) / seg
    const a1 = -f.a + (f.a * 2 * (i + 1)) / seg
    const P = (x: number, t: number, y: number) => v3(at(f, x, t), y)
    w.c = i % 2 ? hex('#cfc6ae') : CLOTH[Math.floor(tone * 4) % 4]
    w.face = MAT.cloth
    const e = f.b * 0.45
    w.quadOut(P(a0, -f.b - 0.1, roof + 0.55), P(a1, -f.b - 0.1, roof + 0.55), P(a1, e, roof - 0.02), P(a0, e, roof - 0.02), [0, 1, 0])
    w.quadOut(P(a0, -f.b - 0.1, roof + 0.51), P(a1, -f.b - 0.1, roof + 0.51), P(a1, e, roof - 0.06), P(a0, e, roof - 0.06), [0, -1, 0])
    w.quadOut(P(a0, e, roof - 0.02), P(a1, e, roof - 0.02), P(a1, e, roof - 0.42), P(a0, e, roof - 0.42), h(f.v))
    w.quadOut(P(a0, e - 0.02, roof - 0.02), P(a1, e - 0.02, roof - 0.02), P(a1, e - 0.02, roof - 0.42), P(a0, e - 0.02, roof - 0.42), h(f.v, -1))
  }
}
const h = (p: P, k = 1): V3 => [p[0] * k, 0, p[1] * k]

/** 方擂台：石包边的台子，四角的旗杆与绳栏 */
function ring(c: Ctx, s: Site) {
  const { w } = c
  const { f, g1, base, tone } = s
  const y = g1 + 1.1
  w.c = STONE
  w.face = MAT.stone
  prism(w, rectOf(f), base, y - 0.1)
  w.c = shade(TIMBER, 1.25)
  w.face = MAT.board
  block(w, rectOf(f, -0.25), y - 0.1, y)
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = at(f, a * (f.a - 0.35), b * (f.b - 0.35))
    w.c = hex('#8c2f24')
    w.face = MAT.plain
    tube(w, p, 0.09, 0.07, y, y + 4.2, 6)
    w.c = CLOTH[Math.floor(tone * 4 + a + b + 4) % 4]
    w.face = MAT.cloth
    block(w, rectOf({ c: [p[0] + f.u[0] * 0.5, p[1] + f.u[1] * 0.5], u: f.u, v: f.v, a: 0.42, b: 0.015 }), y + 2.2, y + 4.1)
  }
  w.c = hex('#a88f60')
  w.face = MAT.plain
  const r = rectOf(f, -0.35)
  for (const yy of [y + 0.5, y + 0.95])
    for (let i = 0; i < 4; i++) {
      const e = edgeFrame(r, i)
      block(w, rectOf({ ...e, b: 0.025 }), yy, yy + 0.05)
    }
  stairs(w, at(f, 0, f.b), f.v, 0.9, g1, y, STONE)
}

/** 宣讲台：石台上一圈栏板，一角立柱挑着的小顶盖，背后几级台阶 */
function pulpit(c: Ctx, s: Site) {
  const { w } = c
  const { f, g1, base, b } = s
  const ct = centroid(b.poly)
  const r = Math.min(f.a, f.b)
  const y = g1 + 1.35
  w.c = STONE
  w.face = MAT.stone
  prism(w, circle(ct, r, 8, Math.PI / 8), base, g1 + 0.25)
  prism(w, circle(ct, r * 0.68, 8, Math.PI / 8), g1 + 0.25, y)
  w.c = shade(STONE, 1.1)
  const o = circle(ct, r * 0.68, 8, Math.PI / 8)
  const i = circle(ct, r * 0.58, 8, Math.PI / 8)
  walls(w, o, y, y + 0.95)
  walls(w, [...i].reverse(), y, y + 0.95)
  annulus(w, o, i, y + 0.95)
  w.c = TIMBER_DARK
  w.face = MAT.plain
  for (const k of [0, 2, 4, 6]) tube(w, circle(ct, r * 0.63, 8, Math.PI / 8)[k], 0.08, 0.07, y + 0.9, y + 3, 6)
  w.roofFace = MAT.metal
  w.roofTh = 0.08
  tent(w, ct, 8, Math.PI / 8, r * 0.86, y + 2.95, 0, y + 2.95 + r * 0.8, hex('#6f7f7a'))
  finial(w, ct, y + 2.9 + r * 0.8, 0.09, 0.6, hex('#c8a040'))
}

/** 露天的木戏台：高起的台面、背墙与两侧的边屋，前面敞开，台口一道布幕 */
function stage(c: Ctx, s: Site, f: Frame) {
  const { w } = c
  const { g1, base, tone } = s
  const y = g1 + 1.25
  w.c = shade(TIMBER, 0.95)
  w.face = MAT.board
  walls(w, rectOf(f), base, y)
  w.c = shade(TIMBER, 1.3)
  w.face = MAT.plain
  cap(w, rectOf(f), y)
  // 后台：背墙一间两层的木屋，正面两道门、中间一道高廊
  const bk = sub(f, 0, -f.b * 0.55, f.a, f.b * 0.45)
  const top = y + 5.6
  w.c = hex('#cdb88f')
  w.face = MAT.timber | WIN
  walls(w, rectOf(bk), y, top)
  w.roofFace = MAT.shingle
  w.gableFace = MAT.board
  gable(w, bk, top, 0.7, 0.35, hex('#6a5646'), TIMBER)
  // 台口的顶棚：两根前柱托着的披檐
  const hd = sub(f, 0, f.b * 0.35, f.a * 0.72, f.b * 0.45)
  w.c = hex('#7d3a2c')
  w.face = MAT.plain
  for (const e of [-1, 1]) tube(w, at(hd, e * (hd.a - 0.25), hd.b - 0.3), 0.17, 0.14, y, y + 4, 8)
  leanTo(w, hd, y + 5, y + 4, 0.3, hex('#6a5646'), 0.25)
  w.c = CLOTH[Math.floor(tone * 4) % 4]
  w.face = MAT.cloth
  block(w, rectOf(sub(f, 0, -f.b * 0.08, f.a * 0.6, 0.03)), y + 0.05, y + 3)
  for (const e of [-1, 1]) block(w, rectOf(sub(f, e * f.a * 0.9, f.b * 0.96, 0.03, 0.03)), y, y + 6.4)
  for (const e of [-1, 1]) block(w, rectOf(sub(f, e * f.a * 0.9 + 0.55, f.b * 0.96, 0.5, 0.015)), y + 5.3, y + 6.3)
  stairs(w, at(f, f.a * 0.4, f.b), f.v, 0.9, g1, y, shade(TIMBER, 1.1))
}
