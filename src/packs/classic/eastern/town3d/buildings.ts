/**
 * 东方（中式）建筑：硬山的民居与歇山的大宅、殿堂（台基、朱柱槅扇、斗拱、翼角起翘的庑殿与歇山、重檐）、
 * 宫城的大殿（多层白石台基、两侧朵殿与廊庑）、廊、门、影壁、城楼式的市楼与角楼、楼阁式塔与亭。
 * 生成器的平面是示意性的（正殿可以长达两百米）：过长的殿按"当中正殿、两侧朵殿、其间廊庑"分段，各段各有合乎比例的屋顶。
 * 纯函数，在 Worker 中运行。
 */
import { clamp } from '../../../../gen/util'
import { centroid } from '../../../../settlement/geom'
import { MAT, STYLE, WIN, annulus, at, block, cap, circle, crenels, gable, hip, irimoya, lathe, parapet, prism, rectOf, ridgeBar, shade, skirt, sub, taper, tent, tube, turned, walls, type Frame, type RGB, type WallFac } from '../../../../render/town3d/mesh'
import { house, region } from './houses'
import { finial, hashOf, peristyle, terrace, type Site } from '../../../../render/town3d/kit'
import { type Group } from '../../../../render/town3d/groups'
import { GILT, GREY_BRICK, LACQUER, MARBLE, PALACE_RED, ROOF, STONE_EAST, hex, pick, type Ctx } from '../../../../render/town3d/shared'

/** 一般厅堂的木色（门窗、柱） */
const WOOD = hex('#5e4334')
/** 寺观的黄墙 */
const OCHRE = hex('#cfa866')

export function eastern(c: Ctx, s: Site, _g: Group | null) {
  // 部件名：族.角色（palace.gate、temple.gallery……），宫城里的一律黄琉璃、朱墙
  const [family, role] = (s.b.part ?? '').split('.')
  const palace = family === 'palace'
  switch (s.b.kind) {
    case 'house':
    case 'large':
      return house(c, s)
    case 'pagoda':
      return pagodaKind(c, s, role, palace)
    case 'tower':
      return gateTower(c, s, false, 9)
    case 'keep':
      return palaceHall(c, s, family !== 'yamen' ? ROOF.glazeYellow : c.capital ? ROOF.glazeGreen : pick(ROOF.grey, s.tone))
    case 'temple':
      return role === 'library' ? library(c, s) : temple(c, s, palace, role === 'main')
    case 'hall':
      return hallKind(c, s, palace, role, family)
    default:
      return civic(c, s, palace, role)
  }
}

// —————————————————————— 殿堂的通用做法 ——————————————————————

export interface HallOpt {
  /** 檐柱一线的框 */
  f: Frame
  /** 台面高度 */
  y0: number
  /** 柱与墙的颜色、屋面色与材质 */
  col: RGB
  roof: RGB
  roofFace: number
  form: 'hip' | 'irimoya' | 'gable'
  /** 檐柱高、屋面坡度、出檐 */
  wallH: number
  k: number
  over: number
  /** 斗拱层高（0 为不设） */
  dg: number
  /** 翼角起翘（米）、屋角的脊宽（0 不做） */
  upturn: number
  ribs: number
  /** 重檐 */
  double?: boolean
  /** 前廊进深：外圈是真柱子，墙退进去 */
  porch?: number
  /** 四面墙（长、短、长、短）是否开槅扇 */
  open?: boolean[]
  /** 山花与山墙的颜色 */
  gableCol?: RGB
  /** 不开槅扇的几面墙的颜色（寺观的黄墙、红墙）；不给时同柱色 */
  wallCol?: RGB
}

