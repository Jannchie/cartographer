/**
 * 西式的民居与大宅。先抽材料（look.ts），再按层数、行当、片区抽形制：
 * 两坡、半截四坡、四坡、折线屋面、高出屋面的山墙（阶梯、涡卷、直边）、正面升起的小山墙、主屋带矮翼、
 * 曲尺形的宅院、后坡拖长的盐盒屋、双脊并列的深宅、带角楼或塔的大宅、茅屋；
 * 行当落在附件上：铺面的篷布与招牌、客栈的外廊、商人的吊货梁、铁匠与面包房的大烟囱、皮匠与织工的晾晒阁楼。
 * 纯函数，在 Worker 中运行
 */
import { area } from '../../../../settlement/geom'
import { DOOR, MAT, STYLE, WIN, at, frameOf, gable, gableWall, growEdges, halfHip, hip, leanTo, leanToEnds, rectOf, shade, sub, turned, walls, type Frame, type RGB, type WallFac } from '../../../../render/town3d/mesh'
import { chimney, dormer, hashOf, sagOf, soffitRing, type Site } from '../../../../render/town3d/kit'
import type { Sag } from '../../../../render/town3d/detail'
import { awning, boxDormer, coped, edgeFrame, ell, gallery, hoist, knee, onEaves, oriel, outerStair, scrolled, sign, split, stack, stepped, turret, wingRoof } from '../../../../render/town3d/parts'
import { edgeFacing } from '../../../../render/town3d/groups'
import { ROOF, TIMBER, TIMBER_DARK, hex, pick, weigh, type Ctx } from '../../../../render/town3d/shared'
import { COPING, dialect, infillOf, masonryOf, skin, type Skin } from './look'

const CANVAS: RGB[] = ['#a5503f', '#5b7389', '#6d8059', '#b8944f', '#8d5a62', '#c8bda3'].map(hex)
const SIGNS: RGB[] = ['#7c2f28', '#2f4a63', '#35523a', '#a27a35', '#3b332c'].map(hex)

type Form = 'gable' | 'halfHip' | 'hip' | 'mansard' | 'stepped' | 'scrolled' | 'coped'

/** 平面接近矩形（屋顶框与墙对得上）：山墙、角楼这类贴着框的做法才用 */
const squareish = (poly: Site['b']['poly'], f: Frame) => poly.length === 4 && area(poly) > 3.9 * f.a * f.b

/** 山墙那一端的墙是否露天 */
function openEnds(poly: Site['b']['poly'], f: Frame, win: boolean[]): [boolean, boolean] {
  const out: [boolean, boolean] = [false, false]
  for (let i = 0; i < poly.length; i++) {
    const e = edgeFrame(poly, i)
    const d = e.v[0] * f.u[0] + e.v[1] * f.u[1]
    if (win[i] && Math.abs(d) > 0.8) out[d > 0 ? 1 : 0] = true
  }
  return out
}

/** 主屋的屋顶；sagging 为塌腰的程度，返回塌腰的屋面（没塌的为 undefined）。折线屋面上立着一排窗屋，不塌 */
function roofOn(c: Ctx, sk: Skin, f: Frame, top: number, k: number, form: Form, tone: number, sagging: number): Sag | undefined {
  const { w } = c
  const over = dialect(c.town).south ? 0.45 : 0.4
  w.gableWin = f.b > 2.3 && f.b * k > 2.2
  w.gableStyle = f.b * k > 3.4 && f.b > 3 ? STYLE.loft : STYLE.attic
  let sag: Sag | undefined
  switch (form) {
    case 'hip':
      hip(w, f, top, k, over, sk.roof)
      break
    case 'halfHip':
      halfHip(w, f, top, k, over, sk.roof, sk.wall, 0.34 + tone * 0.16)
      break
    case 'mansard':
      gable(w, f, top, k, 0.25, sk.roof, sk.wall, 'mansard')
      break
    case 'gable':
      // 檐口一段放缓的飞檐：一部分人家有
      ;({ sag } = gable(w, f, top, k, over, sk.roof, sk.wall, hashOf(tone, 31) > 0.6 && !dialect(c.town).south ? 'flare' : 'straight', 0.6, false, sagging))
      break
    default: {
      w.gableWin = false
      ;({ sag } = gable(w, f, top, k, over * 0.6, sk.roof, sk.wall, 'straight', 0, true, sagging))
      w.gableWin = f.b > 2.1
      const pts = form === 'stepped' ? stepped(f, top, k, f.b > 4 ? 5 : f.b > 2.8 ? 4 : 3) : form === 'scrolled' ? scrolled(f, top, k) : coped(f, top, k)
      for (const e of [-1, 1]) {
        w.c = sk.wall
        gableWall(w, f, e, pts, 0.36, 0.07, top, form === 'coped' || sk.wm !== MAT.brick ? COPING : shade(sk.wall, 1.18), 0.1, 0.06)
      }
    }
  }
  w.gableWin = false
  return sag
}

