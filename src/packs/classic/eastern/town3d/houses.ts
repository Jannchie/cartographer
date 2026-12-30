/**
 * 东方的民居：按水土分几种地方做法——北方的青砖硬山与合院、徽州的马头墙、江南的粉墙与观音兜、
 * 闽地的红砖与燕尾脊、岭南的镬耳墙、西南的穿斗木架；同一座城以一种为主，由气候与种子定。
 * 进深大的宅子围成合院或三合院，平房有的正面凹进一道前廊，铺户有的起一层小楼。
 * 行当落在附件上：铺面的腰檐与幌子、客栈的楼廊、陶匠与铁匠的烟囱、农家的土墙草顶。纯函数，在 Worker 中运行
 */
import { clamp } from '../../../../gen/util'
import type { P } from '../../../../settlement/geom'
import { DOOR, MAT, STYLE, WIN, at, block, faceTo, frameOf, gable, gableWall, halfHip, hip, irimoya, rectOf, ridgeBar, shade, slab, sub, turned, walls, type Frame, type RGB } from '../../../../render/town3d/mesh'
import { hashOf, sagOf, pent, type Site } from '../../../../render/town3d/kit'
import { banner, edgeFrame, gallery, knee, porch, recess, split, stack } from '../../../../render/town3d/parts'
import { edgeFacing } from '../../../../render/town3d/groups'
import { Yard } from '../../../../render/town3d/yards'
import { atrium } from './yard'
import { EARTH, GREY_BRICK, ROOF, STONE, WHITEWASH, hex, pick, weigh, type Ctx, type TownLook } from '../../../../render/town3d/shared'

const WOOD = hex('#5e4334')
const RED_BRICK = ['#9c6a56', '#936250', '#a5725c'].map(hex)
const RED_TILE = ['#80604f', '#755648', '#8a6656'].map(hex)
const FLAG: RGB[] = ['#a63a2c', '#2f5a78', '#c9a24a', '#e2dac6', '#37604a'].map(hex)

type Region = 'north' | 'hui' | 'jiangnan' | 'min' | 'lingnan' | 'shu'

/** 这座城的地方做法 */
export function region(t: TownLook): Region {
  const { temp, rain } = t
  if (temp !== null && rain !== null) {
    if (temp < 11 || rain < 550) return 'north'
    if (temp > 19) return weigh<Region>({ lingnan: 5, min: 4, jiangnan: 1 }, t.seed)
    return weigh<Region>({ hui: 4, jiangnan: 4, shu: 3, min: 1 }, t.seed)
  }
  return weigh<Region>({ north: 3, hui: 3, jiangnan: 3, shu: 2, min: 1.5, lingnan: 1.5 }, t.seed)
}

type Gable = 'plain' | 'horse' | 'bell' | 'wok' | 'coped'
interface Look {
  wm: number
  wall: RGB
  roof: RGB
  gable: Gable
  /** 屋脊：清水脊、燕尾脊、无（卷棚） */
  ridge: 'bar' | 'swallow' | 'none'
  k: number
  over: number
}

function lookOf(c: Ctx, s: Site): Look {
  const { tone, t2, t3 } = s
  const h = (k: number) => hashOf(tone, k)
  const local = region(c.town)
  // 四分之一的人家不随本地的做法
  const r: Region = h(20) < 0.78 ? local : weigh<Region>({ north: 3, jiangnan: 3, shu: 2, hui: 1 }, h(21))
  const grey = pick(ROOF.grey, tone)
  const white = shade(WHITEWASH, 0.95 + t3 * 0.08)
  const brick = pick(GREY_BRICK, t3)
  const rich = s.b.kind === 'large' || h(22) > 0.45
  switch (r) {
    case 'hui':
      return { wm: MAT.plaster, wall: white, roof: grey, gable: rich && h(24) < 0.8 ? 'horse' : h(23) > 0.5 ? 'coped' : 'plain', ridge: 'bar', k: 0.56 + t2 * 0.06, over: 0.55 }
    case 'jiangnan':
      return { wm: h(23) < 0.72 ? MAT.plaster : MAT.brick, wall: h(23) < 0.72 ? white : brick, roof: grey, gable: rich && h(24) < 0.45 ? 'bell' : h(24) > 0.86 ? 'horse' : 'plain', ridge: 'bar', k: 0.54 + t2 * 0.08, over: 0.7 }
    case 'min':
      return { wm: MAT.brick, wall: pick(RED_BRICK, t3), roof: pick(RED_TILE, tone), gable: 'plain', ridge: 'swallow', k: 0.5 + t2 * 0.06, over: 0.6 }
    case 'lingnan':
      return { wm: MAT.brick, wall: brick, roof: h(23) > 0.7 ? hex('#5d7a66') : grey, gable: rich ? 'wok' : 'coped', ridge: 'bar', k: 0.52 + t2 * 0.06, over: 0.5 }
    case 'shu':
      return { wm: MAT.frame, wall: white, roof: grey, gable: 'plain', ridge: h(23) > 0.5 ? 'bar' : 'none', k: 0.52 + t2 * 0.08, over: 1.05 }
    default:
      return { wm: h(23) < 0.8 ? MAT.brick : MAT.plaster, wall: h(23) < 0.8 ? brick : shade(hex('#cbbd9f'), 0.95 + t3 * 0.1), roof: grey, gable: h(24) > 0.8 ? 'coped' : 'plain', ridge: h(25) > 0.35 ? 'bar' : 'none', k: 0.58 + t2 * 0.08, over: 0.6 }
  }
}

