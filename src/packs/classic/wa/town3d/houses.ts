/**
 * 和式的民居：京町家（通面的格子、虫笼窗、卯建、暖帘）、土藏造的商家（黑漆喰或海鼠壁）、压石的板葺、
 * 茅葺的农家（寄栋、入母屋、合掌造、兜造）、武家屋敷，旅笼的二层回廊、酿酒屋的大仓与烟囱。
 * 农家有的伸出一翼成曲家，平房有的在正面留出缘侧，近方的町屋一半山面临街（妻入），少数起二层。
 * 一座城以一两种为主，由气候与种子定。纯函数，在 Worker 中运行
 */
import { clamp } from '../../../../gen/util'
import { DOOR, MAT, STYLE, WIN, at, block, dome, frameOf, gable, gableWall, halfHip, hip, irimoya, lathe, leanTo, prism, rectOf, shade, slab, sub, turned, walls, type Frame, type RGB } from '../../../../render/town3d/mesh'
import { GRAIN, SHAPE } from '../../../../render/town3d/detail'
import { hashOf, sagOf, pent, type Site } from '../../../../render/town3d/kit'
import { banner, coped, curtain, edgeFrame, ell, gallery, knee, onEaves, opened, partOf, porch, recess, split, stack, wingRoof } from '../../../../render/town3d/parts'
import { PLASTER, ROOF, STONE, TIMBER_DARK, WOOD_DARK, WOOD_WA, hex, pick, weigh, type Ctx, type TownLook } from '../../../../render/town3d/shared'

/** 町家的墙色：白壁、土壁（聚乐、浅葱）与素木的板壁 */
const WALL = ['#ece6d8', '#e4dccb', '#cdb48c', '#c2a276', '#b9b39c'].map(hex)
const BOARD = ['#6f5640', '#5d4a3a', '#7d6249', '#4a4039'].map(hex)
const NOREN: RGB[] = ['#2c4a72', '#7a2f2a', '#3f5a45', '#5a4632', '#d9d1bd'].map(hex)
const BLACK = hex('#35322f')

type Town = 'machiya' | 'kura' | 'board' | 'plain'

interface Dialect {
  town: Record<Town, number>
  /** 瓦顶的比例（其余是板葺） */
  tile: number
  steep: number
}
function dialect(t: TownLook): Dialect {
  const cold = t.temp !== null ? t.temp < 9 : t.seed > 0.72
  if (cold) return { town: { board: 4, plain: 3, machiya: 2, kura: 1.4 }, tile: 0.35, steep: 1.25 }
  if (t.seed < 0.36) return { town: { machiya: 6, plain: 2, kura: 1, board: 1 }, tile: 0.8, steep: 1 }
  return { town: { machiya: 3, kura: 3, plain: 3, board: 1.4 }, tile: 0.7, steep: 1 }
}

/** 形制：酿酒的仓、武家屋敷、茅葺的农家，其余按土地的习惯 */
type Form = 'brewery' | 'yashiki' | 'thatch' | Town
function formOf(c: Ctx, { b, f, floors, tone, t4, use }: Site): Form {
  const rural = use.trade === 'farmer' || use.ward === 'farm' || use.ward === 'wild' || use.ward === 'suburb'
  if (use.trade === 'brewer' && f.b > 2.4) return 'brewery'
  if (b.kind === 'large') return 'yashiki'
  if (floors <= 1 && f.b > 2.4 && t4 > (rural ? 0.35 : 0.84)) return 'thatch'
  return weigh(dialect(c.town).town, hashOf(tone, 30))
}
/** 主体的墙顶（TownKit.eave） */
export function eave(c: Ctx, s: Site, form = formOf(c, s)): number {
  const floors = Math.max(1, s.floors)
  const { storey } = c.kit
  const k = knee(s.tone)
  switch (form) {
    case 'brewery':
      return s.g1 + 6 + k * 0.7
    case 'yashiki':
      return s.g1 + floors * storey * 0.95
    case 'thatch':
      return s.g1 + 2.6
    case 'machiya':
      // 平房也做成"厨子二阶"：二层只有半人高
      return s.g1 + (floors > 1 ? floors * storey * 0.86 : 4.35) + k * 0.5
    case 'kura':
      return s.g1 + (floors > 1 ? floors * storey * 0.9 : 4.6) + k * 0.7
    case 'board':
      return s.g1 + floors * storey * 0.84 + k * 0.5
    case 'plain':
      return s.g1 + floors * storey * 0.86 + k * 0.5
  }
}