/** 屋面坡度：同一座城大致相近，每栋略有出入 */
const pitchOf = (c: Ctx, t: number) => (0.86 + t * 0.3) * dialect(c.town).steep

const isRural = ({ use }: Site) => use.ward === 'farm' || use.ward === 'wild' || use.ward === 'suburb' || use.trade === 'peasant'
/** 城外与贫户的矮屋：厚草顶 */
function isCottage(c: Ctx, s: Site): boolean {
  const { b, f, t4, use } = s
  const poor = use.ward === 'slum' || use.trade === 'labourer'
  return b.kind !== 'large' && s.floors <= 1 && f.b < 4.4 && !dialect(c.town).south && t4 > (isRural(s) ? 0.35 : poor ? 0.6 : 0.86)
}
/** floors 层的墙顶 */
const topOf = (c: Ctx, s: Site, floors: number) => s.g1 + floors * c.kit.storey + knee(s.tone)
/** 主体的墙顶（TownKit.eave） */
export const eave = (c: Ctx, s: Site) => (isCottage(c, s) ? s.g1 + 2.55 : topOf(c, s, Math.max(1, s.floors)))

export function house(c: Ctx, s: Site) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g0, g1, base, tone, t2, t3, use } = s
  const large = b.kind === 'large'
  const floors = Math.max(1, s.floors)
  const D = dialect(c.town)
  const rural = isRural(s)
  if (isCottage(c, s)) return cottage(c, s)
  const rich = large || use.trade === 'merchant' || use.trade === 'lord' || use.trade === 'knight' || use.ward === 'noble' || use.ward === 'merchant'
  const sk = rich && !D.south ? skin(c, tone, { ...D.walls, clap: 0, stone: (D.walls.stone ?? 0) + 1.5, brick: (D.walls.brick ?? 0) + 1 }) : skin(c, tone)
  const rect = squareish(b.poly, f)
  const h = (k: number) => hashOf(tone, k)
  const k = pitchOf(c, t2)
  const masonry = masonryOf(sk.wm)
  const flatSite = g1 - g0 < 0.9

  const form: Form = D.south
    ? weigh<Form>({ gable: 5, hip: 4 }, h(32))
    : weigh<Form>(
        {
          gable: 4,
          halfHip: rural ? 3 : 1.4,
          hip: large ? 1.6 : 0.6,
          mansard: f.b > 3.2 && floors > 1 ? (rich ? 1.6 : 0.5) : 0,
          stepped: rect && masonry && floors > 1 ? (sk.wm === MAT.brick ? 5 : rich ? 2.4 : 0.8) : 0,
          scrolled: rect && masonry && floors > 1 && f.b > 2.6 ? (rich ? 2 : 0.5) : 0,
          coped: rect && masonry ? 1.4 : 0,
        },
        h(32),
      )

  if (rect && compound(c, s, sk, form, k, rich, rural)) return

  // 分体：主屋带一截矮翼（矮一层，或是搭出去的披屋）；大宅也有一端升起一座方塔的
  if (rect && f.a > (large ? 5.5 : 4.2) && f.b > 2.2) {
    const tower = large && h(33) < 0.24 && f.a > 7
    const wing = !tower && h(33) < (floors > 1 ? 0.34 : 0.42)
    if (tower || wing) {
      const near = h(34) > 0.5
      const t = tower ? Math.min(0.34, (f.b * 1.7) / (2 * f.a)) : 0.3 + h(35) * 0.14
      const parts = split(b.poly, fac, f.u, near ? t : 1 - t)
      if (parts) {
        const [small, main] = near ? parts : [parts[1], parts[0]]
        body(c, s, sk, main.poly, main.fac, floors, form, k, rich)
        if (tower) {
          const tf = frameOf(small.poly, b.ridge)
          const top = topOf(c, s, floors + 1.25)
          w.c = sk.wall
          w.face = infillOf(sk.wm) | WIN
          walls(w, small.poly, base, top, small.fac)
          w.gableFace = w.face & 63
          hip(w, tf, top, D.south ? 0.5 : 1.9, 0.32, sk.roof)
        } else if (floors > 1) {
          body(c, s, sk, small.poly, small.fac, floors - 1, form === 'hip' ? 'hip' : 'gable', k * 0.96, false)
        } else lean(c, s, sk, small, near ? -1 : 1)
        return
      }
    }
  }
  body(c, s, sk, b.poly, fac, floors, form, k, rich)
  // 角楼：两面临空的墙角上挑出的圆筒
  if (rect && large && floors > 1 && masonry && !D.south && t3 > 0.66 && flatSite) {
    for (let i = 0; i < 4; i++) {
      if (!fac.win[i] || !fac.win[(i + 3) % 4]) continue
      const p = b.poly[i]
      const top = topOf(c, s, floors)
      w.roofFace = MAT.slate
      turret(w, [p[0] + (f.c[0] - p[0]) * 0.05, p[1] + (f.c[1] - p[1]) * 0.05], Math.min(1.15, f.b * 0.28), g1 + storey + 0.3, top + 1.1, 3.4 + f.b * 0.3, sk.wall, sk.wm, ROOF.slate[1])
      break
    }
  }
}