/** 一座殿：墙（或柱廊加退进的墙）、斗拱、屋顶；返回脊高 */
export function hallEA(c: Ctx, o: HallOpt): number {
  const { w } = c
  const { f, y0 } = o
  const eaveY = y0 + o.wallH
  const dgO = o.dg > 0 ? 0.32 : 0.12
  const fr: Frame = { ...f, a: f.a + dgO, b: f.b + dgO }
  const open = o.open ?? [true, false, true, false]
  const porch = Math.min(o.porch ?? 0, f.b * 0.4)
  const din = o.double ? Math.max(porch, Math.min(f.b * 0.3, 3.2)) : porch
  const cell: Frame = din > 0 ? { ...f, a: f.a - din, b: f.b - din } : f
  const wallF = porch > 0 ? cell : f
  w.soffit = MAT.rafter
  w.roofFace = o.roofFace
  w.roofTh = 0.34
  w.gableFace = MAT.plaster
  const opt = { upturn: o.upturn, ribs: o.ribs }
  const solid = o.wallCol
  const lattice: WallFac = { win: open, door: -1, alt: solid && ((i) => (open[i] ? null : { face: MAT.plaster, style: 0, c: solid })) }
  const blind: WallFac = { win: [false, false, false, false], door: -1 }
  const body = (fw: Frame, ya: number, yb: number, fac: WallFac) => {
    w.c = o.col
    w.face = MAT.hall | WIN
    w.style = STYLE.lattice
    walls(w, rectOf(fw), ya, yb, fac)
    w.style = 0
  }
  /** 斗拱层：自 ya 到 yb 的一圈，底下封一圈朝下的面 */
  const dougong = (fo: Frame, fi: Frame, ya: number, yb: number) => {
    if (yb - ya < 0.2) return
    w.c = o.col
    w.face = MAT.dougong
    w.style = clamp(Math.round((yb - ya) / 0.15), 1, 15)
    walls(w, rectOf(fo), ya, yb)
    w.style = 0
    w.c = shade(o.col, 0.45)
    w.face = MAT.plain
    annulus(w, rectOf(fo), rectOf(fi), ya, false)
  }
  body(wallF, y0, eaveY + 0.02, lattice)
  if (porch > 0) {
    // 柱廊：檐柱一圈，廊顶封平
    const r = clamp(o.wallH * 0.055, 0.2, 0.42)
    w.c = o.col
    w.face = MAT.plain
    const cf: Frame = { ...f, a: f.a - r, b: f.b - r }
    peristyle(w, cf, Math.max(1, Math.round((f.a * 2) / 4.2)), Math.max(1, Math.round((f.b * 2) / 4.2)), y0, eaveY, r)
    // 额枋：柱顶一圈横枋
    w.c = o.col
    w.face = MAT.hall
    w.style = STYLE.lattice
    walls(w, rectOf(f), eaveY - 0.5, eaveY, blind)
    w.style = 0
    w.c = shade(o.col, 0.5)
    w.face = MAT.plain
    annulus(w, rectOf(f), rectOf(cell), eaveY - 0.5, false)
  }
  const dgTop = eaveY + o.dg
  dougong(fr, porch > 0 ? f : wallF, eaveY, dgTop)
  let roofY = dgTop
  let rf = fr
  if (o.double) {
    // 重檐：下檐一圈披檐搭在殿身上，殿身升起再出上檐
    const yIn = dgTop + (din + dgO) * 0.42 + 0.25
    const up = Math.max(1.2, o.wallH * 0.3)
    skirt(w, fr, dgTop, o.over, din + dgO, yIn, o.roof, 'curved', opt)
    body(cell, yIn - 0.1, yIn + up, blind)
    rf = { ...cell, a: cell.a + dgO, b: cell.b + dgO }
    roofY = yIn + up + o.dg * 0.85
    dougong(rf, cell, yIn + up, roofY)
  }
  const gc = o.gableCol ?? o.col
  const ridgeCol = shade(o.roof, 0.78)
  const rh = clamp(rf.b * 0.07, 0.28, 0.8)
  if (o.form === 'gable') {
    const r = gable(w, rf, roofY, o.k, o.over, o.roof, gc, 'curved', 0.45)
    ridgeBar(w, rf, rf.a + o.over * 0.3, r.yr, rh * 0.8, ridgeCol)
    return r.yr
  }
  const r = o.form === 'hip' ? hip(w, rf, roofY, o.k, o.over, o.roof, 'curved', opt) : irimoya(w, rf, roofY, o.k, o.over, o.roof, gc, 'curved', opt)
  if (r.r > 0.4) ridgeBar(w, rf, r.r + (o.form === 'hip' ? 0.2 : 0), r.yr, rh, ridgeCol)
  else finial(w, rf.c, r.yr - 0.1, rh * 0.9, rh * 3, GILT)
  return r.yr
}

/** 矮台基：殿堂脚下的一方石台 */
export function podium(c: Ctx, f: Frame, d: number, base: number, y: number, col: RGB = STONE_EAST) {
  const { w } = c
  w.c = col
  w.face = MAT.stone
  prism(w, rectOf(f, d), base, y)
}

// —————————————————————— 寺观的殿、祠庙 ——————————————————————

/**
 * 寺观的墙色随一地的做法，全城一致：江南、徽州的佛寺黄墙，闽地、岭南红砖，其余朱墙。
 */
const templeWall = (c: Ctx): RGB => {
  const r = region(c.town)
  return r === 'jiangnan' || r === 'hui' ? OCHRE : LACQUER
}

