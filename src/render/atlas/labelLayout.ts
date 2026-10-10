/**
 * 注记排版的几何层（纯计算，不碰画布）：把一条注记摆成一个个字的位置，交给 labels.ts 挑选、避让与绘制。坐标都是画布像素。
 *
 * - 字（Glyph）：中心位置、转角与字宽；沿路径排的字另记它在路径上的弧长（查看器放大时沿路径重排，见 displayList 的 LabelAlong）
 * - 摆法（Placement）：一条注记的全部字、逐字的碰撞框与这种摆法的代价（越小越好）；labels.ts 在不压字、地面合格的摆法里取代价最小的
 * - 排法：直线字列（straight）、沿路径转向的字列（alongRotated，拉丁字母）、沿路径正立的字列（walkUpright，中日文）
 * - 弦（chord）：在区域的距离场上找一段放得下字的直线（海名、地形区名铺在弦上，字距随弦长伸缩）
 * - 碰撞索引（BoxGrid）：按网格分桶的矩形集合
 */
import { Polyline } from './svg/displayList'

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export type Pt = [number, number]

export interface Glyph {
  ch: string
  x: number
  y: number
  /** 转角（弧度）；正立的字为 0 */
  a: number
  /** 字宽（沿字的走向） */
  w: number
  /** 沿路径排的字在路径上的弧长 */
  at?: number
}

export interface Placement {
  glyphs: Glyph[]
  /** 摆法本身的代价：偏离理想位置、字距被挤、朝向不合主题的程度（地面、海岸另算） */
  cost: number
  /** 沿路径排的注记：路径（字心连成的线）与注记中点的弧长 */
  along?: { line: Pt[]; c: number; up: boolean }
  /** 字距（相邻两字之间的空白）：疏排的注记四周多留白，两条疏排的名字不会挨着读成一条 */
  gap: number
  /** 不查地面（摆在实体旁边的：小湖、小岛的名字放在它外面） */
  loose?: boolean
}

/** 字的碰撞框：正立的字是边长为字号的方框，转过的字取转后矩形的外接框；pad 是四周留白 */
export function glyphBox(g: Glyph, size: number, pad: number): Box {
  const c = Math.abs(Math.cos(g.a))
  const s = Math.abs(Math.sin(g.a))
  const hw = (g.w * c + size * s) / 2 + pad
  const hh = (g.w * s + size * c) / 2 + pad
  return { x0: g.x - hw, y0: g.y - hh, x1: g.x + hw, y1: g.y + hh }
}

export function unionBox(bs: Box[]): Box {
  const u = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const b of bs) {
    u.x0 = Math.min(u.x0, b.x0)
    u.y0 = Math.min(u.y0, b.y0)
    u.x1 = Math.max(u.x1, b.x1)
    u.y1 = Math.max(u.y1, b.y1)
  }
  return u
}

export const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0

/** 按网格分桶的矩形集合：查一个矩形压不压已登记的，只看它覆盖的几个桶 */
export class BoxGrid {
  private cells = new Map<number, Box[]>()
  constructor(private cell: number) {}
  private range(b: Box) {
    const c = this.cell
    return [Math.floor(b.x0 / c), Math.floor(b.y0 / c), Math.floor(b.x1 / c), Math.floor(b.y1 / c)]
  }
  add(b: Box) {
    const [i0, j0, i1, j1] = this.range(b)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = (j + 4096) * 8192 + i + 4096
        const l = this.cells.get(k)
        if (l) l.push(b)
        else this.cells.set(k, [b])
      }
    }
  }
  hits(b: Box): boolean {
    const [i0, j0, i1, j1] = this.range(b)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const l = this.cells.get((j + 4096) * 8192 + i + 4096)
        if (l) for (const q of l) if (overlaps(b, q)) return true
      }
    }
    return false
  }
}

// ———————————————————————————— 直线字列 ————————————————————————————

/**
 * 直线字列：以 (cx, cy) 为中点。
 * vertical：中日文竖排，字正立、自上而下；否则沿 angle 方向排，upright 的字（中日文）不随走向转，只是排在斜线上
 * （相邻两字在横、竖两个方向上至少错开一个字身，斜排也不会挤在一起）
 */
