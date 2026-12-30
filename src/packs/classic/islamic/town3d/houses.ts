/**
 * 伊斯兰的民居：按水土分几种地方做法——波斯的土坯（屋顶成片的小穹顶与筒拱、风塔）、马格里布的白墙与内院、
 * 黎凡特的石砌（缓坡陶瓦、券窗）、希贾兹的高白楼（成组的木格挑楼、梯形垛口）；一座城以一种为主。
 * 平顶的房子有的一头多起一层，另一头留作露台，几重平顶高低错落。
 * 铺子有篷布与拱顶，工匠有窑与烟囱，屋顶上有凉棚、楼梯间与晾着的布。纯函数，在 Worker 中运行
 */
import { MAT, STYLE, WIN, annulus, at, block, cap, crenels, dome, flat, gable, hip, lathe, leanTo, parapet, prism, rectOf, shade, sub, tube, turned, walls, wallsInward, type Frame, type RGB } from '../../../../render/town3d/mesh'
import { hashOf, sagOf, type Site } from '../../../../render/town3d/kit'
import { awning, drying, edgeFrame, knee, opened, oriel, outerStair, partOf, split, stack } from '../../../../render/town3d/parts'
import { Yard } from '../../../../render/town3d/yards'
import { atrium } from './yard'
import { EARTH, LIME, ROOF, TIMBER, hex, pick, weigh, type Ctx, type TownLook } from '../../../../render/town3d/shared'

/** 石灰抹面的墙色 */
const WALL = ['#e3d3b1', '#dccaa4', '#e8dbbd', '#d6c39b'].map(hex)
const TINT = ['#d8b48a', '#cfa184', '#c9c2a0', '#bcc3bf'].map(hex)
const LIMESTONE = ['#d6c6a2', '#cbb890', '#dfd0b0', '#c4b08a'].map(hex)
const LATTICE = ['#5a3f2a', '#6d4d32', '#4a3526', '#4f6b5a', '#5c7f86'].map(hex)
const CLOTH: RGB[] = ['#a56a55', '#b8975f', '#6f8790', '#d8cbaa', '#868a66', '#8f6a70', '#c9bfa6'].map(hex)
const PAVING = hex('#c9b996')

type Region = 'persia' | 'maghreb' | 'levant' | 'hijaz'
export function region(t: TownLook): Region {
  const { temp, rain } = t
  if (temp !== null && rain !== null) {
    if (rain > 480) return weigh<Region>({ levant: 5, maghreb: 3 }, t.seed)
    if (rain < 160 && temp > 21) return weigh<Region>({ hijaz: 4, persia: 4, maghreb: 1 }, t.seed)
    return weigh<Region>({ persia: 5, maghreb: 4, levant: 2 }, t.seed)
  }
  return weigh<Region>({ persia: 3, maghreb: 3, levant: 2, hijaz: 2 }, t.seed)
}

/** 平屋顶的一方：屋面与四周的女儿墙；court 给出时当中留出内院（院墙朝里的一面开拱廊） */
export function flatWithCourt(c: Ctx, f: Frame, top: number, floor: number, wallCol: RGB, wm: number, par: number, court: Frame | null, arcade: boolean) {
  const { w } = c
  w.gableFace = wm
  if (!court) {
    flat(w, f, top, shade(wallCol, 0.93), wallCol, par)
    return
  }
  w.c = shade(wallCol, 0.93)
  w.face = MAT.flatRoof
  annulus(w, rectOf(f), rectOf(court), top)
  w.c = wallCol
  w.face = wm
  parapet(w, rectOf(f), top, par, Math.min(0.35, f.b * 0.2))
  parapet(w, rectOf(court), top, 0.4, 0.22)
  // 院墙：朝院子的四面
  const r = rectOf(court)
  w.face = wm | WIN
  w.style = arcade ? STYLE.arcade : STYLE.house
  wallsInward(w, r, floor, top)
  w.style = 0
  // 院子的地面
  w.c = PAVING
  w.face = MAT.flatRoof
  cap(w, r, floor)
}