/** 山门、院门：砖墙上三道（小的一道）券门，歇山顶；墙色随寺观 */
function gateHall(c: Ctx, s: Site, col: RGB, roof: RGB) {
  const { w } = c
  const { f, g1, base } = s
  const y0 = g1 + 0.35
  podium(c, f, 0.45, base, y0)
  const top = y0 + clamp(3 + f.b * 0.3, 3.3, 4.6)
  w.c = col
  w.face = MAT.plaster | WIN
  w.style = STYLE.arcade
  walls(w, rectOf(f), y0, top, { win: [true, false, true, false], door: -1 })
  w.style = 0
  // 檐下一道朱漆的额枋与斗拱
  w.c = LACQUER
  w.face = MAT.dougong
  w.style = 3
  walls(w, rectOf(f, 0.22), top, top + 0.45)
  w.style = 0
  w.roofFace = MAT.tileEast
  w.roofTh = 0.28
  w.soffit = MAT.rafter
  w.gableFace = MAT.plaster
  const up = clamp(f.b * 0.12, 0.25, 0.6)
  if (f.b < 1.8) {
    const r = gable(w, f, top + 0.45, 0.6, 0.8, roof, col, 'curved', 0.45)
    ridgeBar(w, f, f.a + 0.25, r.yr, 0.3, shade(roof, 0.78))
    return
  }
  const r = irimoya(w, f, top + 0.45, 0.62, 1.2, roof, LACQUER, 'curved', { upturn: up, ribs: 0.13 })
  ridgeBar(w, f, r.r, r.yr, 0.36, shade(roof, 0.78))
}

/** 藏经阁：两层的楼，下层一圈腰檐，上层退进，四周平坐栏杆，歇山顶 */
function library(c: Ctx, s: Site) {
  const { w } = c
  const { f, g1, base, tone } = s
  const roof = pick(ROOF.grey, tone)
  const col = LACQUER
  const wallCol = templeWall(c)
  const y0 = g1 + 0.7
  podium(c, f, 0.8, base, y0)
  const step = Math.min(1.1, f.b * 0.2)
  const y1 = y0 + 3.9
  w.c = col
  w.face = MAT.hall | WIN
  w.style = STYLE.lattice
  walls(w, rectOf(f), y0, y1, { win: [true, false, true, false], door: -1, alt: (i) => (i % 2 ? { face: MAT.plaster, style: 0, c: wallCol } : null) })
  w.style = 0
  w.roofFace = MAT.tileEast
  w.roofTh = 0.26
  w.soffit = MAT.rafter
  skirt(w, f, y1, 1.2, step, y1 + 0.75, roof, 'curved', { upturn: 0.4, ribs: 0.13 })
  const t: Frame = { ...f, a: f.a - step, b: f.b - step }
  w.c = shade(LACQUER, 0.95)
  w.face = MAT.lattice
  const r = rectOf(t, 0.45)
  walls(w, r, y1 + 0.5, y1 + 1.5)
  walls(w, [...r].reverse(), y1 + 0.5, y1 + 1.5)
  hallEA(c, { f: t, y0: y1 + 0.6, col, wallCol, roof, roofFace: MAT.tileEast, form: 'irimoya', wallH: 3.3, k: 0.64, over: 1.5, dg: 0.55, upturn: 0.5, ribs: 0.15 })
}

function temple(c: Ctx, s: Site, palace: boolean, main: boolean) {
  const { w } = c
  const { f, g1, base, tone } = s
  if (Math.max(f.a, f.b) < 2.6) return miniShrine(c, s)
  const big = f.b >= 5.5
  // 屋面依等级：黄琉璃限于宫城，都城敕建大寺的正殿用绿琉璃，其余寺观祠庙一律青瓦
  const roof = palace ? ROOF.glazeYellow : c.capital && main && big ? ROOF.glazeGreen : pick(ROOF.grey, tone)
  const ph = clamp(0.4 + f.b * 0.1, 0.5, 1.9)
  const y0 = g1 + ph
  if (big) terrace(w, f, 1.2 + f.b * 0.08, base, y0, g1, { rails: true, stairs: Math.min(f.a * 0.3, 4.5) })
  else {
    podium(c, f, 0.7, base, y0)
  }
  hallEA(c, {
    f,
    y0,
    col: palace ? PALACE_RED : LACQUER,
    wallCol: palace ? PALACE_RED : templeWall(c),
    roof,
    roofFace: MAT.tileEast,
    form: f.a > f.b * 2.4 && big ? 'hip' : f.b < 3 ? 'gable' : 'irimoya',
    wallH: clamp(3.3 + f.b * 0.3, 3.5, 7),
    k: 0.64,
    over: clamp(0.9 + f.b * 0.14, 1.1, 2.8),
    dg: big ? 1.05 : f.b >= 3 ? 0.6 : 0,
    upturn: clamp(f.b * 0.09, 0.3, 0.9),
    ribs: f.b >= 3 ? clamp(f.b * 0.03, 0.13, 0.26) : 0,
    double: f.b >= (main ? 6 : 8.5),
    porch: f.b >= 6.5 ? 2.4 : 0,
    gableCol: palace ? PALACE_RED : LACQUER,
  })
}

