/**
 * 废屋：少数老房子住到某一刻之后没人管，屋顶塌了，只剩残墙、几根椽子与一地碎石，草从屋里长出来。
 * 倒塌有时刻（按人口计）：拖动时间轴时先看到完好的房子，再看到它倒下。
 * 房子从一头塌向另一头：框的 −u 端还立着墙与椽，往 +u 端越来越矮。
 * 残墙与屋顶照原来的做法：民居由文明的沙盘套件给出（kits.ts 的 RuinKit），棚屋由 buildings.ts 的 shedRemains 给出。
 * 纯函数，在 Worker 中运行
 */
import type { Life } from '../../settlement/history'
import { orient, type P } from '../../settlement/geom'
import { smoothstep } from '../../gen/util'
import { shedRemains } from './buildings'
import { GRAIN } from './detail'
import { hashOf, ordinary, type Site } from './kit'
import { MAT, at, shade, v3, within, type RGB } from './mesh'
import { TIMBER_DARK, hex, pick, type Ctx } from './shared'
import { axUV, ball, beam, box, hash, lp, stone } from './worksMesh'
import { Yard } from './yards'

/** 老房子里荒废的比例：民居、棚屋 */
const SHARE = { house: 0.05, shed: 0.1 }

/**
 * 房子倒塌的时刻；不会倒的为 null。只挑如今还在、够老、不是地标一部分的民居与棚屋。
 * until：成长史最后的人口
 */
export function fallOf(s: Site, life: Life | undefined, until: number): number | null {
  if (!ordinary(s) || s.f.b < 1.4 || s.f.a < 2) return null
  const born = life?.born ?? 0
  if ((life?.died ?? Infinity) !== Infinity || born > until * 0.6 || hashOf(s.tone, 21) > SHARE[s.b.kind as keyof typeof SHARE]) return null
  return born + (until - born) * (0.3 + 0.6 * hashOf(s.tone, 22))
}

/** 一栋房子塌了以后剩下的 */
export interface Remains {
  /** 残墙的颜色、材质与厚度（米） */
  col: RGB
  face: number
  th: number
  /** 木柱撑着屋架：柱子还立着 */
  framed: boolean
  roof: 'flat' | { pitch: number; col: RGB; face: number }
  /** 堆在地上的碎块的颜色；boards 为碎木板，不是砖石 */
  heap: RGB
  boards?: boolean
}

function houseRemains(c: Ctx, s: Site): Remains {
  const kit = c.kit.ruin
  const wall = pick(kit.cols, s.tone)
  return { col: shade(wall, 0.9), face: kit.face, th: kit.framed ? 0.16 : 0.42, framed: !!kit.framed, roof: kit.roof, heap: shade(wall, 0.7) }
}

const RUBBLE = hex('#6b5f48')
const WEEDS: RGB[] = [[96, 116, 58], [82, 104, 56], [122, 128, 70]]
/** 窗台、窗楣、门楣离地的高度（米） */
const SILL = 1
const HEAD = 2.3
const DOOR = 2.1

/** 沿墙的起伏：两米多一个格点的插值，再加每块石头的参差 */
function jag(x: number, seed: number) {
  const i = Math.floor(x / 2.3)
  const f = smoothstep(0, 1, x / 2.3 - i)
  return hash(i, seed, 3) * (1 - f) + hash(i + 1, seed, 3) * f + (hash(Math.round(x * 50), seed, 4) - 0.5) * 0.34
}