/** 封火山墙的剖面 */
function gablePts(f: Frame, y: number, k: number, kind: Gable): [number, number][] {
  const b = f.b + 0.05
  const at_ = (t: number) => y + (f.b - t) * k
  switch (kind) {
    case 'horse': {
      // 马头墙：两叠或三叠，每一叠都高过它里侧的屋面
      const n = f.b > 4.2 ? 3 : 2
      const pts: [number, number][] = [[b, y - 0.6]]
      for (let i = 0; i < n; i++) {
        const t0 = b * (1 - i / (n + 0.15))
        const t1 = i === n - 1 ? 0.04 : b * (1 - (i + 1) / (n + 0.15))
        const hh = at_(t1) + (i === n - 1 ? 0.45 : 0.3)
        pts.push([t0, hh], [t1, hh])
      }
      return pts
    }
    case 'wok': {
      // 镬耳：檐角平肩，当中高高的圆拱
      const pts: [number, number][] = [[b, y - 0.6], [b, y + 0.55], [b * 0.78, y + 0.6]]
      const h0 = y + 0.6
      const H = f.b * k + 1.25 - 0.6
      for (let i = 1; i <= 7; i++) {
        const a = (i / 7) * Math.PI * 0.5
        pts.push([b * 0.78 * Math.cos(a) + 0.02, h0 + H * Math.sin(a)])
      }
      return pts
    }
    case 'bell': {
      // 观音兜：自檐口沿曲线升起，当中高出屋脊的圆兜
      const pts: [number, number][] = [[b, y - 0.6], [b, y + 0.3], [b * 0.5, at_(b * 0.5) + 0.35]]
      const h0 = at_(b * 0.5) + 0.35
      const H = f.b * k + y + 0.95 - h0
      for (let i = 1; i <= 5; i++) {
        const a = (i / 5) * Math.PI * 0.5
        pts.push([b * 0.42 * Math.cos(a) + 0.02, h0 + H * Math.sin(a)])
      }
      return pts
    }
    default:
      return [[b, y - 0.6], [b, y + 0.3], [0.3, at_(0.3) + 0.35]]
  }
}

/** 一座硬山 / 封火山墙的屋顶连同屋脊 */
function roofOn(c: Ctx, L: Look, f: Frame, y: number, o = L.over, sagging = 0) {
  const { w } = c
  w.roofFace = MAT.tileEast
  w.gableFace = L.wm
  w.soffit = MAT.rafter
  w.roofTh = 0.28
  const walled = L.gable !== 'plain' && f.b > 1.7
  // 燕尾脊是一整条翘起的脊，不塌
  const r = gable(w, f, y, L.k, o, L.roof, L.wall, 'curved', walled ? 0 : L.wm === MAT.frame ? 0.75 : 0.3, walled, L.ridge === 'swallow' ? 0 : sagging)
  if (walled) {
    const pts = gablePts(f, y, L.k, L.gable)
    for (const e of [-1, 1]) {
      w.c = L.wall
      gableWall(w, f, e, pts, 0.34, 0.05, y, shade(L.roof, 0.82), L.gable === 'horse' ? 0.17 : 0.13, L.gable === 'horse' ? 0.15 : 0.1)
    }
  }
  const col = shade(L.roof, 0.8)
  const A = f.a + (walled ? -0.35 : 0.1)
  if (L.ridge === 'bar') ridgeBar(w, f, A, r.yr, 0.26, col, r.sag)
  else if (L.ridge === 'swallow') {
    // 燕尾脊：两端逐段翘起，末端分叉
    w.c = col
    w.face = MAT.plain
    block(w, rectOf({ ...f, a: A * 0.6, b: 0.12 }), r.yr - 0.2, r.yr + 0.3)
    for (const e of [-1, 1]) {
      const p = (x: number): P => at(f, x * e, 0)
      slab(w, p(A * 0.6), p(A * 0.88), 0.12, r.yr + 0.3, r.yr + 0.52, 0.5)
      slab(w, p(A * 0.88), p(A + 0.55), 0.09, r.yr + 0.52, r.yr + 1.05, 0.26)
    }
  }
  return r.yr
}