/** 土地庙、祠：一间小屋，砖墙朱门，小两坡顶 */
function miniShrine(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  podium(c, f, 0.25, base, g1 + 0.25)
  const top = g1 + 0.25 + 1.9 + f.b * 0.3
  w.c = pick(GREY_BRICK, tone)
  w.face = MAT.brick | WIN
  const front = (i: number) => (i === 0 ? { face: MAT.hall | WIN, style: STYLE.lattice, c: LACQUER } : null)
  walls(w, b.poly, g1 + 0.2, top, { win: [true, false, false, false], door: -1, alt: front })
  w.roofFace = MAT.tileEast
  w.roofTh = 0.2
  w.gableFace = MAT.brick
  w.soffit = MAT.rafter
  gable(w, f, top, 0.62, 0.45, pick(ROOF.grey, tone), pick(GREY_BRICK, tone), 'curved', 0.4)
}

// —————————————————————— 厅、廊、门、影壁 ——————————————————————

function hallKind(c: Ctx, s: Site, palace: boolean, role: string | undefined, family: string) {
  const { f, g1, base, tone } = s
  if (role === 'screen' || f.b < 1.15) return screenWall(c, s, palace)
  if (role === 'gate' && family !== 'yamen') return gateHall(c, s, palace ? PALACE_RED : templeWall(c), palace ? ROOF.glazeYellow : pick(ROOF.grey, tone))
  if (role === 'gallery' || (f.b < 2.5 && f.a > f.b * 2.6)) return gallery(c, f, base, g1, palace, tone)
  const roof = palace ? ROOF.glazeYellow : pick(ROOF.grey, tone)
  const col = palace ? PALACE_RED : family || hashOf(tone, 3) > 0.5 ? LACQUER : shade(WOOD, 1.15)
  const ph = clamp(0.3 + f.b * 0.05, 0.35, 0.9)
  podium(c, f, 0.5, base, g1 + ph)
  hallEA(c, {
    f,
    y0: g1 + ph,
    col,
    wallCol: family === 'temple' || family === 'sect' ? templeWall(c) : undefined,
    roof,
    roofFace: MAT.tileEast,
    form: f.b < 2.8 ? 'gable' : 'irimoya',
    wallH: clamp(3 + f.b * 0.25, 3.1, 5.6),
    k: 0.62,
    over: clamp(0.8 + f.b * 0.12, 0.9, 2),
    dg: f.b >= 4.5 ? 0.6 : 0,
    upturn: clamp(f.b * 0.08, 0.25, 0.6),
    ribs: f.b >= 3.4 ? 0.14 : 0,
    gableCol: palace ? PALACE_RED : col,
  })
}

/** 廊：两面敞开的柱廊，卷棚的小两坡顶 */
function gallery(c: Ctx, f: Frame, base: number, g1: number, palace: boolean, tone: number) {
  const { w } = c
  const col = palace ? PALACE_RED : LACQUER
  const roof = palace ? ROOF.glazeYellow : pick(ROOF.grey, tone)
  podium(c, f, 0.3, base, g1 + 0.3)
  const top = g1 + 0.3 + 3
  w.c = col
  w.face = MAT.hall | WIN
  w.style = STYLE.arcade
  walls(w, rectOf(f), g1 + 0.3, top, { win: [true, false, true, false], door: -1 })
  w.style = 0
  w.roofFace = MAT.tileEast
  w.roofTh = 0.26
  w.gableFace = MAT.plaster
  w.soffit = MAT.rafter
  gable(w, f, top, 0.55, 0.7, roof, col, 'curved', 0.4)
}

/** 影壁、照壁：一堵带瓦顶的墙 */
function screenWall(c: Ctx, s: Site, palace: boolean) {
  const { w } = c
  const { f, g1, base, tone } = s
  const top = g1 + 3.4
  w.c = palace ? PALACE_RED : pick(GREY_BRICK, tone)
  w.face = palace ? MAT.plaster : MAT.brick
  podium(c, f, 0.15, base, g1 + 0.4)
  w.c = palace ? PALACE_RED : pick(GREY_BRICK, tone)
  w.face = palace ? MAT.plaster : MAT.brick
  walls(w, rectOf(f), g1 + 0.4, top)
  w.roofFace = MAT.tileEast
  w.roofTh = 0.16
  w.gableFace = w.face
  w.soffit = MAT.plain
  gable(w, f, top, 0.7, 0.35, palace ? ROOF.glazeYellow : pick(ROOF.grey, tone), w.c, 'curved', 0.4)
}

// —————————————————————— 宫城的大殿 ——————————————————————

/**
 * 宫城中轴上的殿与门（生成器给的是一条长矩形）：进深大的是正殿——多层白石台基上的重檐庑殿；
 * 面宽远大于进深时两侧分出朵殿、廊庑与尽端的阁，进深小的是门殿与两侧的廊
 */