/** 一栋废屋：代替 building。eave 为它完好时的墙顶高度 */
export function ruin(c: Ctx, s: Site, eave: number) {
  const { w } = c
  const { f, g1, base, tone } = s
  w.base = base
  const H = Math.min(6.4, eave - g1)
  const seed = tone * 977
  const { col, face, th, framed, roof, heap, boards } = s.b.kind === 'shed' ? shedRemains(c, s) : houseRemains(c, s)
  // 平顶没有山尖
  const pitch = roof === 'flat' ? 0 : roof.pitch
  const standing = (k: number) => 1.12 - 0.95 * smoothstep(-0.55, 0.65, k)

  // —— 残墙：沿墙一截一截，高低不齐；门窗洞还在 ——
  // 环为逆时针：各边的左手一侧朝里
  const poly = orient(s.b.poly)
  const lens = poly.map((p, i) => Math.hypot(poly[(i + 1) % poly.length][0] - p[0], poly[(i + 1) % poly.length][1] - p[1]))
  const longest = Math.max(...lens)
  const doorEdge = lens.findIndex((l) => l > longest - 0.01)
  let run = 0
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    const L = lens[i]
    if (L < 0.3) return
    const ax = axUV(p, [(q[0] - p[0]) / L, (q[1] - p[1]) / L])
    const n = Math.max(1, Math.round(L / 0.55))
    const bays = Math.max(1, Math.floor(L / 2.5 + 0.35))
    // 一截截宽窄不一：断口不成一级级匀称的台阶
    const cut = (k: number) => (k === 0 || k === n ? (k / n) * L : ((k + (hash(k, seed + run, 9) - 0.5) * 0.8) / n) * L)
    const isDoor = (bay: number) => i === doorEdge && bay === bays >> 1
    const cols = Array.from({ length: n }, (_, k) => {
      const [x0, x1] = [cut(k), cut(k + 1)]
      const x = (x0 + x1) / 2
      // e：离塌的一头多远，−1（还立着）~ 1
      const [a, b] = within(f, lp(ax, x, 0))
      const e = a / f.a
      const corner = 1 - smoothstep(0.3, 1.4, Math.min(x, L - x))
      let h = H * Math.min(1, Math.max(0.05, standing(e) + (jag(run + x, seed) - 0.5) * 0.55 + corner * 0.22))
      // 立着的一头还留着山尖
      if (e < -0.93 && h > H * 0.9) h = H + Math.max(0, f.b - Math.abs(b)) * pitch * (0.75 + 0.25 * hash(k, seed, 5))
      const bay = Math.floor((x / L) * bays)
      const hole = L > 2 && Math.abs(x - ((bay + 0.5) * L) / bays) < 0.5
      return { x0, x1, h, bay, hole }
    })
    /** 第 k 截从地面起实心到多高：相邻的一截挡住这么高的端面 */
    const solid = (k: number) => {
      const q = cols[k]
      return !q ? -Infinity : !q.hole ? g1 + q.h : isDoor(q.bay) ? -Infinity : g1 + Math.min(q.h, SILL)
    }
    cols.forEach(({ x0, x1, h, bay, hole }, k) => {
      w.c = shade(col, 0.97 + hash(k, seed, 6) * 0.06)
      w.face = face
      const hidden = [solid(k - 1), solid(k + 1)] as const
      if (!hole) return box(w, ax, x0, x1, 0, th, base, g1 + h, { hidden })
      if (!isDoor(bay)) box(w, ax, x0, x1, 0, th, base, g1 + Math.min(h, SILL), { hidden })
      const head = isDoor(bay) ? DOOR : HEAD
      if (h > head + 0.35) box(w, ax, x0, x1, 0, th, g1 + head, g1 + h, { bottom: true, hidden })
    })
    // 木柱撑着的屋架：柱子比墙皮留得久，有的歪了
    if (framed) {
      const posts = Math.max(1, Math.round(L / 1.9))
      w.face = MAT.plain
      for (let k = 0; k < posts; k++) {
        const x = (k / posts) * L
        const m = lp(ax, x, th)
        const r = hash(m[0], m[1], 8)
        const h = r < 0.2 ? H * 0.4 : H
        const lean = (r - 0.5) * 0.12 * h * (1 + within(f, m)[0] / f.a)
        w.c = shade(TIMBER_DARK, 0.85 + r * 0.4)
        beam(w, [m[0], base, m[1]], [m[0] + f.u[0] * lean, g1 + h, m[1] + f.u[1] * lean], 0.09)
      }
    }
    run += L
  })

  // —— 屋架：立着的一头还有几对椽子，脊檩断在半空 ——
  const V = (a: number, b: number, y: number) => v3(at(f, a, b), y)
  const yr = g1 + H + f.b * pitch
  if (poly.length === 4 && roof === 'flat') {
    // 平顶：几根搁栅还搭在两边墙上，有的一头落了地
    w.face = MAT.plain
    for (let k = 0; k < 5; k++) {
      const a = f.a * (-0.92 + k * 0.22)
      const r = hash(k, seed, 13)
      w.c = shade(TIMBER_DARK, 0.8 + r * 0.5)
      beam(w, V(a, -f.b, g1 + H - 0.3), V(a + (r - 0.5) * 0.6, f.b, r < 0.2 + k * 0.1 ? g1 + 0.1 : g1 + H - 0.3), 0.08)
    }
  } else if (poly.length === 4 && roof !== 'flat') {
    w.face = MAT.plain
    const end = -f.a * (0.05 + 0.4 * hashOf(tone, 23))
    const n = Math.max(2, Math.round((end + f.a) / 0.8))
    for (let k = 0; k <= n; k++) {
      const a = -f.a + 0.2 + ((end + f.a - 0.2) * k) / n
      for (const e of [-1, 1]) {
        const r = hash(k, seed, e + 12)
        // 靠外的椽子有的只剩半截
        const cut = r < 0.25 + (0.35 * k) / n ? 0.35 + r : 1
        w.c = shade(TIMBER_DARK, 0.8 + r * 0.5)
        beam(w, V(a, e * f.b, g1 + H - 0.05), V(a, e * f.b * (1 - cut), g1 + H - 0.05 + f.b * pitch * cut), 0.06)
      }
    }
    w.c = TIMBER_DARK
    beam(w, V(-f.a, 0, yr), V(end + 0.5, 0, yr - 0.25), 0.08)
    // 椽上还挂着一角屋面
    if (hashOf(tone, 24) > 0.35) {
      const e = hashOf(tone, 25) < 0.5 ? -1 : 1
      const a1 = -f.a + (end + f.a) * 0.55
      w.c = shade(roof.col, 0.8)
      w.face = roof.face
      w.slabQuad(V(-f.a - 0.2, e * f.b, g1 + H + 0.04), V(a1, e * f.b, g1 + H + 0.04), V(a1 - 0.5, 0.2 * e, yr - 0.1), V(-f.a - 0.2, 0.05 * e, yr + 0.02), 0.1, shade(TIMBER_DARK, 0.7))
    }
  }

  // —— 塌下来的：碎石堆、横七竖八的梁，草从中间长出来 ——
  const yard = new Yard(w, f, g1, tone)
  for (let k = 0; k < 3; k++) {
    const a = f.a * (0.75 - k * 0.55)
    const b = (hash(k, seed, 30) - 0.5) * f.b
    const r = Math.min(f.b * 0.8, 1.1 + hash(k, seed, 31) * 0.9)
    const p = at(f, a, b)
    w.c = boards ? heap : RUBBLE
    w.face = MAT.rock
    ball(w, [p[0], g1 - 0.1, p[1]], r, 9, 2, 0, Math.PI / 2, 0.22)
    // 堆上压着乱石（棚子是碎板）
    for (let j = 0; j < 8; j++) {
      const t = hash(j, seed + k, 32) * 6.28
      const d = r * 0.85 * Math.sqrt(hash(j, seed + k, 33))
      const q: P = [p[0] + Math.cos(t) * d, p[1] + Math.sin(t) * d]
      const z = 0.1 + hash(j, seed + k, 34) * 0.17
      w.c = shade(heap, 1 + hash(j, seed + k, 35) * 0.45)
      w.face = face
      stone(w, q, t * 3, z, g1 + 0.12 * (1 - d / r), z * (boards ? 0.4 : 1.1), z * 0.2)
    }
  }
  w.face = face
  for (let k = 0; k < 9; k++) {
    // 墙外也滚落几块
    const p = at(f, f.a * (1.15 - hash(k, seed, 40) * 1.7), f.b * (hash(k, seed, 41) * 2.3 - 1.15))
    const r = 0.14 + hash(k, seed, 43) * 0.2
    w.c = shade(heap, 1 + hash(k, seed, 44) * 0.5)
    stone(w, p, hash(k, seed, 42) * 6.28, r, g1, r * 1.1)
  }
  w.face = MAT.plain
  for (let k = 0; k < 4; k++) {
    const [a, b, d] = [0, 1, 2].map((j) => hash(k, seed, 50 + j))
    const s0 = f.a * (0.8 - a * 1.2)
    w.c = shade(TIMBER_DARK, 0.8 + d * 0.4)
    beam(w, V(s0, -f.b * 0.75 * (b + 0.2), g1 + 0.1), V(s0 + (a - 0.5) * f.a, f.b * 0.8 * (d + 0.1), g1 + 0.35 + b * H * 0.35), 0.08)
  }
  for (let k = 0; k < 10; k++) {
    const r = 0.22 + hash(k, seed, 60) * 0.4
    yard.bush(f.a * (hash(k, seed, 61) * 2.1 - 1.05), f.b * (hash(k, seed, 62) * 2.2 - 1.1), r, WEEDS[k % 3], 0)
  }
  for (let k = 0; k < 8; k++) yard.box(f.a * (hash(k, seed, 70) * 2 - 1), f.b * (hash(k, seed, 71) * 2 - 1), 0, 0.12, 0.3, 0.05, shade(roof === 'flat' ? TIMBER_DARK : roof.col, 0.8), GRAIN.plain, hash(k, seed, 72) * 3)
}
