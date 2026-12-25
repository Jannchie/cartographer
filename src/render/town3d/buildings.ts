/**
 * 建筑的体块：入口与各文明共有的小件（棚屋、墓碑、法师塔）。
 * 生成器只给出平面、类别、屋脊方向与民居层数，组合地标（教堂、寺院、清真寺、天守）被拆成互相重叠的矩形并标了部件名；
 * 高度与屋顶形式在这里按"文明 × 类别 × 部件 × 尺寸"推导，各文明的做法分在 western / eastern / wa / islamic 四个模块。
 * 纯函数，在 Worker 中运行。
 */
import { centroid } from '../../settlement/geom'
import type { Building, Settlement } from '../../settlement/types'
import { MAT, WIN, block, cone, dome, flat, frameOf, gable, halfHip, hip, lathe, prism, rectOf, shade, sub, walls } from './mesh'
import type { Facade } from './facade'
import { groupOf } from './groups'
import { finial, hashOf, type Site } from './kit'
import { NO_USE, type Use } from './uses'
import { venue } from './venues'
import { EARTH, GILT, ROOF, STONE, STONE_DARK, TIMBER, frac, hex, pick, type Ctx } from './shared'

/**
 * 一栋建筑。st 用来把带部件名的建筑并成组（见 groups.ts）；不给时各部件各自按尺寸推导
 */
export function building(c: Ctx, b: Building, fac: Facade, st?: Settlement, use: Use = NO_USE) {
  const { w, H } = c
  const poly = b.poly
  // 地基：脚下最低处往下埋 0.6 米，墙顶按最高处算（坡地上的房子不悬空）
  let g0 = Infinity
  let g1 = -Infinity
  for (const p of poly) {
    const h = H(p[0], p[1])
    g0 = Math.min(g0, h)
    g1 = Math.max(g1, h)
  }
  const tone = b.tone
  // 按色调错开一两厘米：着色器由地基高度派生每栋房子的随机数，平地上的房子地基同高
  const base = g0 - 0.6 + (tone - 0.5) * 0.02
  w.base = base
  const s: Site = {
    b,
    fac,
    f: frameOf(poly, b.ridge),
    g0,
    // 墙顶、屋面也按色调错开几厘米：平地上相邻的同层房子屋面同高，出挑的山面伸进邻屋的屋面里会共面闪烁
    g1: g1 + (tone - 0.5) * 0.08,
    base,
    tone,
    t2: frac(tone * 7.31 + 0.17),
    t3: hashOf(tone, 1),
    t4: hashOf(tone, 2),
    round: poly.length >= 8,
    floors: b.floors ?? 0,
    use,
  }
  if (venue(c, s)) return
  if (b.kind === 'shed') return shed(c, s)
  if (b.kind === 'magic') return magic(c, s)
  const g = st ? groupOf(st, b) : null
  w.closed = b.kind === 'house' || b.kind === 'large'
  c.kit.building(c, s, g)
  w.closed = false
}