function palaceHall(c: Ctx, s: Site, roof: RGB) {
  const { w } = c
  const { f, g1, base } = s
  const A = f.a
  const B = f.b
  if (B < 5.2) {
    // 门殿：当中一座歇山的门，两侧是廊
    const ha = Math.min(A, Math.max(B * 2.8, 8))
    podium(c, f, 0.6, base, g1 + 0.9)
    hallEA(c, { f: sub(f, 0, 0, ha, B), y0: g1 + 0.9, col: PALACE_RED, roof, roofFace: MAT.tileEast, form: 'irimoya', wallH: 4.6, k: 0.64, over: 1.5, dg: 0.75, upturn: 0.5, ribs: 0.16 })
    const R = A - ha
    if (R > 3) for (const sd of [-1, 1]) flank(c, sub(f, sd * (ha + R / 2), 0, R / 2, Math.min(B * 0.8, 2.6)), g1 + 0.9, roof)
    return
  }
  // 台基：一至三层，逐层收进
  const tiers = B >= 12 ? 3 : B >= 7.5 ? 2 : 1
  const m = clamp(B * 0.3, 2, 8)
  const th = B >= 12 ? 1.35 : 1.1
  const hb = B - m
  const ha = Math.min(A - m, hb * 2.5)
  for (let i = 0; i < tiers; i++) {
    const d = m - (m * (i + 0.15)) / tiers
    // 只有最下一层铺满整个平面；上两层只托着正殿
    const tf = i === 0 ? { ...f, a: A - m, b: hb } : sub(f, 0, 0, ha + m * 0.6, hb)
    terrace(w, tf, d, i === 0 ? base : g1 + th * i - 0.05, g1 + th * (i + 1), g1 + th * i, { rails: true, stairs: Math.min(ha * 0.3, 7), sides: i > 0 || A - m < ha * 1.3 })
  }
  const y0 = g1 + th * tiers
  hallEA(c, {
    f: sub(f, 0, 0, ha, hb),
    y0,
    col: PALACE_RED,
    roof,
    roofFace: MAT.tileEast,
    form: hb >= 6.5 ? 'hip' : 'irimoya',
    wallH: clamp(3.8 + hb * 0.36, 4.4, 8.4),
    k: 0.64,
    over: clamp(1.2 + hb * 0.13, 1.6, 3.2),
    dg: clamp(0.6 + hb * 0.07, 0.75, 1.5),
    upturn: clamp(hb * 0.09, 0.45, 1.1),
    ribs: clamp(hb * 0.028, 0.16, 0.3),
    double: hb >= 6.5,
    porch: hb >= 6.5 ? Math.min(3, hb * 0.26) : 0,
  })
  // 两侧：朵殿、廊庑、尽端的阁（都坐在最下一层台基上）
  const R = A - m - ha
  if (R < 5) return
  const yl = g1 + th
  const wb = Math.max(3.2, hb * 0.62)
  const wa = Math.min((R - 2.5) / 2, wb * 1.7)
  for (const sd of [-1, 1]) {
    const x0 = ha + 2.5
    if (wa < 3) {
      flank(c, sub(f, sd * (ha + R / 2), 0, R / 2, Math.min(2.6, hb * 0.4)), yl, roof)
      continue
    }
    const wing = (x: number, a: number, bb: number) =>
      hallEA(c, { f: sub(f, sd * x, 0, a, bb), y0: yl + 0.45, col: PALACE_RED, roof, roofFace: MAT.tileEast, form: 'irimoya', wallH: clamp(3.4 + bb * 0.3, 3.8, 6), k: 0.64, over: clamp(1 + bb * 0.12, 1.3, 2.2), dg: 0.75, upturn: 0.5, ribs: 0.16 })
    podium(c, sub(f, sd * (x0 + wa), 0, wa, wb), 0.5, yl - 0.1, yl + 0.45)
    wing(x0 + wa, wa, wb)
    const rest = R - 2.5 - wa * 2
    if (rest > 6) {
      // 尽端的阁与连接的廊
      const ea = Math.min(wb * 1.1, rest * 0.3)
      const gl = rest - ea * 2
      if (gl > 2) flank(c, sub(f, sd * (x0 + wa * 2 + gl / 2), 0, gl / 2 + 0.3, Math.min(2.6, wb * 0.5)), yl, roof)
      podium(c, sub(f, sd * (A - m - ea), 0, ea, wb * 0.9), 0.5, yl - 0.1, yl + 0.45)
      wing(A - m - ea, ea, wb * 0.9)
    } else if (rest > 1) flank(c, sub(f, sd * (x0 + wa * 2 + rest / 2), 0, rest / 2 + 0.3, Math.min(2.6, wb * 0.5)), yl, roof)
  }
}