export function house(c: Ctx, s: Site) {
  const { b, f, fac, tone } = s
  const D = dialect(c.town)
  const h = (k: number) => hashOf(tone, k)
  const form = formOf(c, s)
  // 妻入：山面临街。近方的平面才转得过来
  if (form !== 'brewery' && form !== 'yashiki' && form !== 'thatch' && fac.door >= 0 && b.poly.length === 4 && f.a < f.b * 1.45 && h(72) < 0.5 && onEaves(edgeFrame(b.poly, fac.door), f)) s = { ...s, f: turned(f) }
  switch (form) {
    case 'brewery':
      return kura(c, s, true)
    case 'yashiki':
      return yashiki(c, s)
    case 'thatch':
      return magariya(c, s, D.steep > 1.1)
    case 'machiya':
      return machiya(c, s, D)
    case 'kura':
      return kura(c, s, false)
    case 'board':
      return board(c, s)
    default:
      return plain(c, s, D)
  }
}

/** 瓦顶的大栋：屋脊上叠起的一道熨斗瓦，两端的鬼瓦 */
export function ridgeTile(c: Ctx, f: Frame, r: number, y: number, roof: RGB) {
  const { w } = c
  if (r < 0.3) return
  w.c = shade(roof, 0.8)
  w.face = MAT.plain
  prism(w, [at(f, -r, -0.16), at(f, r, -0.16), at(f, r, 0.16), at(f, -r, 0.16)], y - 0.2, y + 0.22)
  for (const e of [-1, 1]) prism(w, rectOf(sub(f, e * (r - 0.05), 0, 0.12, 0.24)), y + 0.1, y + 0.5)
}

/** 底层上方的披檐（庇） */
function hisashi(c: Ctx, s: Site, y: number, roof: RGB, tile: boolean) {
  const { w } = c
  const { b, fac } = s
  if (fac.door < 0) return
  const e = edgeFrame(b.poly, fac.door)
  w.roofFace = tile ? MAT.tileEast : MAT.shingle
  w.roofTh = 0.1
  w.soffit = MAT.rafter
  pent(w, b.poly[fac.door], b.poly[(fac.door + 1) % b.poly.length], e.v, 0.92, y, 0.34, roof, 0.05)
}

/** 门口的暖帘、店前的旗幡 */
function trim(c: Ctx, s: Site, y: number) {
  const { b, fac, tone, use, g0, g1 } = s
  if (fac.door < 0 || g1 - g0 > 0.9) return
  const e = edgeFrame(b.poly, fac.door)
  const h = (k: number) => hashOf(tone, k)
  const shop = use.trade === 'shopkeeper' || use.trade === 'wholesaler' || use.trade === 'dyer' || use.trade === 'innkeeper' || use.trade === 'brewer'
  const col = NOREN[Math.floor(h(31) * NOREN.length)]
  const nb = Math.max(1, Math.floor((e.a * 2) / 1.82 + 0.35))
  const bw = (e.a * 2) / nb
  // 门在底层居中的开间：e 的方向与墙的绕向可能相反，两头对称时取同一间
  if (shop || h(32) > 0.55) curtain(c.w, e, nb % 2 ? 0 : bw / 2, bw * 0.44, y, shop ? 0.95 : 0.6, col)
  if (shop && h(33) > 0.5) banner(c.w, e, e.a * 0.85, y + 0.35, 1.8, col)
}