/** 一半的农家、棚户是土墙草顶的小屋 */
const isHut = ({ b, floors, tone, use }: Site) => b.kind !== 'large' && floors <= 1 && (use.trade === 'farmer' || use.ward === 'farm' || use.ward === 'wild' || use.ward === 'slum') && hashOf(tone, 30) < 0.5
/** 主体的墙顶（TownKit.eave） */
export const eave = (c: Ctx, s: Site) => s.g1 + (isHut(s) ? 2.6 : Math.max(1, s.floors) * c.kit.storey * (s.b.kind === 'large' ? 1 : 0.9) + knee(s.tone) * 0.55)

export function house(c: Ctx, s: Site) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, tone, t2, use } = s
  const large = b.kind === 'large'
  const h = (k: number) => hashOf(tone, k)
  const trade = use.trade
  if (isHut(s)) return hut(c, s)
  const L = lookOf(c, s)
  const floors = Math.max(1, s.floors)
  const top = eave(c, s)
  // 进深、面宽都在十三米以上的宅地（邸店、大宅）：一栋大屋顶会高出十多米，改成四面围合的合院
  if (floors === 1 && f.b >= 6.5 && b.poly.length <= 6) return courtyard(c, s, L, top)
  if (floors === 2 && f.b >= 5.4 && b.poly.length <= 6 && L.gable === 'horse') return courtyard(c, s, L, top)

  // 三合院：正房与两厢，临街的一面只是一道院墙与门楼
  if (floors === 1 && f.b >= 3.7 && f.a >= 3.9 && b.poly.length === 4 && fac.door >= 0 && h(72) < 0.6) return courtyard(c, s, L, top, true)

  // 主屋带一间矮的耳房
  const ear = !large && f.a > 5 && f.b > 2 && h(31) < 0.4 ? split(b.poly, fac, f.u, h(32) > 0.5 ? 0.3 : 0.7) : null
  if (ear) {
    const [main, small] = h(32) > 0.5 ? [ear[1], ear[0]] : [ear[0], ear[1]]
    body(c, s, L, main.poly, main.fac, top, floors)
    body(c, s, { ...L, gable: 'plain', over: L.over * 0.8 }, small.poly, small.fac, top - (floors > 1 ? storey * 0.85 : 0.65), Math.max(1, floors - 1))
    return
  }
  // 前廊：正面凹进一步架，立一排廊柱
  const hall = floors === 1 && fac.door >= 0 && !isEnd(b.poly, fac.door, f) && f.b > 2.5 && f.a > 2.4 && s.g1 - s.g0 < 0.9 && h(73) < 0.42 ? recess({ poly: b.poly, fac }, 1.25) : null
  if (hall) {
    body(c, s, L, hall.main.poly, hall.main.fac, top + 0.15, floors)
    w.roofFace = MAT.tileEast
    w.soffit = MAT.rafter
    porch(w, hall.f, s.base, g1 + 0.12, top - 0.02, top - 0.45, L.roof, h(33) > 0.75 ? hex('#7a3226') : WOOD, shade(STONE, 0.95), MAT.paving)
  } else body(c, s, L, b.poly, fac, top, floors)
  if (large && f.b >= 4.6 && f.a > f.b * 1.15) return
  // 陶匠、铁匠的烟囱
  if (trade === 'potter' || trade === 'smith') stack(w, at(f, f.a * 0.6 * (t2 > 0.5 ? 1 : -1), -f.b * 0.4), f, 0.5, top - 0.6, top + f.b * L.k + 1.3, shade(pick(GREY_BRICK, tone), 0.75))
}

/** 第 i 面墙是不是山面（外法线沿屋脊） */
function isEnd(poly: P[], i: number, f: Frame) {
  const p = poly[i]
  const q = poly[(i + 1) % poly.length]
  return Math.abs((q[0] - p[0]) * f.v[0] + (q[1] - p[1]) * f.v[1]) > Math.abs((q[0] - p[0]) * f.u[0] + (q[1] - p[1]) * f.u[1])
}