export function straight(chars: string[], adv: number[], size: number, cx: number, cy: number, angle: number, gap: number, upright: boolean, vertical: boolean): Glyph[] {
  const n = chars.length
  if (vertical) {
    const pitch = size + gap
    const y0 = cy - ((n - 1) * pitch) / 2
    return chars.map((ch, i) => ({ ch, x: cx, y: y0 + i * pitch, a: 0, w: size }))
  }
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  // 正立的字斜排时，沿线的步长放大到横竖至少错开一个字身
  const k = upright ? 1 / Math.max(Math.abs(ux), Math.abs(uy)) : 1
  const steps = adv.map((w) => w * k)
  const total = steps.reduce((a, b) => a + b, 0) + gap * k * (n - 1)
  let s = -total / 2
  const out: Glyph[] = []
  for (let i = 0; i < n; i++) {
    const m = s + steps[i] / 2
    out.push({ ch: chars[i], x: cx + ux * m, y: cy + uy * m, a: upright ? 0 : angle, w: adv[i] })
    s += steps[i] + gap * k
  }
  return out
}

/** 直线字列的总长（不含两端）：竖排按字身，横排按字宽 */
export function naturalLength(adv: number[], size: number, gap: number, vertical: boolean) {
  const n = adv.length
  return (vertical ? n * size : adv.reduce((a, b) => a + b, 0)) + gap * (n - 1)
}

/**
 * 按可用长度定字距：铺满可用长度的 fill 倍，夹在 [minGap, maxGap] 之间；
 * 最小字距也放不下返回 null
 */
export function fitGap(adv: number[], size: number, room: number, minGap: number, maxGap: number, vertical: boolean, fill = 0.72): number | null {
  const n = adv.length
  const base = naturalLength(adv, size, 0, vertical)
  if (base + minGap * (n - 1) > room) return null
  if (n < 2) return minGap
  return Math.max(minGap, Math.min(maxGap, (room * fill - base) / (n - 1)))
}

// ———————————————————————————— 沿路径的字列 ————————————————————————————

/**
 * 沿路径转向的字列（拉丁字母）：从弧长 s0 起逐字排，字心在路径上、随切线转。
 * 每个字的转角夹在 ±maxTurn 以内（读起来不倒），相邻两字转角差超过 maxBend 返回 null（弯得太急）
 */
export function alongRotated(path: Polyline, chars: string[], adv: number[], s0: number, gap: number, maxTurn = 0.7, maxBend = 0.38): Glyph[] | null {
  const out: Glyph[] = []
  let s = s0
  for (let i = 0; i < chars.length; i++) {
    const at = s + adv[i] / 2
    const a0 = path.at(at - adv[i] / 2).p
    const a1 = path.at(at + adv[i] / 2).p
    const a = Math.atan2(a1[1] - a0[1], a1[0] - a0[0])
    if (Math.abs(a) > maxTurn) return null
    if (i && Math.abs(a - out[i - 1].a) > maxBend) return null
    const p = path.at(at).p
    out.push({ ch: chars[i], x: p[0], y: p[1], a, w: adv[i], at })
    s += adv[i] + gap
  }
  return out
}

/**
 * 沿路径正立的字列（中日文）：从弧长 s0 起往前走，下一个字放在与上一个字横、竖至少有一个方向错开 pitch 的第一个位置
 * （切比雪夫距离 ≥ pitch：方框字之间不重叠，路径斜着走时也不会挤成一团）。
 * 路径急弯使两字的直线距离超过 1.75 倍 pitch（字列断开、读不连）、或走出路径时返回 null
 */