/** 京町家：底层通面的格子、二层低矮的虫笼窗，两层之间一道庇；讲究的两端立起卯建 */
function machiya(c: Ctx, s: Site, D: Dialect) {
  const { w } = c
  const { b, f, fac, g0, g1, base, tone, t2, t3, use } = s
  const h = (k: number) => hashOf(tone, k)
  const floors = Math.max(1, s.floors)
  const tile = h(34) < D.tile
  const roof = tile ? pick(ROOF.kawara, tone) : pick(ROOF.shingle, tone)
  const top = eave(c, s, 'machiya')
  const wall = pick(WALL, t3)
  w.c = wall
  w.face = MAT.wa | WIN
  walls(w, b.poly, base, top, { win: fac.win, door: fac.door, alt: (i) => (i === fac.door ? { face: MAT.wa | WIN, style: STYLE.koshi } : null) })
  w.gableFace = MAT.wa
  w.soffit = MAT.rafter
  w.roofFace = tile ? MAT.tileEast : MAT.shingle
  w.roofTh = tile ? 0.24 : 0.14
  const k = 0.46 + t2 * 0.08
  // 瓦顶上架着一整条平直的脊，只有木瓦顶塌腰
  const udatsu = tile && f.b > 1.8 && (use.trade === 'wholesaler' || h(35) > 0.72)
  const r = gable(w, f, top, k, 0.65, roof, wall, 'curved', udatsu ? 0 : 0.45, udatsu, tile ? 0 : sagOf(s))
  if (udatsu) {
    w.gableFace = MAT.plaster
    for (const e of [-1, 1]) {
      w.c = PLASTER
      gableWall(w, f, e, coped(f, top, k, 0.45), 0.34, 0.06, top, shade(roof, 0.85), 0.12, 0.1)
    }
  }
  if (tile && f.b > 2) ridgeTile(c, f, f.a + (udatsu ? -0.4 : 0.15), r.yr, roof)
  hisashi(c, s, g1 + 3.05, roof, tile)
  trim(c, s, g1 + 2.3)
  if (use.trade === 'innkeeper' && floors > 1 && fac.door >= 0 && g1 - g0 < 0.9) {
    // 旅笼：二层通面的走廊
    const e = edgeFrame(b.poly, fac.door)
    gallery(w, e, -e.a + 0.1, e.a - 0.1, 0.9, g1 + c.kit.storey, top - 0.3, null, WOOD_WA, null)
  }
}

/** 土藏造：厚墙、小窗，黑漆喰或下半海鼠壁；酿酒屋是高大的仓，带烟囱与檐下的杉玉 */
function kura(c: Ctx, s: Site, brewery: boolean) {
  const { w } = c
  const { b, f, fac, g1, base, tone, t2 } = s
  const h = (k: number) => hashOf(tone, k)
  const roof = pick(ROOF.kawara, tone)
  const top = eave(c, s, brewery ? 'brewery' : 'kura')
  const v = h(36)
  const namako = v < 0.45
  const wall = !namako && v < 0.68 ? BLACK : PLASTER
  const board = !namako && v >= 0.68
  w.c = wall
  w.face = (namako ? MAT.namako : MAT.plaster) | WIN
  w.style = STYLE.upper
  walls(w, b.poly, base, top, { win: fac.win, door: fac.door, alt: (i) => (i === fac.door && !brewery ? { face: MAT.plaster | WIN | DOOR, style: STYLE.shop } : null) })
  w.style = 0
  // 腰板：下半截钉竖板
  if (board) {
    w.c = pick(BOARD, h(37))
    w.face = MAT.board
    const e = b.poly.map((_, i) => i).filter((i) => fac.win[i] && i !== fac.door)
    for (const i of e) {
      const q = edgeFrame(b.poly, i)
      block(w, rectOf(sub(q, 0, 0.03, q.a - 0.02, 0.05)), base, g1 + 1.9)
    }
  }
  w.gableFace = MAT.plaster
  w.gableWin = f.b > 1.9
  w.soffit = MAT.plaster
  w.roofFace = MAT.tileEast
  w.roofTh = 0.34
  const r = gable(w, f, top, 0.56 + t2 * 0.06, 0.5, roof, wall, 'curved', 0.5)
  w.gableWin = false
  // 箱栋：高而厚的屋脊
  w.c = shade(roof, 0.8)
  w.face = MAT.plain
  block(w, rectOf({ ...f, a: f.a + 0.2, b: 0.22 }), r.yr - 0.2, r.yr + 0.45)
  for (const e of [-1, 1]) block(w, rectOf(sub(f, e * (f.a + 0.15), 0, 0.14, 0.34)), r.yr + 0.1, r.yr + 0.85)
  hisashi(c, s, g1 + 3, roof, true)
  trim(c, s, g1 + 2.3)
  if (!brewery) return
  stack(w, at(f, f.a * 0.55, f.b * 0.45), f, 0.55, top - 0.5, r.yr + 3.2, hex('#8a5a48'))
  if (fac.door >= 0) {
    const e = edgeFrame(b.poly, fac.door)
    // 杉玉
    w.c = hex('#6b6a3f')
    w.face = 0
    const p = at(e, 0, 0.55)
    dome(w, p, 0.32, g1 + 2.6, hex('#6b6a3f'), 8, 3)
    lathe(w, p, g1 + 2.28, [[0.02, 0], [0.24, 0.1], [0.32, 0.32]], 8)
  }
}