/** 殿侧的廊庑：朱柱的敞廊，黄瓦的小两坡顶 */
function flank(c: Ctx, f: Frame, y0: number, roof: RGB) {
  const { w } = c
  const top = y0 + 3.6
  w.c = PALACE_RED
  w.face = MAT.hall | WIN
  w.style = STYLE.arcade
  walls(w, rectOf(f), y0 - 0.1, top, { win: [true, false, true, false], door: -1 })
  w.style = 0
  w.roofFace = MAT.tileEast
  w.roofTh = 0.28
  w.gableFace = MAT.plaster
  w.soffit = MAT.rafter
  gable(w, f, top, 0.58, 0.9, roof, PALACE_RED, 'curved', 0.3)
}

// —————————————————————— 城台上的楼（市楼、鼓楼、宫门、角楼） ——————————————————————

/** 砖砌的城台（四面收分，正中开券门）上一座重檐歇山的楼 */
function gateTower(c: Ctx, s: Site, palace: boolean, baseH: number) {
  const { w } = c
  const { f, g1, base, tone } = s
  const wallCol = palace ? PALACE_RED : pick(GREY_BRICK, tone)
  const yb = g1 + baseH
  const batter = Math.min(0.9, Math.min(f.a, f.b) * 0.12)
  const top = rectOf(f, -batter)
  w.c = wallCol
  w.face = (palace ? MAT.plaster : MAT.brick) | WIN
  w.style = STYLE.portal
  taper(w, rectOf(f), top, base, yb)
  w.style = 0
  w.c = STONE_EAST
  w.face = MAT.stone
  cap(w, top, yb)
  w.c = wallCol
  w.face = palace ? MAT.plaster : MAT.brick
  w.gableFace = w.face
  const tf: Frame = { ...f, a: f.a - batter, b: f.b - batter }
  parapet(w, top, yb, 0.5, 0.3)
  if (!palace) crenels(w, tf, yb + 0.5, 0.3, 0.6, 1.6)
  const d = Math.min(2.2, Math.min(f.a, f.b) * 0.24)
  const hf: Frame = { ...tf, a: tf.a - d, b: tf.b - d }
  hallEA(c, {
    f: hf,
    y0: yb,
    col: palace ? PALACE_RED : LACQUER,
    roof: palace ? ROOF.glazeYellow : pick(ROOF.grey, tone),
    roofFace: MAT.tileEast,
    form: 'irimoya',
    wallH: clamp(3.2 + hf.b * 0.25, 3.4, 5.5),
    k: 0.64,
    over: clamp(0.9 + hf.b * 0.14, 1.2, 2.4),
    dg: hf.b >= 3 ? 0.7 : 0,
    upturn: clamp(hf.b * 0.1, 0.35, 0.8),
    ribs: 0.15,
    double: hf.b >= 3.2,
    open: [true, true, true, true],
  })
}

function civic(c: Ctx, s: Site, palace: boolean, role: string | undefined) {
  const { w } = c
  const { storey } = c.kit
  const { f, g1, base, tone } = s
  // 碑、榜（村口的告示、碑刻）
  if (Math.max(f.a, f.b) < 1.5) {
    w.c = STONE_EAST
    w.face = MAT.stone
    prism(w, rectOf(f, 0.12), base, g1 + 0.35)
    prism(w, rectOf({ ...f, b: Math.min(f.b, 0.14) }), g1 + 0.35, g1 + 2.3)
    return
  }
  if (palace) return gateTower(c, s, true, role === 'corner' ? 9.5 : 10.5)
  if (s.use.mark === 'tavern' && f.b > 3) return tavern(c, s)
  // 酒楼、戏台一类：两层的楼，腰檐与歇山顶
  podium(c, f, 0.4, base, g1 + 0.45)
  hallEA(c, {
    f,
    y0: g1 + 0.45,
    col: hashOf(tone, 3) > 0.4 ? LACQUER : shade(WOOD, 1.2),
    roof: pick(ROOF.grey, tone),
    roofFace: MAT.tileEast,
    form: f.b < 2.8 ? 'gable' : 'irimoya',
    wallH: storey,
    k: 0.62,
    over: clamp(0.8 + f.b * 0.1, 0.9, 1.8),
    dg: 0,
    upturn: clamp(f.b * 0.08, 0.25, 0.6),
    ribs: f.b >= 3.2 ? 0.13 : 0,
    double: f.b >= 3.6,
    open: [true, true, true, true],
  })
}