export function walkUpright(path: Polyline, chars: string[], size: number, s0: number, pitch: number): Glyph[] | null {
  const L = path.length
  const step = Math.max(0.5, pitch / 12)
  const first = path.at(s0).p
  const out: Glyph[] = [{ ch: chars[0], x: first[0], y: first[1], a: 0, w: size, at: s0 }]
  let s = s0
  for (let i = 1; i < chars.length; i++) {
    const prev = out[i - 1]
    let p: Pt | null = null
    while (s < L) {
      s += step
      const q = path.at(s).p
      if (Math.max(Math.abs(q[0] - prev.x), Math.abs(q[1] - prev.y)) >= pitch) {
        p = q
        break
      }
    }
    if (!p) return null
    if (Math.hypot(p[0] - prev.x, p[1] - prev.y) > pitch * 1.75) return null
    out.push({ ch: chars[i], x: p[0], y: p[1], a: 0, w: size, at: s })
  }
  return out
}

/**
 * 正立字列的读序：大体横着的从左往右、大体竖着的从上往下，每一步都要朝这个方向前进
 * （防止偏竖的字列按从左往右排出来成了自下而上读）
 */
export function readsForward(gs: Glyph[]): boolean {
  if (gs.length < 2) return true
  const dx = gs[gs.length - 1].x - gs[0].x
  const dy = gs[gs.length - 1].y - gs[0].y
  const horiz = Math.abs(dx) >= Math.abs(dy)
  for (let i = 1; i < gs.length; i++) {
    const sx = gs[i].x - gs[i - 1].x
    const sy = gs[i].y - gs[i - 1].y
    if (horiz ? sx <= 0 : sy <= 0) return false
  }
  return true
}

/** 路径朝读的方向：横向的从左往右、纵向的从上往下（upright 为中日文）；拉丁字母只保证不倒置 */
export function readingOrder(line: Pt[], upright: boolean): Pt[] {
  const [sx, sy] = line[0]
  const [ex, ey] = line[line.length - 1]
  const flip = upright ? (Math.abs(ex - sx) >= Math.abs(ey - sy) ? ex < sx : ey < sy) : ex < sx
  return flip ? [...line].reverse() : line
}

/** 按弧长等距重采样（两端保留） */
export function resample(line: Pt[], step: number): Pt[] {
  const path = new Polyline(line)
  const L = path.length
  if (L <= step) return line.slice()
  const n = Math.ceil(L / step)
  const out: Pt[] = []
  for (let i = 0; i <= n; i++) out.push(path.at((L * i) / n).p)
  return out
}

/** 滑动平均抹平小弯（两端不动）：radius 为平均窗口的半宽（点数） */
export function smoothLine(line: Pt[], radius: number, passes = 2): Pt[] {
  let pts = line
  const r = Math.max(1, Math.round(radius))
  for (let pass = 0; pass < passes; pass++) {
    const n = pts.length
    const out: Pt[] = new Array(n)
    for (let i = 0; i < n; i++) {
      const k = Math.min(r, i, n - 1 - i)
      let sx = 0
      let sy = 0
      for (let j = i - k; j <= i + k; j++) {
        sx += pts[j][0]
        sy += pts[j][1]
      }
      out[i] = [sx / (2 * k + 1), sy / (2 * k + 1)]
    }
    pts = out
  }
  return pts
}

/**
 * 把路径往一侧平移：每点沿法线挪 dist(nx, ny) 远（side = 1 往行进方向的左手，−1 往右手；画布 y 朝下）。
 * 平移量可随法线方向变（正立的方框字在法线方向上的半宽是 ½·字号·(|nx| + |ny|)）
 */
export function offsetLine(line: Pt[], side: 1 | -1, dist: (nx: number, ny: number) => number): Pt[] {
  const n = line.length
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const a = line[Math.max(0, i - 1)]
    const b = line[Math.min(n - 1, i + 1)]
    const tx = b[0] - a[0]
    const ty = b[1] - a[1]
    const l = Math.hypot(tx, ty) || 1
    const nx = (ty / l) * side
    const ny = (-tx / l) * side
    const d = dist(nx, ny)
    out.push([line[i][0] + nx * d, line[i][1] + ny * d])
  }
  return out
}

/** 点到折线的最短距离 */
export function distToLine(line: Pt[], x: number, y: number): number {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]
    const [bx, by] = line[i]
    const dx = bx - ax
    const dy = by - ay
    const l2 = dx * dx + dy * dy
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
    best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y))
  }
  return best
}