/** 板葺压石：坡缓的木板顶，横着几道压木，上面一排排卵石；墙是横铺的下见板 */
function board(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, fac, g1, base, tone, t3 } = s
  const top = eave(c, s, 'board')
  const wall = pick(BOARD, t3)
  const roof = shade(pick(ROOF.shingle, tone), 1.15)
  w.c = wall
  w.face = MAT.clap | WIN
  walls(w, b.poly, base, top, { win: fac.win, door: fac.door, alt: (i) => (i === fac.door ? { face: MAT.wa | WIN, style: STYLE.koshi, c: hex('#d8cdb6') } : null) })
  w.gableFace = MAT.clap
  w.roofFace = MAT.shingle
  w.roofTh = 0.1
  w.soffit = MAT.rafter
  const k = 0.36
  const o = 0.7
  gable(w, f, top, k, o, roof, wall, 'straight', 0.7)
  // 压木与卵石都是小件：只进近景的细节层
  const n = Math.max(2, Math.round(f.b / 1.1))
  const m = Math.max(2, Math.round(f.a / 0.8))
  const X = [f.u[0], 0, f.u[1]] as const
  const D = w.detail
  for (const sd of D ? [-1, 1] : [])
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.55) / n) * f.b
      const y = top + (f.b - t) * k
      const p = at(f, 0, sd * t)
      D!.add(SHAPE.box, p[0], y + 0.03, p[1], X, [0, 1, 0], f.a + 0.35, 0.045, 0.05, shade(WOOD_WA, 0.9), GRAIN.wood, 320, w)
      for (let j = 0; j < m; j++) {
        const q = at(f, -f.a + ((j + 0.3 + hashOf(tone, j + i * 13) * 0.4) * 2 * f.a) / m, sd * (t - 0.05))
        D!.add(SHAPE.box, q[0], y + 0.13, q[1], X, [0, 1, 0], 0.15, 0.09, 0.12, shade(STONE, 0.8 + hashOf(tone, i * 9 + j) * 0.3), GRAIN.stone, 260, w)
      }
    }
  hisashi(c, s, g1 + 2.75, roof, false)
  trim(c, s, g1 + 2.3)
}