/** 一块完整的体量连同它的附件 */
function body(c: Ctx, s: Site, sk: Skin, poly: Site['b']['poly'], fac: Site['fac'], floors: number, form: Form, k: number, rich: boolean) {
  const { w } = c
  const { storey } = c.kit
  const { b, g0, g1, base, tone, use } = s
  const large = b.kind === 'large'
  const south = dialect(c.town).south
  const h = (n: number) => hashOf(tone, n)
  const f = frameOf(poly, b.ridge)
  const top = topOf(c, s, floors)
  const flatSite = g1 - g0 < 0.9
  const trade = use.trade
  const shopKeeper = trade === 'shopkeeper' || trade === 'baker' || trade === 'butcher' || trade === 'merchant' || use.ward === 'market' || use.ward === 'plaza'
  const shop = fac.door >= 0 && floors >= 2 && !large && (shopKeeper ? h(40) > 0.12 : h(40) > 0.72)
  const wf: WallFac = { win: fac.win, door: fac.door, alt: shop ? (i) => (i === fac.door ? { face: sk.wm | WIN | DOOR, style: STYLE.shop } : null) : undefined }
  w.c = sk.wall
  w.face = sk.wm | WIN
  w.gableFace = sk.wm
  let rf = f
  let proj = 0
  // 晾晒的阁楼：皮匠、织工的顶层是木板的通风层
  const loft = floors >= 2 && ((trade === 'tanner' && h(41) > 0.1) || (trade === 'weaver' && h(41) > 0.72))
  const wt = loft ? top - storey * 0.9 : top
  const jetty = sk.wm === MAT.timber && floors >= 2 && flatSite && f.b > 2.2 && poly.length === 4
  if (jetty) {
    // 木骨架的楼层向临空的几面挑出；三层以上每层再挑一点
    const yj = g0 + storey
    const y2 = floors >= 3 && h(42) > 0.4 ? g0 + storey * 2 : wt
    const up = growEdges(poly, fac.win.map((o) => (o ? 0.32 : 0)))
    const up2 = y2 < wt ? growEdges(poly, fac.win.map((o) => (o ? 0.58 : 0))) : up
    walls(w, poly, base, yj, wf)
    walls(w, up, yj, y2, { win: fac.win, door: -1 })
    soffitRing(w, up, poly, yj, TIMBER_DARK)
    if (up2 !== up) {
      w.c = sk.wall
      w.face = sk.wm | WIN
      walls(w, up2, y2, wt, { win: fac.win, door: -1 })
      soffitRing(w, up2, up, y2, TIMBER_DARK)
    }
    rf = frameOf(up2, b.ridge)
    proj = 0.32
  } else walls(w, poly, base, wt, wf)
  if (loft) {
    const r = proj ? rectOf(rf) : poly
    w.c = shade(TIMBER, 1.05)
    w.face = MAT.board
    w.style = STYLE.vents
    walls(w, r, wt, top)
    w.style = 0
    w.gableFace = MAT.board
  }
  const open = openEnds(poly, f, fac.win)
  // 屋面的坡度（折线屋面另有下限）与屋脊高
  const rk = form === 'mansard' ? Math.max(0.95, k) : k
  const ridge = top + rf.b * rk
  const sag = roofOn(c, sk, rf, top, rk, loft && form !== 'hip' && form !== 'halfHip' ? 'gable' : form, tone, sagOf(s))
  const parapet = form === 'stepped' || form === 'scrolled' || form === 'coped'

  const wall2 = infillOf(sk.wm)
  // 正面升起的小山墙（墙面直接升成山尖，屋脊垂直于主脊）
  const door = fac.door >= 0 ? edgeFrame(poly, fac.door) : null
  let crossAt: number | null = null
  const frontLong = door && Math.abs(door.u[0] * f.u[0] + door.u[1] * f.u[1]) > 0.9
  if (frontLong && !loft && form !== 'mansard' && rf.a > 3.6 && rf.b > 2.2 && h(43) < (large ? 0.6 : 0.24)) {
    const wc = Math.min(rf.b * 0.7, rf.a * 0.36, 2.6)
    crossAt = large && rf.a > 7 ? rf.a * 0.45 * (h(44) > 0.5 ? 1 : -1) : 0
    const sg = door.v[0] * rf.v[0] + door.v[1] * rf.v[1] > 0 ? 1 : -1
    // 只伸到屋脊为止：另一面坡上不露头
    const fc = turned(sub(rf, crossAt, (sg * rf.b) / 2, wc, rf.b / 2))
    w.gableWin = wc > 1.5
    w.gableStyle = STYLE.attic
    // 主脊在这里垂下多少，小山墙的脊也让多少，不从背面露头
    const low = sag?.at(...at(rf, crossAt, 0)) ?? 0
    gable(w, fc, top, Math.min(south ? 0.6 : 1.2, (rf.b * k * 0.94 - low) / wc), 0.3, sk.roof, sk.wall)
    w.gableWin = false
  }

  // 烟囱：贴着山墙或落在屋脊一侧；铁匠、面包房是粗大的作坊烟囱
  const sgn = h(45) > 0.5 ? 1 : -1
  if (trade === 'smith' || trade === 'baker') stack(w, at(rf, rf.a * 0.62 * sgn, rf.b * 0.35), rf, 0.62, top - 1, ridge + 1.3, sk.wm === MAT.stone ? shade(sk.wall, 0.8) : hex('#7d5140'))
  else if (rf.a > 2.4 && h(46) > 0.2) {
    const col = sk.wm === MAT.stone ? shade(sk.wall, 0.86) : undefined
    if (parapet && open.some(Boolean)) chimney(w, rf, (rf.a - 0.62) * (open[1] ? 1 : -1), rf.b * 0.32, top, ridge + 0.7, 0.42, col)
    else chimney(w, rf, rf.a * 0.55 * sgn, rf.b * 0.3 * (h(47) > 0.5 ? 1 : -1), top, ridge + 0.8, 0.42, col)
    if (large && rf.a > 5) chimney(w, rf, -rf.a * 0.55 * sgn, -rf.b * 0.3, top, ridge + 0.8, 0.42, col)
  }
  // 老虎窗：两坡、四坡上是小窗屋；折线屋面的陡坡上是一排平顶窗屋
  if (form === 'mansard') {
    const n = Math.max(1, Math.floor((rf.a * 2 - 1.2) / 2.6))
    const u = 0.2
    for (const sd of [-1, 1]) for (let i = 0; i < n; i++) boxDormer(w, rf, -rf.a + 0.6 + ((rf.a * 2 - 1.2) * (i + 0.5)) / n, sd, rf.b * (1 - u * 0.35), top + rf.b * rk * 0.16, rf.b * 0.3, sk.wall, wall2, ROOF.lead)
  } else if (!south && !loft && rf.b > 2.7 && rf.a > 3 && form !== 'halfHip' && h(48) > (rich ? 0.25 : 0.6)) {
    const sd = h(49) > 0.5 ? 1 : -1
    w.face = wall2
    const n = rf.a > 6.5 ? 3 : rf.a > 4.4 ? 2 : 1
    for (let i = 0; i < n; i++) {
      const ds = n === 1 ? rf.a * 0.18 * -sgn : rf.a * 0.56 * ((2 * i) / (n - 1) - 1)
      if (crossAt !== null && Math.abs(ds - crossAt) < 3) continue
      dormer(w, rf, ds, sd, top, k * 0.96, sk.wall, sk.roof, undefined, sag)
    }
  }
  // 吊货梁：商人、货栈的山墙尖
  if (form !== 'hip' && form !== 'halfHip' && rf.b * rk > 2.6 && (trade === 'merchant' || use.ward === 'harbor' || (rich && !large)) && h(50) > 0.35) {
    const e = open[1] ? 1 : open[0] ? -1 : 0
    if (e) hoist(w, parapet ? { ...rf, a: rf.a + 0.07 } : rf, e, top + rf.b * rk * 0.62, sk.roof)
  }
  if (!door) return
  const upper = sub(door, 0, proj, door.a, 0)
  // 挑窗：讲究的人家二层起一扇木格的凸窗
  if (floors >= 2 && door.a > 2.3 && h(51) < (rich ? 0.5 : 0.14)) {
    const hw = Math.min(0.95, door.a * 0.34)
    const y0 = g1 + storey + 0.35
    const y1 = g1 + storey * (floors >= 3 && h(52) > 0.5 ? 3 : 2) - 0.45
    oriel(w, upper, h(53) > 0.5 && door.a > 3.4 ? door.a * 0.5 * sgn : 0, hw, 0.72, y0, y1, { wall: sk.wm === MAT.timber ? shade(TIMBER, 1.1) : sk.wall, face: sk.wm === MAT.stone ? MAT.stone : MAT.plaster, pane: sk.wm === MAT.timber ? hex('#8a745c') : hex('#c9c0ac'), roof: sk.roof, top: h(54) > 0.5 ? 'gable' : 'pent', corbel: masonryOf(sk.wm) })
  } else if (floors >= 2 && door.a > 2.6 && flatSite && (trade === 'innkeeper' || (south ? h(55) > 0.72 : h(55) > 0.93))) {
    gallery(w, upper, -door.a + 0.2, door.a - 0.2, 0.92, g1 + storey, g1 + storey * 2 - 0.45, null, shade(TIMBER, 0.95), sk.roof)
  }
  // 铺面的篷布与挂牌
  if (shop && flatSite) {
    if (!proj && h(56) > 0.35) awning(w, door, -door.a + 0.35, door.a - 0.35, 0.92, g0 + 2.95, CANVAS[Math.floor(h(57) * CANVAS.length)], h(58) > 0.4 ? 0.34 : 0)
    if (h(59) > 0.35) sign(w, upper, door.a * 0.72 * -sgn, g0 + storey + 0.75, SIGNS[Math.floor(h(60) * SIGNS.length)])
  } else if (trade === 'innkeeper') sign(w, upper, door.a * 0.6, g0 + storey + 0.8, SIGNS[0])
  // 南方、山地的石砌外楼梯
  if (!shop && !proj && floors >= 2 && flatSite && masonryOf(sk.wm) && door.a > 3.2 && h(61) > (south ? 0.62 : 0.9)) outerStair(w, door, -door.a + 0.3, -0.6, 0.9, g0, g1 + storey * 0.9, shade(sk.wall, 0.95))
}