const regionOf = (c: Ctx, tone: number): Region => (hashOf(tone, 20) < 0.8 ? region(c.town) : weigh<Region>({ persia: 2, maghreb: 2, levant: 1 }, hashOf(tone, 21)))
/** 沙盘上的层数：希贾兹的楼有的再加一层 */
const floorsOf = (c: Ctx, { b, floors, tone }: Site) => Math.max(1, floors) + (floors > 1 && b.kind !== 'large' && hashOf(tone, 22) > 0.4 && regionOf(c, tone) === 'hijaz' ? 1 : 0)
/** 错落的平顶：一头比另一头高一层。高的一头几层；不错落时为 0 */
function raised({ b, f, floors, tone }: Site): number {
  if ((f.b >= 4 && f.a >= 5) || b.poly.length !== 4 || f.a <= 2.9 || f.b <= 1.7 || hashOf(tone, 71) >= 0.4) return 0
  return Math.max(1, floors) + (floors > 1 && hashOf(tone, 74) < 0.6 ? 0 : 1)
}
const topOf = (c: Ctx, s: Site) => s.g1 + floorsOf(c, s) * c.kit.storey + (s.b.kind === 'large' ? 0.6 : 0) + knee(s.tone) * 0.7
/** 主体的墙顶（TownKit.eave） */
export const eave = (c: Ctx, s: Site) => topOf(c, { ...s, floors: raised(s) || s.floors })