/** 平常的町屋：真壁的白墙或板壁，瓦顶或板葺，主屋一侧常带一间矮屋 */
function plain(c: Ctx, s: Site, D: Dialect) {
  const { w } = c
  const h = (k: number) => hashOf(s.tone, k)
  const long = s.fac.door >= 0 && onEaves(edgeFrame(s.b.poly, s.fac.door), s.f)
  const engawa = s.floors <= 1 && long && s.f.b > 2.7 && s.g1 - s.g0 < 0.9 && h(73) < 0.5 ? recess({ poly: s.b.poly, fac: s.fac }, 1.2) : null
  if (engawa) s = partOf(s, engawa.main)
  const { b, f, fac, g1, base, tone, t2, t3 } = s
  const floors = Math.max(1, s.floors)
  const tile = h(34) < D.tile
  const roof = tile ? pick(ROOF.kawara, tone) : pick(ROOF.shingle, tone)
  const clap = h(38) > 0.6
  const wall = clap ? pick(BOARD, t3) : pick(WALL, t3)
  const wm = clap ? MAT.clap : MAT.wa
  const top = eave(c, s, 'plain')
  const mass = (poly: Site['b']['poly'], fc: Site['fac'], y: number, fl: number) => {
    const q = poly === b.poly ? f : frameOf(poly, b.ridge)
    const front = (i: number) => (i === fc.door ? (fl > 1 ? { face: MAT.wa | WIN | DOOR, style: STYLE.shop } : { face: MAT.hall | WIN, style: STYLE.lattice, c: WOOD_WA }) : null)
    w.c = wall
    w.face = wm | WIN
    walls(w, poly, base, y, { win: fc.win, door: fc.door, alt: fc.door >= 0 ? front : undefined })
    w.gableFace = wm
    w.soffit = MAT.rafter
    w.roofFace = tile ? MAT.tileEast : MAT.shingle
    w.roofTh = tile ? 0.26 : 0.14
    const k = 0.5 + t2 * 0.08
    if (h(39) > 0.7 && q.b > 1.8) {
      const r = hip(w, q, y, k, 0.65, roof, 'curved', { ribs: tile ? 0.1 : 0 })
      if (tile) ridgeTile(c, q, r.r, r.yr, roof)
    } else {
      const r = gable(w, q, y, k, 0.6, roof, wall, 'curved', 0.5)
      if (tile && q.b > 2.2) ridgeTile(c, q, q.a + 0.2, r.yr, roof)
    }
  }
  const parts = f.a > 4.4 && f.b > 2 && h(40) < 0.4 ? split(b.poly, fac, f.u, 0.66) : null
  if (parts) {
    mass(parts[0].poly, parts[0].fac, top, floors)
    mass(parts[1].poly, parts[1].fac, top - (floors > 1 ? c.kit.storey * 0.8 : 0.6), Math.max(1, floors - 1))
  } else mass(b.poly, fac, top, floors)
  // 缘侧：正面一道木地板的外廊
  if (engawa) {
    w.roofFace = tile ? MAT.tileEast : MAT.shingle
    w.soffit = MAT.rafter
    porch(w, engawa.f, s.base, g1 + 0.42, top - 0.05, top - 0.5, roof, WOOD_WA, shade(WOOD_WA, 1.2), MAT.board)
    return
  }
  if (!parts && (floors > 1 || t3 > 0.35)) hisashi(c, s, g1 + 2.75, roof, tile)
  trim(c, s, g1 + 2.3)
}

/** 曲家：茅葺的主屋一头向前伸出一翼（马厩、土间），两顶草顶相交；进深不够的只有主屋 */
function magariya(c: Ctx, s: Site, snow: boolean) {
  const { w } = c
  const { b, f, fac, g1, base, tone } = s
  const h = (k: number) => hashOf(tone, k)
  const e = fac.door >= 0 ? edgeFrame(b.poly, fac.door) : null
  const depth = e && onEaves(e, f) ? f.b : f.a
  const parts = e && b.poly.length === 4 && depth > 3.6 && e.a > 3.2 && h(74) < 0.6 ? ell({ poly: b.poly, fac }, e.v, Math.min(0.64, 5.4 / (2 * depth)), Math.min(0.48, 3.7 / (2 * e.a)), h(75) > 0.5 ? 1 : -1) : null
  if (!e || !parts) return thatch(c, s, snow)
  const { main, wing } = parts
  thatch(c, partOf(s, opened(main, e.v, true)), snow)
  const y = g1 + 2.35
  w.c = pick(BOARD, h(76))
  w.face = MAT.clap | WIN
  walls(w, wing.poly, base, y, wing.fac)
  w.gableFace = MAT.board
  w.roofFace = MAT.thatch
  w.roofTh = 0.5
  halfHip(w, wingRoof(frameOf(wing.poly, b.ridge), e.v, 0.9), y, 1, 0.5, pick(ROOF.thatch, tone), WOOD_WA, 0.45)
}