/**
 * 不止一个屋顶的宅子，都收在原来的占地里：
 * 曲尺形（主屋临街，后面或侧前伸出一翼，其余是作院）、双脊（进深大的并排两道屋脊，中间一条天沟）、
 * 盐盒屋（后坡一直拖到底层的檐口）。形制不合适时返回 false
 */
function compound(c: Ctx, s: Site, sk: Skin, form: Form, k: number, rich: boolean, rural: boolean): boolean {
  const { w } = c
  const { b, f, fac, g1, base, tone } = s
  if (fac.door < 0) return false
  const h = (n: number) => hashOf(tone, n)
  const floors = Math.max(1, s.floors)
  const front = edgeFrame(b.poly, fac.door)
  const long = onEaves(front, f)
  const depth = long ? f.b : f.a
  const back: [number, number] = [-front.v[0], -front.v[1]]
  const pick3 = h(80)
  if (depth > 3.4 && front.a > 3 && pick3 < (rural || rich ? 0.46 : 0.26)) {
    // 乡下的翼有一半朝前，围出屋前的场院；街上的都在后面
    const forward = rural && fac.win.every(Boolean) && h(81) < 0.5
    const dir = forward ? front.v : back
    const parts = ell({ poly: b.poly, fac }, dir, Math.min(0.62, 4.9 / (2 * depth)), Math.min(0.5, (3.6 + h(82) * 1.2) / (2 * front.a)), h(83) > 0.5 ? 1 : -1)
    if (parts) {
      const { main, wing } = parts
      const low = floors > 1 && h(84) < 0.55 ? floors - 1 : floors
      if (forward) main.fac.door = -1
      else wing.fac.door = -1
      body(c, s, sk, main.poly, main.fac, floors, form === 'mansard' && depth < 4 ? 'gable' : form, k, rich)
      const yw = topOf(c, s, low) + (low < floors ? 0.3 : -0.12)
      const barn = !forward && low === 1 && h(85) < 0.4
      w.c = barn ? shade(TIMBER, 1.08) : sk.wall
      w.face = (barn ? MAT.board : sk.wm) | WIN
      walls(w, wing.poly, base, yw, wing.fac)
      w.gableFace = barn ? MAT.board : sk.wm
      // 翼的屋脊垂直于主屋：里头一端伸进主屋的屋面，两顶相交成天沟
      const roof = wingRoof(frameOf(wing.poly, b.ridge), dir, 1, frameOf(main.poly, b.ridge).b * 0.9)
      w.gableWin = roof.b > 1.6 && !barn
      w.gableStyle = STYLE.attic
      gable(w, roof, yw, k * 0.97, 0.36, sk.roof, w.c)
      w.gableWin = false
      return true
    }
  }
  if (f.b > 3.9 && floors > 1 && pick3 > 0.46 && pick3 < 0.72 && form !== 'mansard' && form !== 'hip') {
    // 双脊：山墙朝街时成一对并肩的山尖
    const parts = split(b.poly, fac, f.v, 0.5)
    if (parts) {
      const own = parts[0].fac.door >= 0 ? 0 : 1
      parts.forEach((p, i) => {
        if (i !== own) p.fac.door = -1
        body(c, s, sk, p.poly, p.fac, floors, form, k * 1.08, rich)
      })
      return true
    }
  }
  if (f.b > 3 && form === 'gable' && pick3 > 0.72 && long) {
    // 盐盒屋：后面一条矮屋接着主坡往下拖
    const parts = split(b.poly, fac, back, 0.68)
    if (!parts) return false
    const [main, rear] = parts
    rear.fac.door = -1
    const top = topOf(c, s, floors)
    const d = depth * 2 * 0.32
    const lo = Math.max(g1 + 2.1, top - 0.1 - d * k)
    if (top - lo < 0.5) return false
    body(c, s, sk, main.poly, main.fac, floors, 'gable', k, rich)
    const e = edgeFrame(rear.poly, edgeFacing(rear.poly, back))
    const lf = sub(e, 0, -d / 2, e.a, d / 2)
    w.c = sk.wall
    w.face = sk.wm | WIN
    walls(w, rear.poly, base, lo, rear.fac)
    leanToEnds(w, lf, lo, top - 0.1, lo, sk.wall, sk.wm)
    leanTo(w, lf, top - 0.1, lo, 0.35, sk.roof, 0.24)
    return true
  }
  return false
}