/** 一块体量：墙、屋顶与正面的附件 */
function body(c: Ctx, s: Site, L: Look, poly: P[], fac: Site['fac'], top: number, floors: number) {
  const { w } = c
  const { b, g0, g1, base, tone, use } = s
  const large = b.kind === 'large'
  const h = (k: number) => hashOf(tone, k)
  let f = frameOf(poly, b.ridge)
  // 门开在山面：近方的平面把屋脊转过来、让檐口临街；窄长的只能山面临街，封火山墙下是实墙小门
  let end = fac.door >= 0 && isEnd(poly, fac.door, f)
  if (end && f.a < f.b * 1.45 && poly.length === 4) {
    f = turned(f)
    end = false
  }
  const solid = end && L.gable !== 'plain'
  // 正面（开门的一面）是木装修：平房是通间的槅扇，楼房底层是铺面
  const shop = floors > 1
  const front = (i: number) => (i === fac.door && !solid ? (shop ? { face: L.wm | WIN | DOOR, style: STYLE.shop } : { face: MAT.hall | WIN, style: STYLE.lattice, c: h(33) > 0.75 ? shade(hex('#7a3226'), 0.95) : WOOD }) : null)
  w.c = L.wall
  w.face = L.wm | WIN
  walls(w, poly, base, top, { win: fac.win, door: fac.door, alt: fac.door >= 0 ? front : undefined })
  if (large && f.b >= 4.6 && f.a > f.b * 1.15 && L.gable === 'plain') {
    w.roofFace = MAT.tileEast
    w.roofTh = 0.3
    w.gableFace = L.wm
    w.soffit = MAT.rafter
    const r = irimoya(w, f, top, 0.64, 1.1, L.roof, L.wall, 'curved', { upturn: 0.3, ribs: 0.13 })
    ridgeBar(w, f, r.r, r.yr, 0.3, shade(L.roof, 0.8))
  } else roofOn(c, L, f, top, undefined, sagOf(s))
  if (fac.door < 0 || g1 - g0 > 0.9) return
  const e = edgeFrame(poly, fac.door)
  if (e.a < 1.3) return
  const y2 = g1 + c.kit.storey * 0.9
  if (shop) {
    const inn = use.trade === 'innkeeper' || h(34) > 0.74
    w.soffit = MAT.rafter
    if (inn) {
      // 楼廊：二层挑出的走廊，木格的栏杆
      gallery(w, e, -e.a + 0.1, e.a - 0.1, 0.92, y2, top - 0.35, null, WOOD, null)
    } else {
      // 腰檐：两层之间的一道瓦披檐
      w.roofTh = 0.14
      const q = (fac.door + 1) % poly.length
      pent(w, poly[fac.door], poly[q], e.v, 0.92, y2 + 0.12, 0.42, L.roof, 0.05)
    }
  }
  if ((shop && h(35) > 0.35) || use.trade === 'innkeeper' || use.trade === 'shopkeeper' || use.trade === 'trader') {
    const x = e.a * 0.78 * (h(36) > 0.5 ? 1 : -1)
    banner(w, e, x, shop ? y2 + 2.1 : Math.min(top - 0.55, g1 + 2.6), shop ? 1.9 : 1.35, FLAG[Math.floor(h(37) * FLAG.length)])
  }
}

/** 农家：夯土或粉墙，草顶（两坡、半截四坡、四坡） */
function hut(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, fac, base, tone, t2, t3 } = s
  const roof = pick(ROOF.thatch, tone)
  const earth = t3 < 0.7
  const wall = earth ? shade(pick(EARTH, t3), 0.9) : shade(WHITEWASH, 0.92)
  const top = eave(c, s)
  w.c = wall
  w.face = (earth ? MAT.adobe : MAT.plaster) | WIN
  walls(w, b.poly, base, top, fac)
  w.roofFace = MAT.thatch
  w.roofTh = 0.42
  w.gableFace = earth ? MAT.adobe : MAT.plaster
  const k = 0.85 + t2 * 0.2
  const t = hashOf(tone, 38)
  if (t < 0.45) gable(w, f, top, k, 0.6, roof, wall, 'straight', 0.6, false, sagOf(s))
  else if (t < 0.75) halfHip(w, f, top, k, 0.6, roof, wall, 0.45)
  else hip(w, f, top, k, 0.6, roof)
}