/** 酒楼：三层的楼，层层腰檐与一圈木格栏杆的走廊，歇山顶，檐角挂灯笼 */
function tavern(c: Ctx, s: Site) {
  const { w } = c
  const { f, g1, base, tone } = s
  const roof = pick(ROOF.grey, tone)
  const col = hashOf(tone, 3) > 0.35 ? LACQUER : shade(WOOD, 1.2)
  podium(c, f, 0.4, base, g1 + 0.45)
  const opt = { upturn: 0.35, ribs: 0.12 }
  let y = g1 + 0.45
  const n = f.b > 4 ? 3 : 2
  const step = Math.min(0.9, f.b * 0.16)
  for (let i = 0; i < n - 1; i++) {
    const t: Frame = { ...f, a: f.a - step * i, b: f.b - step * i }
    w.c = col
    w.face = MAT.hall | WIN
    w.style = STYLE.lattice
    walls(w, rectOf(t), y, y + 3.3)
    w.style = 0
    w.roofFace = MAT.tileEast
    w.roofTh = 0.24
    w.soffit = MAT.rafter
    skirt(w, t, y + 3.3, 1.1, step, y + 3.95, roof, 'curved', opt)
    // 灯笼
    for (const p of rectOf(t, 0.75)) {
      w.c = hex('#b8372a')
      w.face = MAT.lamp
      lathe(w, p, y + 2.05, [[0.05, 0], [0.2, 0.1], [0.22, 0.28], [0.05, 0.42]], 8)
    }
    y += 3.95
    // 上一层脚下的走廊栏杆
    w.c = shade(col, 0.95)
    w.face = MAT.lattice
    const r = rectOf({ ...t, a: t.a - step + 0.45, b: t.b - step + 0.45 })
    walls(w, r, y - 0.35, y + 0.55)
    walls(w, [...r].reverse(), y - 0.35, y + 0.55)
  }
  const t: Frame = { ...f, a: f.a - step * (n - 1), b: f.b - step * (n - 1) }
  hallEA(c, { f: t, y0: y - 0.1, col, roof, roofFace: MAT.tileEast, form: 'irimoya', wallH: 3.1, k: 0.64, over: 1.3, dg: 0, upturn: 0.45, ribs: 0.13, open: [true, true, true, true] })
}

/** 戏台：高台上三面敞开的歇山小殿，朱柱、额枋下的挂落，后墙隔出后台；f 的 v 朝观众 */
export function stage(c: Ctx, s: Site, f: Frame) {
  const { w } = c
  const { g1, base, tone } = s
  const y = g1 + 1.5
  w.c = STONE_EAST
  w.face = MAT.stone
  prism(w, rectOf(f), base, y)
  const A = f.a - 0.5
  const B = f.b - 0.4
  const top = y + 4.2
  // 后台：后三分之一是砖墙的屋
  const bk = sub(f, 0, -B * 0.62, A, B * 0.38)
  w.c = LACQUER
  w.face = MAT.hall | WIN
  w.style = STYLE.lattice
  walls(w, rectOf(bk), y, top)
  w.style = 0
  w.c = LACQUER
  w.face = MAT.plain
  for (const x of [-1, -0.42, 0.42, 1]) for (const t of [1, 0.2]) if (t === 1 || Math.abs(x) === 1) tube(w, at(f, x * (A - 0.2), t * (B - 0.2)), 0.2, 0.18, y, top, 8)
  // 额枋一圈与两侧的矮栏
  w.face = MAT.hall
  block(w, rectOf({ ...f, a: A, b: B }), top - 0.55, top)
  w.face = MAT.lattice
  for (const x of [-1, 1]) block(w, rectOf(sub(f, x * (A - 0.2), B * 0.4, 0.04, B * 0.58)), y, y + 0.75)
  const roof = hashOf(tone, 5) > 0.85 ? ROOF.glazeGreen : pick(ROOF.grey, tone)
  w.roofFace = MAT.tileEast
  w.roofTh = 0.28
  w.soffit = MAT.rafter
  w.gableFace = MAT.plaster
  const r = irimoya(w, { ...f, a: Math.max(A, B), b: Math.min(A, B), ...(A < B ? { u: f.v, v: [-f.u[0], -f.u[1]] as [number, number] } : {}) }, top, 0.68, 1.5, roof, LACQUER, 'curved', { upturn: 0.8, ribs: 0.16 })
  ridgeBar(w, A < B ? turned({ ...f, a: A, b: B }) : f, r.r, r.yr, 0.4, shade(roof, 0.78))
  for (const x of [-1, 1]) {
    w.c = hex('#b8372a')
    w.face = MAT.lamp
    lathe(w, at(f, x * A * 0.42, B + 0.35), top - 1.5, [[0.06, 0], [0.26, 0.14], [0.28, 0.36], [0.06, 0.52]], 8)
  }
}

// —————————————————————— 塔、亭 ——————————————————————

function pagodaKind(c: Ctx, s: Site, role: string | undefined, palace: boolean) {
  const { b, f } = s
  const d = Math.min(f.a, f.b) * 2
  const n = b.poly.length >= 8 ? 8 : b.poly.length === 6 ? 6 : 4
  if (d >= 7 && role !== 'pavilion') return pagoda(c, s, n === 8 || s.t2 > 0.45 ? 8 : 4)
  if (role === 'bell' || (d >= 4.2 && d < 5.2 && n === 4)) return gateTower(c, s, palace, 3.4)
  pavilion(c, s, n, palace)
}