export function house(c: Ctx, s: Site, whole = true) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g0, g1, base, tone, t2, t3, t4, use } = s
  const large = b.kind === 'large'
  const h = (k: number) => hashOf(tone, k)
  const R = regionOf(c, tone)
  const trade = use.trade
  // 错落的平顶：一头高一层，朝露台的一面开窗
  const up = whole ? raised(s) : 0
  if (up) {
    const near = h(72) > 0.5
    const t = 0.42 + h(73) * 0.2
    const parts = split(b.poly, fac, f.u, near ? t : 1 - t)
    if (parts) {
      const [hi, lo] = near ? parts : [parts[1], parts[0]]
      if (hi.fac.door >= 0) lo.fac.door = -1
      house(c, partOf(s, opened(hi, near ? f.u : [-f.u[0], -f.u[1]]), up), false)
      house(c, partOf(s, lo, up - 1), false)
      return
    }
  }
  const floors = floorsOf(c, s)
  const adobe = R === 'persia' ? t2 < 0.82 : R === 'maghreb' ? t2 < 0.3 : R === 'hijaz' ? false : t2 < 0.12
  const stone = R === 'levant' && !adobe && h(23) < 0.72
  const wm = adobe ? MAT.adobe : stone ? MAT.stone : MAT.plaster
  const wallCol = adobe ? pick(EARTH, t3) : stone ? pick(LIMESTONE, t3) : R === 'maghreb' || R === 'hijaz' ? (h(24) > 0.82 ? pick(TINT, t3) : shade(LIME, 0.93 + t3 * 0.07)) : pick(WALL, t3)
  const top = topOf(c, s)
  w.c = wallCol
  w.face = wm | WIN
  walls(w, b.poly, base, top, fac)
  w.gableFace = wm
  const quad = b.poly.length === 4
  const flatSite = g1 - g0 < 0.9

  // —— 屋顶 ——
  const yard = quad && f.b >= 4 && f.a >= 5
  if (R === 'levant' && !yard && h(25) < 0.5) {
    // 缓坡的陶瓦四坡
    w.roofFace = MAT.tile
    w.roofTh = 0.2
    if (h(26) > 0.35) hip(w, f, top, 0.45, 0.4, pick(ROOF.clay, tone))
    else gable(w, f, top, 0.45, 0.4, pick(ROOF.clay, tone), wallCol, 'straight', 0.6, false, sagOf(s))
  } else if (R === 'persia' && !yard && f.b < 3.6 && floors === 1 && h(25) < 0.42) {
    // 筒拱顶：沿长向一条或并排两条
    w.roofFace = MAT.plain
    w.roofTh = 0.16
    const n = f.b > 2.4 ? 2 : 1
    for (let i = 0; i < n; i++) {
      const q = n === 1 ? f : sub(f, 0, (i - 0.5) * f.b, f.a, f.b / 2)
      gable(w, q, top, 0.85, 0.02, shade(wallCol, 0.97), wallCol, 'barrel', 0)
    }
  } else {
    const court: Frame | null = yard ? sub(f, f.a * (tone - 0.5) * 0.2, 0, f.a * 0.46, f.b * 0.46) : null
    const par = R === 'hijaz' ? 1 : 0.55 + t4 * 0.35
    flatWithCourt(c, f, top, g1 + 0.05, wallCol, wm, par, court, floors > 1 || large)
    if (R === 'hijaz' || (large && h(27) > 0.5)) {
      w.c = wallCol
      w.face = wm
      crenels(w, f, top + par, 0.25, 0.42, 1.15)
    }
    if (court) atrium(new Yard(w, court, g1 + 0.05, tone))
    roofscape(c, s, R, top, wallCol, wm, court)
    // 马格里布的大宅：院子四周一圈绿瓦的披檐
    if (court && R === 'maghreb' && (large || h(28) > 0.5)) {
      w.roofFace = MAT.tileEast
      w.roofTh = 0.1
      for (const [q, k] of [[court, 1], [court, -1], [turned(court), 1], [turned(court), -1]] as const) {
        const e: Frame = { c: at(q, 0, q.b * k - 0.3 * k), u: [q.u[0] * -k, q.u[1] * -k], v: [q.v[0] * -k, q.v[1] * -k], a: q.a, b: 0.3 }
        leanTo(w, e, top + 0.05, top - 0.25, 0.1, ROOF.greenTile, 0)
      }
    }
  }

  // —— 临街的构件 ——
  if (fac.door < 0) return
  const e = edgeFrame(b.poly, fac.door)
  const shop = trade === 'bazaari' || trade === 'coppersmith' || trade === 'baker' || trade === 'tajir' || use.ward === 'market'
  if (shop && flatSite && h(29) > 0.2) awning(w, e, -e.a + 0.25, e.a - 0.25, 0.95, g0 + 2.85, CLOTH[Math.floor(h(30) * CLOTH.length)], h(31) > 0.45 ? 0.3 : 0)
  if (floors > 1 && e.a > 1.6) {
    // 木格挑楼：希贾兹的高楼一组两三座、贯通两层
    const n = R === 'hijaz' ? (e.a > 3.4 ? 2 : 1) : h(32) < (R === 'persia' ? 0.12 : 0.34) ? 1 : 0
    const wood = pick(LATTICE, h(33))
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? 0 : e.a * (i ? 0.5 : -0.5)
      const hw = Math.min(1.15, e.a * (n === 1 ? 0.45 : 0.32))
      const y0 = g1 + storey + 0.45
      const y1 = R === 'hijaz' ? g1 + storey * floors - 0.35 : g1 + storey * 2 - 0.4
      oriel(w, e, x, hw, 0.85, y0, y1, { wall: wood, face: MAT.board, pane: shade(wood, 1.15), roof: shade(wood, 0.9), top: 'flat', corbel: true })
    }
    if (n === 0 && flatSite && e.a > 3 && h(34) > 0.85) outerStair(w, e, -e.a + 0.3, -0.6, 0.85, g0, g1 + storey * 0.95, shade(wallCol, 0.93), wm)
  }
  if (trade === 'potter' || trade === 'baker') {
    // 窑：屋角一座下大上小的圆窑
    const p = at(f, f.a * 0.6, -f.b * 0.45)
    w.c = shade(pick(EARTH, t3), 0.8)
    w.face = MAT.adobe
    lathe(w, p, top - 0.2, [[0.75, 0], [0.7, 0.8], [0.42, 1.5], [0.3, 1.9], [0.22, 1.9], [0.2, 1.4]], 10)
  } else if (trade === 'coppersmith') stack(w, at(f, f.a * 0.6, -f.b * 0.4), f, 0.4, top - 0.2, top + 2.3, shade(wallCol, 0.8), wm)
}