/** 搭在主屋一端的披屋：单坡，高的一边靠着主屋；end 为它在主屋的哪一端（框的 ∓u） */
function lean(c: Ctx, s: Site, sk: Skin, part: { poly: Site['b']['poly']; fac: Site['fac'] }, end: number) {
  const { w } = c
  const { f, g1, base, tone } = s
  const q = frameOf(part.poly, s.b.ridge)
  // v 指向外端：高的一边（−v）贴着主屋
  const v: [number, number] = [f.u[0] * end, f.u[1] * end]
  const along = Math.abs(q.u[0] * v[0] + q.u[1] * v[1]) > 0.5
  const lf: Frame = { c: q.c, u: [v[1], -v[0]], v, a: along ? q.b : q.a, b: along ? q.a : q.b }
  const lo = g1 + 2.15
  const hi = Math.min(g1 + c.kit.storey + lf.a * 0.5, lo + lf.b * 2 * 0.62)
  const board = hashOf(tone, 36) > 0.5
  w.c = board ? shade(TIMBER, 1.1) : sk.wall
  w.face = (board ? MAT.board : sk.wm) | WIN
  walls(w, part.poly, base, lo, { win: [], door: part.fac.door })
  leanToEnds(w, lf, lo, hi, lo, w.c, w.face & 63)
  leanTo(w, lf, hi, lo, 0.3, sk.roof, 0.2)
}