// ———————————————————————————— 区域的距离场与弦 ————————————————————————————

/** 网格上的区域：格 (i, j) 覆盖原格 [x0 + i·g, x0 + (i+1)·g) × …；dist 是到区域外最近一格的距离（原格） */
export interface RegionField {
  x0: number
  y0: number
  g: number
  w: number
  h: number
  mask: Uint8Array
  dist: Float32Array
  /** 离边最远的一格（网格坐标）与它的距离（原格） */
  pole: [number, number]
  depth: number
  /** 区域内格子的外接框（原格坐标）；区域为空时为 null */
  bbox: [number, number, number, number] | null
  /** 主轴方向（弧度，[−π/2, π/2]，按离边距离加权，偏向区域的主体）与长短轴之比 */
  axis: number
  elong: number
  /** 区域的面积（原格数） */
  area: number
}

/** 倒角距离变换（3-4 权）：区域内每格到区域外最近一格的距离；网格四周之外算区域外 */
export function regionField(x0: number, y0: number, g: number, w: number, h: number, mask: Uint8Array): RegionField {
  const INF = 1e9
  const d = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? INF : 0
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x])
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!d[i]) continue
      d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4)
    }
  }
  let pole: [number, number] = [0, 0]
  let depth = 0
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (!d[i]) continue
      d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4)
    }
  }
  let cnt = 0
  let bx0 = Infinity
  let by0 = Infinity
  let bx1 = -Infinity
  let by1 = -Infinity
  for (let i = 0; i < w * h; i++) {
    d[i] = (d[i] / 3) * g
    if (d[i] > depth) {
      depth = d[i]
      pole = [i % w, Math.floor(i / w)]
    }
    if (mask[i]) {
      cnt++
      const x = i % w
      const y = (i - x) / w
      if (x < bx0) bx0 = x
      if (y < by0) by0 = y
      if (x > bx1) bx1 = x
      if (y > by1) by1 = y
    }
  }
  const bbox: RegionField['bbox'] = bx1 >= bx0 ? [x0 + bx0 * g, y0 + by0 * g, x0 + (bx1 + 1) * g, y0 + (by1 + 1) * g] : null
  // 主轴：按离边距离加权的二阶矩
  let sw = 0
  let mx = 0
  let my = 0
  for (let i = 0; i < w * h; i++) {
    if (!d[i]) continue
    sw += d[i]
    mx += d[i] * (i % w)
    my += d[i] * Math.floor(i / w)
  }
  let axis = 0
  let elong = 1
  if (sw > 0) {
    mx /= sw
    my /= sw
    let sxx = 0
    let syy = 0
    let sxy = 0
    for (let i = 0; i < w * h; i++) {
      if (!d[i]) continue
      const x = (i % w) - mx
      const y = Math.floor(i / w) - my
      sxx += d[i] * x * x
      syy += d[i] * y * y
      sxy += d[i] * x * y
    }
    axis = 0.5 * Math.atan2(2 * sxy, sxx - syy)
    const tr = (sxx + syy) / 2
    const q = Math.sqrt(Math.max(0, tr * tr - (sxx * syy - sxy * sxy)))
    elong = Math.sqrt((tr + q) / Math.max(1e-9, tr - q))
  }
  return { x0, y0, g, w, h, mask, dist: d, pole, depth, bbox, axis, elong, area: cnt * g * g }
}

/** 原格坐标 (x, y) 处到区域边的距离（区域外为 0） */
export function fieldDist(f: RegionField, x: number, y: number): number {
  const i = Math.floor((x - f.x0) / f.g)
  const j = Math.floor((y - f.y0) / f.g)
  if (i < 0 || j < 0 || i >= f.w || j >= f.h) return 0
  return f.dist[j * f.w + i]
}

/** 一段弦（原格坐标）：中点、方向与长度 */
export interface Chord {
  cx: number
  cy: number
  ux: number
  uy: number
  len: number
}