/** 茅葺的农家：寄栋、入母屋；雪国是合掌造（极陡的两坡，山面几层窗）与兜造（山面切开开窗） */
function thatch(c: Ctx, s: Site, snow: boolean) {
  const { w } = c
  const { b, f, fac, base, tone, t3 } = s
  const h = hashOf(tone, 41)
  const wall = h > 0.5 ? pick(BOARD, t3) : pick(WALL, t3)
  const wm = h > 0.5 ? MAT.clap : MAT.wa
  const top = eave(c, s, 'thatch')
  w.c = wall
  w.face = wm | WIN
  walls(w, b.poly, base, top, { win: fac.win, door: fac.door, alt: (i) => (i === fac.door ? { face: MAT.hall | WIN, style: STYLE.lattice, c: WOOD_DARK } : null) })
  w.roofFace = MAT.thatch
  w.roofTh = 0.55
  w.gableFace = snow ? MAT.board : wm
  const roof = pick(ROOF.thatch, tone)
  const kind = weigh(snow ? { gassho: 5, kabuto: 3, hip: 2 } : { hip: 4, irimoya: 4, kabuto: 1.5 }, hashOf(tone, 42))
  let r: { yr: number; r: number }
  if (kind === 'gassho') {
    w.gableWin = true
    w.gableStyle = STYLE.loft
    r = { ...gable(w, f, top, clamp(1.65, 0, 7.5 / f.b), 0.55, roof, shade(WOOD_WA, 1.1), 'straight', 1), r: f.a + 0.3 }
    w.gableWin = false
  } else if (kind === 'kabuto') {
    w.gableWin = f.b > 2
    r = { ...halfHip(w, f, top, 1.15, 0.6, roof, shade(WOOD_WA, 1.1), 0.5), r: f.a * 0.6 }
    w.gableWin = false
  } else if (kind === 'irimoya' && f.a > f.b * 1.1) {
    w.gableFace = MAT.board
    r = irimoya(w, f, top, 1, 0.7, roof, WOOD_WA, 'straight', {}, 0.58)
  } else r = hip(w, f, top, 1.05, 0.7, roof)
  if (r.r <= 0.3) return
  // 草脊：压一道木与树皮的盖，跨着几对交叉的压木
  w.c = shade(roof, 0.62)
  w.face = MAT.plain
  block(w, rectOf({ ...f, a: r.r + 0.25, b: 0.4 }), r.yr - 0.3, r.yr + 0.2)
  const n = clamp(Math.round(r.r / 0.9), 2, 6)
  w.c = TIMBER_DARK
  for (let i = 0; i < n; i++) {
    const x = -r.r + (2 * r.r * (i + 0.5)) / n
    for (const sd of [-1, 1]) slab(w, at(f, x, -sd * 0.12), at(f, x, sd * 0.95), 0.06, r.yr + 0.45, r.yr - 0.55, 0.12)
  }
}

/** 武家屋敷：入母屋的主屋，玄关处伸出一间带唐破风意味的小两坡 */
function yashiki(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, fac, g1, base, tone, t3 } = s
  const floors = Math.max(1, s.floors)
  const roof = pick(ROOF.kawara, tone)
  const wall = pick(WALL, t3 * 0.5)
  const top = eave(c, s, 'yashiki')
  w.c = wall
  w.face = MAT.wa | WIN
  walls(w, b.poly, base, top, { win: fac.win, door: fac.door, alt: (i) => (i === fac.door ? { face: MAT.hall | WIN, style: STYLE.lattice, c: WOOD_WA } : null) })
  w.gableFace = MAT.plaster
  w.soffit = MAT.rafter
  w.roofFace = MAT.tileEast
  w.roofTh = 0.28
  if (f.b >= 3 && f.a > f.b * 1.12) {
    const r = irimoya(w, f, top, 0.58, 1, roof, PLASTER, 'curved', { upturn: 0.12, ribs: 0.11 })
    ridgeTile(c, f, r.r, r.yr, roof)
  } else {
    const r = gable(w, f, top, 0.55, 0.8, roof, wall, 'curved', 0.5)
    ridgeTile(c, f, f.a + 0.2, r.yr, roof)
  }
  if (fac.door < 0) return
  if (floors > 1) hisashi(c, s, g1 + 2.95, roof, true)
  const e = edgeFrame(b.poly, fac.door)
  if (e.a > 3 && g1 - s.g0 < 0.9) {
    // 式台玄关
    const p = sub(e, 0, 0.45, 1.25, 0.5)
    w.c = WOOD_WA
    w.face = MAT.plain
    for (const x of [-1.1, 1.1]) walls(w, rectOf(sub(e, x, 0.85, 0.09, 0.09)), base, g1 + 2.5)
    block(w, rectOf(sub(e, 0, 0.5, 1.2, 0.45)), base, g1 + 0.35)
    w.roofTh = 0.14
    gable(w, turned({ ...e, c: p.c, a: 1.35, b: 0.55 }), g1 + 2.5, 0.5, 0.15, roof, PLASTER, 'curved', 1)
  } else if (floors === 1) {
    w.roofTh = 0.12
    leanTo(w, sub(e, 0, 0.42, e.a * 0.5, 0.42), g1 + 2.85, g1 + 2.55, 0, roof, 0)
  }
}