/** 茅屋：低矮的墙，厚草顶（两坡、半截四坡、四坡），一头常带牲口棚 */
function cottage(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, fac, base, tone, t2 } = s
  const D = dialect(c.town)
  const sk = skin(c, tone, { timber: 2, plaster: 4, stone: (D.walls.stone ?? 0) > 2 ? 5 : 1.5, clap: (D.walls.clap ?? 0) > 1 ? 3 : 0.6 })
  const wm = sk.wm === MAT.timber ? MAT.plaster : sk.wm
  const roof = pick(ROOF.thatch, hashOf(tone, 26))
  w.roofFace = MAT.thatch
  w.roofTh = 0.44
  w.gableFace = wm
  const top = eave(c, s)
  const k = 1.1 + t2 * 0.22
  const byre = f.a > 4.4 && squareish(b.poly, f) && hashOf(tone, 27) > 0.55 ? split(b.poly, fac, f.u, 0.64) : null
  w.c = sk.wall
  w.face = wm | WIN
  if (byre) {
    // 人住的一头抹灰或石砌，牲口的一头是木板
    walls(w, byre[0].poly, base, top, byre[0].fac)
    w.c = shade(TIMBER, 1)
    w.face = MAT.board | WIN
    walls(w, byre[1].poly, base, top, { win: [], door: byre[1].fac.door })
  } else walls(w, b.poly, base, top, fac)
  const form = weigh({ gable: 3, half: 4, hip: 2 }, hashOf(tone, 28))
  if (form === 'gable') gable(w, f, top, k, 0.5, roof, sk.wall, 'straight', 0.6, false, sagOf(s))
  else if (form === 'half') halfHip(w, f, top, k, 0.5, roof, sk.wall, 0.5)
  else hip(w, f, top, k, 0.5, roof)
  if (hashOf(tone, 29) > 0.3) chimney(w, f, f.a * (byre ? -0.1 : 0.55), 0, top, top + f.b * k + 0.75, 0.45, sk.wm === MAT.stone ? shade(sk.wall, 0.86) : undefined)
}