/**
 * 过点 (x, y) 沿方向 (ux, uy) 的弦：往两边走到离区域边不足 clear 为止（原格坐标）。起点本身不够 clear 返回 null
 */
export function chordThrough(f: RegionField, x: number, y: number, ux: number, uy: number, clear: number): Chord | null {
  if (fieldDist(f, x, y) < clear) return null
  const step = f.g * 0.5
  let t0 = 0
  let t1 = 0
  while (fieldDist(f, x - ux * (t0 + step), y - uy * (t0 + step)) >= clear) t0 += step
  while (fieldDist(f, x + ux * (t1 + step), y + uy * (t1 + step)) >= clear) t1 += step
  const m = (t1 - t0) / 2
  return { cx: x + ux * m, cy: y + uy * m, ux, uy, len: t0 + t1 }
}

/**
 * 区域里沿方向 (ux, uy) 的几条候选弦：过锚点与离边最远点，各在法线方向上错开几档；按长度从长到短、去掉几乎重合的。
 * clear：弦上每一点离区域边至少这么远（字高的一半加留白）
 */
export function chords(f: RegionField, ax: number, ay: number, ux: number, uy: number, clear: number, max = 5): Chord[] {
  const px = f.x0 + (f.pole[0] + 0.5) * f.g
  const py = f.y0 + (f.pole[1] + 0.5) * f.g
  const nx = -uy
  const ny = ux
  const out: Chord[] = []
  const R = Math.max(clear, f.depth)
  for (const [bx, by] of [[ax, ay], [px, py]] as Pt[]) {
    for (const k of [0, -0.35, 0.35, -0.7, 0.7]) {
      const c = chordThrough(f, bx + nx * R * k, by + ny * R * k, ux, uy, clear)
      if (c) out.push(c)
    }
  }
  out.sort((a, b) => b.len - a.len)
  const kept: Chord[] = []
  for (const c of out) {
    if (kept.some((k) => Math.abs((c.cx - k.cx) * nx + (c.cy - k.cy) * ny) < clear * 0.8 && Math.abs((c.cx - k.cx) * ux + (c.cy - k.cy) * uy) < k.len * 0.3)) continue
    kept.push(c)
    if (kept.length >= max) break
  }
  return kept
}

/**
 * 从点 (x, y) 每隔 dAng 发射线，记下沿每条射线到离边不足 clear 为止能走多远（原格）。
 * 国名拟合用：两条射线拼成一条路径
 */
export function rays(f: RegionField, x: number, y: number, clear: number, dAng = Math.PI / 36): number[] {
  const n = Math.round((Math.PI * 2) / dAng)
  const out: number[] = []
  const step = f.g * 0.5
  for (let r = 0; r < n; r++) {
    const ux = Math.cos(r * dAng)
    const uy = Math.sin(r * dAng)
    let t = 0
    while (fieldDist(f, x + ux * (t + step), y + uy * (t + step)) >= clear) t += step
    out.push(t)
  }
  return out
}

/** 距离场上几个彼此离得够远的局部最深点（原格坐标，按深度从深到浅）：月牙形、哑铃形的区域不只一个中心 */
export function deepPoints(f: RegionField, max = 3): [number, number, number][] {
  const out: [number, number, number][] = []
  const cand: number[] = []
  const { w, h, dist } = f
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const d = dist[i]
      if (d <= 0) continue
      if (d >= dist[i - 1] && d >= dist[i + 1] && d >= dist[i - w] && d >= dist[i + w]) cand.push(i)
    }
  }
  cand.sort((a, b) => dist[b] - dist[a] || a - b)
  for (const i of cand) {
    const x = f.x0 + ((i % w) + 0.5) * f.g
    const y = f.y0 + (Math.floor(i / w) + 0.5) * f.g
    const d = dist[i]
    if (d < f.depth * 0.45) break
    if (out.some(([px, py, pd]) => Math.hypot(px - x, py - y) < Math.max(pd, d) * 2.2)) continue
    out.push([x, y, d])
    if (out.length >= max) break
  }
  return out
}