/**
 * 合院：后面的正房最高最深，两侧厢房次之，临街的倒座最矮；各自硬山两坡，围出当中的院子。
 * 临街的墙只在倒座当中开门，朝院子的一面开窗与槅扇。open 为三合院：没有倒座，临街是一道院墙与门楼
 */
function courtyard(c: Ctx, s: Site, L: Look, top: number, open = false) {
  const { w } = c
  const { b, f, fac, base } = s
  // 正面朝向：开门那面墙（没有门时取 −v）
  let n: [number, number] = [-f.v[0], -f.v[1]]
  if (fac.door >= 0) {
    const p = b.poly[fac.door]
    const q = b.poly[(fac.door + 1) % b.poly.length]
    n = [(p[0] + q[0]) / 2 - f.c[0], (p[1] + q[1]) / 2 - f.c[1]]
  }
  // F：u 横向，v 指向正面
  const F = faceTo(f, n)
  const A = F.a
  const B = F.b
  const d = open ? clamp(B * 0.9, 3.4, 4.8) : clamp(Math.min(A, B) * 0.34, 3.6, 7.5)
  /** 一栋房：r 为房的框（u 沿屋脊），朝院子开窗槅扇，临街的一面按 door 开门 */
  const range = (r: Frame, y: number, street: boolean, look: Look) => {
    const ring = rectOf(r)
    const inner = edgeFacing(ring, [F.c[0] - r.c[0], F.c[1] - r.c[1]])
    const outer = (inner + 2) % 4
    w.c = L.wall
    w.face = L.wm | WIN
    walls(w, ring, base, y, {
      win: ring.map((_, i) => i === inner),
      door: street ? outer : -1,
      alt: (i) => (i === inner ? { face: MAT.hall | WIN, style: STYLE.lattice, c: WOOD } : null),
    })
    roofOn(c, look, r, y, 0.6)
  }
  const side: Look = { ...L, gable: 'plain' }
  // 正房（后）、倒座（前）：屋脊沿 u
  range(sub(F, 0, -(B - d / 2), A, d / 2), top + 0.6, false, L)
  const df = open ? 0 : d * 0.8
  if (open) frontWall(c, s, L, F)
  else range(sub(F, 0, B - df / 2, A, df / 2), top - 0.3, true, L)
  // 厢房：屋脊沿 v，夹在正房与倒座之间
  const ds = open ? Math.min(d * 0.8, A * 0.62) : d * 0.82
  const len = (2 * B - d - df) / 2
  if (len > 1.5)
    for (const sd of [-1, 1]) {
      const sf = sub(F, sd * (A - ds / 2), (B - df - (B - d)) / 2, ds / 2, len)
      range(turned(sf), top - (open ? 0.35 : 0), false, side)
    }
  atrium(new Yard(w, sub(F, 0, (d - df) / 2, A - ds - 0.7, len - 0.7), s.g1, s.tone))
}

/** 三合院临街的院墙：瓦顶的矮墙，当中一座小门楼；F 的 v 朝街 */
function frontWall(c: Ctx, s: Site, L: Look, F: Frame) {
  const { w } = c
  const { g1, base } = s
  const y = g1 + 2.1
  const cap = (f: Frame, y0: number) => {
    w.roofFace = MAT.tileEast
    w.roofTh = 0.1
    w.gableFace = L.wm
    gable(w, f, y0, 0.6, 0.16, L.roof, L.wall, 'straight', 0.4)
  }
  for (const e of [-1, 1]) {
    const f = sub(F, (e * (F.a + 0.85)) / 2, F.b - 0.16, (F.a - 0.85) / 2, 0.16)
    w.c = L.wall
    w.face = L.wm
    walls(w, rectOf(f), base, y)
    cap(f, y)
  }
  const q = sub(F, 0, F.b - 0.35, 1.05, 0.35)
  w.c = shade(L.wall, 0.9)
  w.face = L.wm
  for (const e of [-1, 1]) walls(w, rectOf(sub(q, e * 0.95, 0, 0.14, 0.35)), base, y + 0.55)
  w.c = hex('#5b2f26')
  w.face = MAT.board
  walls(w, rectOf(sub(q, 0, -0.05, 0.82, 0.05)), base, y + 0.3)
  w.c = WOOD
  w.face = MAT.plain
  block(w, rectOf(sub(q, 0, 0.05, 0.85, 0.12)), y + 0.3, y + 0.55)
  cap(q, y + 0.55)
}