/** 平屋顶上的东西：小穹顶、风塔、楼梯间、凉棚、晾着的布 */
function roofscape(c: Ctx, s: Site, R: Region, top: number, wallCol: RGB, wm: number, court: Frame | null) {
  const { w } = c
  const { f, tone, t4, b, use } = s
  if (f.b < 1.7 || f.a < 2) return
  const h = (k: number) => hashOf(tone, k)
  const large = b.kind === 'large'
  const sa = h(5) > 0.5 ? 1 : -1
  const sb = h(6) > 0.5 ? 1 : -1
  const plaster = shade(wallCol, 1.02)
  // 小穹顶：波斯最多，一排两三个
  if (!court && h(40) < (R === 'persia' ? 0.62 : R === 'levant' ? 0.36 : 0.08)) {
    const r = Math.min(f.b - 0.5, 1.9)
    const n = Math.max(1, Math.min(3, Math.floor((f.a - 0.3) / (r + 0.15))))
    for (let i = 0; i < n; i++) {
      const p = at(f, n === 1 ? 0 : (i - (n - 1) / 2) * (2 * r + 0.3), 0)
      w.face = MAT.plain
      dome(w, p, r, top + 0.02, plaster, 10, 3, 0.62)
      w.c = shade(plaster, 0.7)
      w.face = MAT.plain
      prism(w, rectOf({ ...f, c: p, a: 0.15, b: 0.15 }), top + r * 0.56, top + r * 0.62 + 0.28)
    }
    return
  }
  // 楼梯间：角上的一间小屋，有的顶上是个小穹顶
  const stair = t4 > 0.4 && f.b > 2.4 && f.a > 2.9
  if (stair) {
    const hf = sub(f, sa * (f.a - 1.25), sb * (f.b - 1.15), 0.95, 0.85)
    w.c = wallCol
    w.face = wm
    walls(w, rectOf(hf), top, top + 2.1)
    w.c = shade(wallCol, 0.93)
    w.face = MAT.flatRoof
    cap(w, rectOf(hf), top + 2.1)
    if (h(41) > 0.7) {
      w.face = MAT.plain
      dome(w, hf.c, 0.78, top + 2.1, plaster, 8, 3, 0.8)
    }
  }
  // 风塔：高耸的方塔，塔头四面竖向的风口
  if (R === 'persia' && f.b > 2 && (large ? h(42) < 0.75 : h(42) < 0.26)) {
    const r = large ? 0.95 : 0.7
    const q: Frame = sub(f, -sa * (f.a - r - 0.35), -sb * (f.b - r - 0.35), r, r)
    const y1 = top + (large ? 5.2 : 3.4) + h(43) * 1.4
    w.c = wallCol
    w.face = wm
    walls(w, rectOf(q), top - 0.1, y1 - 2.2)
    w.face = wm | WIN
    w.style = STYLE.vents
    walls(w, rectOf(q, 0.08), y1 - 2.2, y1)
    w.style = 0
    w.c = plaster
    w.face = MAT.plain
    block(w, rectOf(q, 0.2), y1, y1 + 0.16)
    return
  }
  // 凉棚：四根柱子托着的席或布
  if (!court && f.a > 2.6 && h(44) < 0.34) {
    const q = sub(f, -sa * f.a * 0.35, 0, f.a * 0.45, f.b * 0.6)
    w.c = TIMBER
    w.face = MAT.plain
    for (const p of rectOf(q, -0.08)) tube(w, p, 0.05, 0.05, top, top + 2.15, 5)
    const straw = h(45) > 0.5
    w.c = straw ? hex('#b39a63') : CLOTH[Math.floor(h(46) * CLOTH.length)]
    w.face = straw ? MAT.straw : MAT.cloth
    block(w, rectOf(q, 0.15), top + 2.12, top + 2.2)
    return
  }
  // 晾着的布：染匠、织工，或寻常人家的衣物
  const dyer = use.trade === 'weaver' || use.trade === 'tanner'
  if (!court && f.a > 2.2 && (dyer || h(47) < 0.16)) drying(w, sub(f, 0, sb * -0.3, f.a * 0.62, 0), top, 1.9, CLOTH, h(48))
}