/** 棚屋、仓房；很小的是墓碑（墓地里一块块的"棚"） */
function shed(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, fac, g0, g1, base, tone, t2, t3, t4 } = s
  if (f.a < 1.3) return grave(c, s)
  const look = c.kit.shed
  if (look.adobe) return mudShed(c, s)
  // 土藏：白壁、瓦顶、厚墙的仓，下半常是海鼠壁
  if (look.kura && f.b > 2.2 && t3 > 0.55) {
    const y = g1 + 4.4
    w.c = hex('#e6e1d4')
    w.face = (t4 > 0.4 ? MAT.namako : MAT.plaster) | WIN
    walls(w, b.poly, base, y, { win: [], door: fac.door })
    w.gableFace = MAT.plaster
    w.gableWin = true
    w.roofTh = 0.3
    w.roofFace = MAT.tileEast
    gable(w, f, y, 0.62, 0.45, pick(look.tile, tone), hex('#e6e1d4'), 'curved')
    w.gableWin = false
    return
  }
  const wood = shade(TIMBER, 0.85 + t3 * 0.35)
  const y = g1 + 2.5 + t2 * 0.5
  w.roofFace = t2 > look.roof.split ? look.roof.hi : look.roof.lo
  const thatch = w.roofFace === MAT.thatch
  const roof = w.roofFace === MAT.tileEast ? pick(look.tile, tone) : thatch ? pick(ROOF.thatch, tone) : pick(ROOF.shingle, tone)
  w.roofTh = thatch ? 0.32 : 0.1
  w.gableFace = MAT.board
  const flatSite = g1 - g0 < 0.8
  if (t4 < 0.2 && flatSite && f.a > 1.8) {
    // 敞棚：几排柱子托着屋顶，背后一面板墙，棚下堆着柴垛
    w.c = wood
    w.face = MAT.board
    walls(w, rectOf(sub(f, 0, -f.b + 0.06, f.a, 0.06)), base, y)
    const n = Math.max(2, Math.round((f.a * 2) / 2.4) + 1)
    w.face = MAT.plain
    for (let i = 0; i < n; i++) for (const t of [-1, 1]) walls(w, rectOf(sub(f, -f.a + 0.12 + ((f.a * 2 - 0.24) * i) / (n - 1), t * (f.b - 0.12), 0.08, 0.08)), base, y)
    w.c = shade(wood, 1.25)
    w.face = MAT.straw
    block(w, rectOf(sub(f, f.a * 0.3, -f.b * 0.4, f.a * 0.5, f.b * 0.4)), base, g1 + 0.9 + t3 * 0.5)
    w.face = 0
    gable(w, f, y, look.pitch, 0.4, roof, wood)
    return
  }
  if (t4 < 0.34 && flatSite && f.b > 1.2 && f.a < 4.5) {
    // 架空的谷仓：离地的木仓，四角的石墩
    w.c = shade(STONE_DARK, 1.05)
    w.face = MAT.stone
    for (const p of rectOf(f, -0.3)) prism(w, rectOf({ c: p, u: f.u, v: f.v, a: 0.2, b: 0.2 }), base, g1 + 0.7)
    w.c = shade(wood, 0.8)
    w.face = MAT.plain
    block(w, rectOf(f, 0.08), g1 + 0.7, g1 + 0.88)
    w.c = wood
    w.face = MAT.board | WIN
    walls(w, rectOf(f), g1 + 0.88, y + 0.7, { win: [], door: -1 })
    w.face = 0
    gable(w, f, y + 0.7, look.pitch * 1.05, 0.45, roof, wood)
    return
  }
  w.c = wood
  w.face = MAT.board | WIN
  walls(w, b.poly, base, y, { win: [], door: fac.door })
  w.face = 0
  if (thatch && f.b > 1.7 && t4 > 0.62) halfHip(w, f, y, look.pitch, 0.4, roof, wood, 0.45)
  else if (thatch && t4 > 0.5) hip(w, f, y, look.pitch, 0.4, roof)
  else gable(w, f, y, look.pitch, 0.28, roof, wood)
}

/** 土坯的棚屋：平顶、筒拱或一座小穹顶 */
function mudShed(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, fac, g1, base, t2, t3, t4 } = s
  const y = g1 + 2.3 + t2 * 0.5
  const col = pick(EARTH, t3)
  w.c = col
  w.face = MAT.adobe | WIN
  w.gableFace = MAT.adobe
  walls(w, b.poly, base, y, { win: [], door: fac.door })
  w.face = 0
  if (t4 < 0.35 && f.b < 3) {
    w.roofFace = MAT.plain
    gable(w, f, y, 0.8, 0.02, shade(col, 0.97), col, 'barrel', 0)
    return
  }
  flat(w, f, y, shade(col, 0.95), col, 0.3)
  if (t4 > 0.72 && f.b > 1.2) dome(w, f.c, Math.min(f.b * 0.8, 2), y, shade(col, 1.03), 12, 4, 0.7)
}

/** 墓：文明自己的做法（碑与土冢、墓石，见 GraveKit.marker），否则是一方墓台与立在一头的碑 */
function grave(c: Ctx, s: Site) {
  const { w } = c
  const { f, g1, base, t2 } = s
  const kit = c.kit.grave
  w.face = MAT.stone
  if (kit.marker) return kit.marker(c, s)
  w.c = shade(kit.stone ?? STONE, 0.88 + t2 * 0.2)
  // 墓台与立在一头的碑
  prism(w, rectOf({ ...f, a: f.a * 0.85, b: f.b * 0.7 }), base, g1 + 0.18)
  const head = { ...f, c: [f.c[0] - f.u[0] * f.a * 0.8, f.c[1] - f.u[1] * f.a * 0.8] as [number, number], a: 0.07, b: f.b * 0.6 }
  prism(w, rectOf(head), base, g1 + 0.7 + t2 * 0.35)
}

/** 法师塔：细高的石塔，收分的塔身，尖顶 */
function magic(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const ct = centroid(b.poly)
  const r = Math.max(f.a, f.b)
  const top = g1 + Math.max(16, Math.min(34, r * 7))
  const stone = hex('#b7b0c9')
  w.c = stone
  w.face = MAT.stone
  if (b.poly.length >= 6) {
    lathe(w, ct, base, [[r, 0], [r * 0.82, (top - base) * 0.75], [r * 0.82, top - base - 1.2], [r * 1.05, top - base - 0.4], [r * 1.05, top - base]], 16)
    w.roofFace = MAT.slate
    cone(w, ct, r * 1.25, top, r * 3.2, hex(pick(c.pal.magic, tone)), 16)
    finial(w, ct, top + r * 3.1, r * 0.08, r * 0.6, GILT)
    return
  }
  walls(w, b.poly, base, g1 + 3.2)
  w.c = STONE_DARK
  w.face = MAT.plain
  block(w, rectOf(f, 0.15), g1 + 3.2, g1 + 3.5)
}