/** 楼阁式塔：砖身，逐层收分，层层出檐与平坐，塔刹 */
function pagoda(c: Ctx, s: Site, n: number) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const ct = centroid(b.poly)
  const r0 = Math.min(f.a, f.b) / (n === 8 ? 1 : Math.SQRT1_2)
  const ph = n === 8 ? Math.PI / 8 : Math.atan2(f.u[1] + f.v[1], f.u[0] + f.v[0])
  const tiers = r0 >= 6 ? 9 : 7
  const body = hex('#b3a48b')
  const roof = pick(ROOF.grey, tone)
  w.c = STONE_EAST
  w.face = MAT.stone
  prism(w, circle(ct, r0 * 1.22, n, ph), base, g1 + 1)
  w.soffit = MAT.rafter
  w.roofFace = MAT.tileEast
  w.roofTh = 0.2
  let y = g1 + 1
  for (let i = 0; i < tiers; i++) {
    const r = r0 * 0.82 * (1 - (i / tiers) * 0.42)
    const h = (i === 0 ? 4.6 : 3.3) * (1 - i * 0.03)
    w.c = body
    w.face = MAT.brick | WIN
    w.style = STYLE.slit
    walls(w, circle(ct, r, n, ph), y - 0.05, y + h)
    w.style = 0
    y += h
    // 出檐：檐下一道叠涩，屋面略翘
    const eo = 1.15 + r * 0.12
    const last = i === tiers - 1
    tent(w, ct, n, ph, r + eo, y - 0.12, last ? 0 : r * 0.9, y + (last ? r * 1.25 : 0.55), roof, 'curved', { upturn: 0.22, ribs: last ? 0.12 : 0 })
    if (!last) {
      // 平坐：上一层脚下的一圈台
      w.c = shade(body, 0.85)
      w.face = MAT.plain
      block(w, circle(ct, r * 0.98, n, ph), y + 0.5, y + 0.75)
      y += 0.75
    } else y += r * 1.25
  }
  finial(w, ct, y - 0.2, r0 * 0.16, r0 * 1.1 + 1.5, hex('#6f6a5c'), MAT.metal)
}

/** 亭：台基、一圈柱、攒尖顶与宝顶；大的重檐 */
function pavilion(c: Ctx, s: Site, n: number, palace: boolean) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const ct = centroid(b.poly)
  const r = Math.min(f.a, f.b) / (n === 4 ? Math.SQRT1_2 : 1)
  const ph = n === 4 ? Math.atan2(f.u[1] + f.v[1], f.u[0] + f.v[0]) : Math.PI / n
  const roof = palace ? ROOF.glazeYellow : hashOf(tone, 2) > 0.9 ? ROOF.glazeGreen : pick(ROOF.grey, tone)
  const col = palace ? PALACE_RED : LACQUER
  w.c = palace ? MARBLE : STONE_EAST
  w.face = palace ? MAT.marble : MAT.stone
  prism(w, circle(ct, r * 1.05, n, ph), base, g1 + 0.45)
  const hc = 2.5 + r * 0.22
  const top = g1 + 0.45 + hc
  w.c = col
  w.face = MAT.plain
  for (const p of circle(ct, r * 0.84, n, ph)) tube(w, p, 0.13 + r * 0.012, 0.12 + r * 0.01, g1 + 0.45, top, 6)
  // 额枋一圈
  w.face = MAT.hall
  block(w, circle(ct, r * 0.9, n, ph), top - 0.42, top)
  w.soffit = MAT.rafter
  w.roofFace = MAT.tileEast
  w.roofTh = 0.2
  const eo = 0.75 + r * 0.14
  const up = clamp(r * 0.14, 0.25, 0.6)
  let y = top
  if (r >= 3) {
    // 重檐
    tent(w, ct, n, ph, r * 0.9 + eo, y - 0.1, r * 0.55, y + r * 0.3, roof, 'curved', { upturn: up, ribs: 0.12 })
    y += r * 0.3
    w.c = col
    w.face = MAT.hall
    walls(w, circle(ct, r * 0.55, n, ph), y - 0.1, y + 0.9)
    y += 0.9
    tent(w, ct, n, ph, r * 0.55 + eo * 0.8, y - 0.1, 0, y + r * 0.6, roof, 'curved', { upturn: up * 0.8, ribs: 0.12 })
    y += r * 0.6
  } else {
    tent(w, ct, n, ph, r * 0.9 + eo, y - 0.1, 0, y + r * 0.85 + 0.3, roof, 'curved', { upturn: up, ribs: 0.11 })
    y += r * 0.85 + 0.3
  }
  finial(w, ct, y - 0.15, clamp(r * 0.09, 0.14, 0.3), clamp(r * 0.4, 0.6, 1.4), GILT)
}
