/**
 * 和式建筑：町家（格子的正面、庇）、茅葺的农家、武家屋敷与土藏，寺院的堂（入母屋、深出檐）与回廊，
 * 神社的本殿（高床、桧皮葺的切妻顶、千木与鲣木）与拜殿，天守（石垣、层层收分的白壁与出檐、千鸟破风、鯱）、
 * 橹、五重塔与鸟居。纯函数，在 Worker 中运行。
 */
import { clamp } from '../../../../gen/util'
import { centroid, type P } from '../../../../settlement/geom'
import { MAT, STYLE, WIN, at, block, cap, circle, gable, hip, irimoya, lathe, prism, leanTo, rectOf, shade, skirt, slab, strip, sub, taper, tent, tube, turned, walls, type Frame, type RGB } from '../../../../render/town3d/mesh'
import { finial, hashOf, type Site } from '../../../../render/town3d/kit'
import { house, ridgeTile } from './houses'
import { hallEA, podium } from '../../eastern/town3d/buildings'
import { mid, type Group } from '../../../../render/town3d/groups'
import { GILT, PLASTER, ROOF, STONE, TIMBER_DARK, VERMILION, WOOD_DARK, WOOD_WA, hex, pick, type Ctx } from '../../../../render/town3d/shared'

/** 石垣的石色 */
const ISHIGAKI = hex('#8c877c')
/** 天守的下见板（黑漆的木板壁） */
const BLACK_BOARD = hex('#2e2c2b')

export function wa(c: Ctx, s: Site, g: Group | null) {
  if (g && part(c, s, g)) return
  switch (s.b.kind) {
    case 'torii':
      return torii(c, s)
    case 'house':
    case 'large':
      return house(c, s)
    case 'keep':
      return tenshu(c, s.f, s.base, s.g1, s.f.b * 2 < 9 ? 3 : 5, clamp(4 + s.f.b * 0.5, 5, 9), s.t3 > 0.5)
    case 'tower':
      return yagura(c, s)
    case 'pagoda':
      return Math.min(s.f.a, s.f.b) * 2 >= 5.5 ? gojunoto(c, s) : azumaya(c, s)
    case 'temple':
      return temple(c, s)
    default:
      return hallKind(c, s, g)
  }
}

/** 一座城的寺多用同一种素木：新的偏褐、旧的偏灰黑 */
const teraWood = (c: Ctx): RGB => (c.town.seed > 0.5 ? WOOD_DARK : WOOD_WA)

// —————————————————————— 寺院的堂、回廊，神社 ——————————————————————

function hallKind(c: Ctx, s: Site, g: Group | null = null) {
  const { w } = c
  const { b, f, g1, base, tone, t3 } = s
  if (b.part?.endsWith('.sanmon') || b.part === 'romon') return sanmon(c, s)
  if (b.part === 'tera.mon') return yakuimon(c, s)
  if (b.part?.endsWith('.shoro')) return shoro(c, s)
  const sha = b.part === 'haiden' || b.part === 'heiden' || b.part === 'kagura'
  const shrine = sha || /殿|社|回廊/.test(b.role ?? '')
  const lacquer = sha ? !!g && shrineStyle(g).red : shrine
  const kuri = b.part === 'tera.kuri'
  const roof = shrine ? pick(ROOF.shingle, tone) : pick(ROOF.kawara, tone)
  const roofFace = shrine ? MAT.shingle : MAT.tileEast
  if (f.b < 2.5 && f.a > f.b * 2.6) {
    // 回廊：一面连子窗、一面敞开的廊
    podium(c, f, 0.25, base, g1 + 0.3, STONE)
    const top = g1 + 0.3 + 2.9
    w.c = shrine || t3 > 0.5 ? VERMILION : WOOD_WA
    w.face = MAT.hall | WIN
    w.style = STYLE.arcade
    walls(w, rectOf(f), g1 + 0.3, top, { win: [true, false, true, false], door: -1 })
    w.style = 0
    w.roofFace = roofFace
    w.roofTh = 0.24
    w.gableFace = MAT.plaster
    w.soffit = MAT.rafter
    gable(w, f, top, 0.5, 0.75, roof, PLASTER, 'curved', 0.4)
    return
  }
  const ph = clamp(0.3 + f.b * 0.06, 0.35, 1)
  podium(c, f, 0.6, base, g1 + ph, STONE)
  hallEA(c, {
    f,
    y0: g1 + ph,
    col: lacquer ? VERMILION : sha ? WOOD_WA : b.part ? teraWood(c) : t3 > 0.6 ? WOOD_DARK : WOOD_WA,
    roof,
    roofFace,
    // 庫裏：高大的切妻，白壁的山墙是它的正面
    form: f.b < 2.6 || kuri || b.part === 'heiden' ? 'gable' : 'irimoya',
    wallH: clamp(2.9 + f.b * 0.22, 3, 5.2),
    k: kuri ? 0.8 : 0.6,
    over: clamp(1 + f.b * 0.16, 1.1, 2.6),
    dg: f.b >= 4 ? 0.45 : 0,
    upturn: clamp(f.b * 0.035, 0.1, 0.3),
    ribs: f.b >= 3.2 ? 0.12 : 0,
    gableCol: PLASTER,
    // 楼门、仁王门一类进深大的门：重檐
    double: !b.part && f.b >= 3.2 && f.a < f.b * 1.6 && f.b < 5 && hashOf(tone, 7) > 0.4,
    open: [true, true, true, true],
  })
}

function temple(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  // 祠：石台上一座小小的社
  if (Math.max(f.a, f.b) < 1.6) {
    w.c = STONE
    w.face = MAT.stone
    prism(w, rectOf(f, 0.1), base, g1 + 0.5)
    const sf: Frame = { ...f, a: f.a * 0.6, b: f.b * 0.6 }
    w.c = WOOD_WA
    w.face = MAT.board
    walls(w, rectOf(sf), g1 + 0.5, g1 + 1.25)
    w.roofFace = MAT.shingle
    w.roofTh = 0.07
    w.gableFace = MAT.board
    gable(w, sf, g1 + 1.25, 0.8, 0.3, pick(ROOF.shingle, tone), WOOD_WA, 'curved', 0.6)
    return
  }
  const shrine = b.part === 'honden' || /本殿|奥社|摄社|社$/.test(b.role ?? '')
  if (shrine) return honden(c, s, null)
  const garan = b.part?.startsWith('garan.')
  // 本堂、金堂：石坛上的入母屋大殿，出檐深远
  const ph = clamp(0.5 + f.b * 0.07, 0.6, 1.5)
  podium(c, f, 0.9, base, g1 + ph, STONE)
  hallEA(c, {
    f,
    y0: g1 + ph,
    // 奈良式的伽蓝朱柱白壁，后世的寺素木
    col: garan ? VERMILION : teraWood(c),
    roof: pick(ROOF.kawara, tone),
    roofFace: MAT.tileEast,
    form: 'irimoya',
    wallH: clamp(3.2 + f.b * 0.3, 3.4, 6.5),
    k: 0.66,
    over: clamp(1.3 + f.b * 0.2, 1.5, 3.4),
    dg: f.b >= 3.5 ? 0.6 : 0,
    upturn: clamp(f.b * 0.04, 0.12, 0.4),
    ribs: 0.14,
    gableCol: PLASTER,
    // 金堂、佛殿有裳阶（重檐），本堂、讲堂单檐
    double: b.part === 'garan.kondo' || b.part === 'tera.butsuden' ? f.b >= 5 : !b.part && f.b >= 8,
    porch: f.b >= 6 ? 2 : 0,
    open: [true, true, true, true],
  })
}

/** 神社本殿的样式：流造（最常见）、春日造、神明造 */
interface ShrineStyle {
  form: 'nagare' | 'kasuga' | 'shinmei'
  /** 朱漆（否则素木） */
  red: boolean
}
function shrineStyle(g: Group): ShrineStyle {
  const hit = g.memo.get('shrine') as ShrineStyle | undefined
  if (hit) return hit
  const h = hashOf(g.seed, 11)
  const form = h < 0.6 ? 'nagare' : h < 0.8 ? 'kasuga' : 'shinmei'
  const out: ShrineStyle = { form, red: form === 'kasuga' || (form === 'nagare' && hashOf(g.seed, 12) > 0.55) }
  g.memo.set('shrine', out)
  return out
}

/**
 * 神社的本殿：高床、缘侧一圈，桧皮葺或茅葺的两坡顶，朝拜殿的一面是正面。
 * 流造：正面的屋面顺势向前伸长，成向拜；春日造：山墙朝前、正面接一段披檐，脊上有千木与鲣木；
 * 神明造：直线的屋面、素木，千木与鲣木最全
 */
function honden(c: Ctx, s: Site, g: Group | null) {
  const { w } = c
  const { g1, base, tone } = s
  const st: ShrineStyle = g ? shrineStyle(g) : { form: 'nagare', red: tone > 0.5 }
  const { form } = st
  // 正面：朝拜殿的方向；没有拜殿的小社取平面的一侧
  let f = s.f
  const hd = g?.of('haiden')[0]
  const to = hd ? mid(hd.poly) : null
  const d: P = to ? [to[0] - f.c[0], to[1] - f.c[1]] : f.v
  const du = d[0] * f.u[0] + d[1] * f.u[1]
  const dv = d[0] * f.v[0] + d[1] * f.v[1]
  if (Math.abs(du) > Math.abs(dv)) f = turned(f)
  // v 指向正面
  if (d[0] * f.v[0] + d[1] * f.v[1] < 0) f = { ...f, u: [-f.u[0], -f.u[1]], v: [-f.v[0], -f.v[1]] }
  // 向拜占去正面的一段
  const pd = form === 'shinmei' ? 0 : f.b * 0.24
  const body = sub(f, 0, -pd, f.a, f.b - pd)
  const col = st.red ? VERMILION : shade(WOOD_WA, 1.25)
  const fl = g1 + clamp(0.8 + f.b * 0.12, 0.9, 1.8)
  // 床下：收进去的束柱一圈（暗处）
  w.c = WOOD_DARK
  w.face = MAT.board
  walls(w, rectOf(body, -0.4), base, fl)
  // 缘侧：挑出的一圈板台与栏杆
  w.c = col
  w.face = MAT.plain
  block(w, rectOf(body, 0.7), fl - 0.2, fl)
  w.c = shade(col, 0.9)
  const rr = rectOf(body, 0.63)
  for (let e = 0; e < 4; e++) block(w, strip(rr[e], rr[(e + 1) % 4], 0.05), fl + 0.5, fl + 0.6)
  // 正面的木阶
  const sw = Math.min(1.3, f.a * 0.4)
  w.c = shade(col, 0.95)
  for (let i = 0; i < 4; i++) block(w, rectOf(sub(body, 0, body.b + 0.7 + (i + 0.5) * 0.32, sw, 0.16)), g1 - 0.1, fl - ((i + 1) * (fl - g1)) / 5)
  const top = fl + clamp(2.4 + f.b * 0.28, 2.6, 4.4)
  w.c = col
  w.face = MAT.hall | WIN
  w.style = STYLE.lattice
  walls(w, rectOf(body), fl, top, { win: [false, false, true, false], door: -1 })
  w.style = 0
  const roof = pick(ROOF.shingle, tone)
  w.roofFace = form === 'shinmei' ? MAT.thatch : MAT.shingle
  w.roofTh = form === 'shinmei' ? 0.42 : 0.28
  w.gableFace = st.red ? MAT.plaster : MAT.board
  w.soffit = MAT.rafter
  const gcol = st.red ? PLASTER : col
  const over = clamp(0.7 + f.b * 0.18, 0.8, 1.7)
  const k = form === 'shinmei' ? 0.9 : 0.8
  // 春日造山墙朝前：屋脊沿 v
  const rf = form === 'kasuga' ? turned(body) : body
  const r = gable(w, rf, top, k, over, form === 'shinmei' ? pick(ROOF.thatch, tone) : roof, gcol, form === 'shinmei' ? 'straight' : 'curved', form === 'shinmei' ? 0.9 : 0.6)
  if (pd > 0) {
    // 向拜：檐柱两根（大的四根），屋面自主屋檐口（流造）或山墙前（春日造）缓缓伸出
    const depth = pd + over * 0.5
    const y1 = form === 'nagare' ? top - over * 0.28 : top + 0.15
    const y0 = y1 - depth * 0.62
    const pf = sub(f, 0, body.b - pd + over * (form === 'nagare' ? 0.45 : 0) + depth, form === 'nagare' ? f.a * 0.62 : body.a, depth)
    w.roofFace = MAT.shingle
    w.roofTh = 0.22
    leanTo(w, pf, y1, y0, 0.45, roof, 0.35)
    w.c = col
    w.face = MAT.plain
    const n = f.a > 3.6 ? 4 : 2
    for (let i = 0; i < n; i++) tube(w, at(pf, (-1 + (2 * i) / (n - 1)) * pf.a * 0.92, pf.b - 0.25), 0.13, 0.12, g1 - 0.1, y0 + 0.1, 6)
    block(w, rectOf(sub(pf, 0, pf.b - 0.25, pf.a, 0.1)), y0 - 0.25, y0)
  }
  // 脊上：流造只有箱栋；春日造一对千木、两三根鲣木；神明造五到九根
  w.c = WOOD_DARK
  w.face = MAT.plain
  block(w, rectOf(sub(rf, 0, 0, rf.a + 0.4, 0.14)), r.yr - 0.1, r.yr + 0.2)
  if (form === 'nagare') return
  const n = form === 'kasuga' ? 2 : clamp(Math.round(rf.a / 0.7) | 1, 5, 9)
  for (let i = 0; i < n; i++) block(w, rectOf(sub(rf, (-1 + (2 * (i + 0.5)) / n) * rf.a * 0.8, 0, 0.13, 0.55)), r.yr + 0.2, r.yr + 0.46)
  w.c = st.red ? shade(GILT, 0.9) : shade(col, 0.9)
  for (const e of [-1, 1])
    for (const sd of [-1, 1]) {
      const x = e * (rf.a + 0.35)
      slab(w, at(rf, x, -sd * 0.55), at(rf, x, sd * 1.05), 0.07, r.yr - 0.35, r.yr + 1.55, 0.2)
    }
}

// —————————————————————— 山门、钟楼 ——————————————————————

/** 三门、楼门、中门：下层三间敞开、两侧是立仁王的隔间，上层一圈缘与栏杆，入母屋顶 */
function sanmon(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const red = b.part === 'garan.sanmon' || b.part === 'romon'
  const col = red ? VERMILION : teraWood(c)
  const y0 = g1 + 0.4
  podium(c, f, 0.7, base, y0, STONE)
  const h1 = clamp(2.9 + f.b * 0.35, 3.2, 4.6)
  const y1 = y0 + h1
  const r = clamp(f.b * 0.07, 0.16, 0.3)
  const A = f.a - r
  const B = f.b - r
  w.c = col
  w.face = MAT.plain
  for (const x of [-1, -0.36, 0.36, 1]) for (const y of [-1, 0, 1]) tube(w, at(f, x * A, y * B), r, r * 0.94, y0, y1, 8)
  // 两侧的隔间
  w.c = red ? PLASTER : shade(col, 1.1)
  w.face = MAT.lattice
  for (const sd of [-1, 1]) walls(w, rectOf(sub(f, sd * A * 0.68, 0, A * 0.3, B * 0.94)), y0, y1 - 0.3)
  w.c = col
  w.face = MAT.hall
  block(w, rectOf(f), y1 - 0.4, y1)
  // 腰组与缘
  w.face = MAT.dougong
  w.style = 3
  walls(w, rectOf(f, 0.25), y1, y1 + 0.45)
  w.style = 0
  w.face = MAT.plain
  block(w, rectOf(f, 0.7), y1 + 0.45, y1 + 0.6)
  w.face = MAT.lattice
  const q = rectOf(f, 0.62)
  walls(w, q, y1 + 0.6, y1 + 1.3)
  walls(w, [...q].reverse(), y1 + 0.6, y1 + 1.3)
  hallEA(c, {
    f: { ...f, a: f.a - 0.25, b: f.b - 0.25 },
    y0: y1 + 0.6,
    col,
    roof: pick(b.part === 'romon' ? ROOF.shingle : ROOF.kawara, tone),
    roofFace: b.part === 'romon' ? MAT.shingle : MAT.tileEast,
    form: 'irimoya',
    wallH: 2.3,
    k: 0.62,
    over: clamp(1.4 + f.b * 0.2, 1.6, 2.6),
    dg: 0.5,
    upturn: 0.3,
    ribs: 0.13,
    gableCol: PLASTER,
    open: [true, true, true, true],
  })
}

/** 药医门、四脚门：四根柱托着一座切妻顶，中间一道门扇 */
function yakuimon(c: Ctx, s: Site) {
  const { w } = c
  const { f, g1, base, tone } = s
  podium(c, f, 0.3, base, g1 + 0.2, STONE)
  const a = Math.min(f.a, 2.9)
  const b = Math.min(f.b, 1.3)
  const top = g1 + 3.6
  w.c = teraWood(c)
  w.face = MAT.plain
  for (const x of [-1, 1]) for (const y of [-1, 1]) tube(w, at(f, x * a, y * b), 0.2, 0.18, g1 + 0.2, top, 8)
  block(w, rectOf(sub(f, 0, 0, a + 0.5, 0.14)), top - 0.55, top - 0.2)
  w.c = shade(teraWood(c), 0.85)
  w.face = MAT.board
  for (const x of [-1, 1]) block(w, rectOf(sub(f, x * a * 0.72, b * 0.3, a * 0.28, 0.06)), g1 + 0.25, top - 0.6)
  // 两旁的袖塀接到院墙
  if (f.a > a + 0.6) {
    w.c = PLASTER
    w.face = MAT.plaster
    for (const x of [-1, 1]) prism(w, rectOf(sub(f, (x * (a + f.a)) / 2, 0, (f.a - a) / 2, 0.15)), base, g1 + 2.2)
  }
  w.roofFace = MAT.tileEast
  w.roofTh = 0.24
  w.gableFace = MAT.board
  w.soffit = MAT.rafter
  gable(w, sub(f, 0, 0, a, b), top, 0.62, 0.95, pick(ROOF.kawara, tone), WOOD_DARK, 'curved', 0.7)
}

/** 钟楼：石坛上四根略向内倾的柱子，当中悬一口梵钟，切妻或入母屋的瓦顶 */
function shoro(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const y0 = g1 + 0.9
  w.c = STONE
  w.face = MAT.stone
  taper(w, rectOf(f, 0.5), rectOf(f, 0.2), base, y0)
  cap(w, rectOf(f, 0.2), y0)
  const col = b.part === 'garan.shoro' ? VERMILION : teraWood(c)
  const A = Math.min(f.a, 2.2)
  const B = Math.min(f.b, 2.2)
  const pf: Frame = { ...f, a: A * 0.86, b: B * 0.86 }
  const top = y0 + 3.4
  w.c = col
  w.face = MAT.plain
  for (const p of rectOf(pf)) tube(w, p, 0.19, 0.17, y0, top, 8)
  for (const y of [y0 + 0.5, top - 0.5]) for (let e = 0; e < 4; e++) block(w, strip(rectOf(pf)[e], rectOf(pf)[(e + 1) % 4], 0.08), y, y + 0.24)
  block(w, rectOf(sub(pf, 0, 0, pf.a, 0.12)), top - 0.25, top)
  // 梵钟
  w.c = hex('#54655a')
  w.face = MAT.metal
  lathe(w, f.c, top - 1.95, [[0.52, 0], [0.5, 0.25], [0.46, 0.95], [0.3, 1.32], [0.08, 1.42], [0.08, 1.7]], 10)
  w.roofFace = MAT.tileEast
  w.roofTh = 0.24
  w.gableFace = MAT.plaster
  w.soffit = MAT.rafter
  irimoya(w, pf, top, 0.66, 1.3, pick(ROOF.kawara, tone), PLASTER, 'curved', { upturn: 0.25, ribs: 0.11 })
}
// —————————————————————— 天守、橹 ——————————————————————

/**
 * 天守：石垣上逐层收分的几重（每重一圈出檐，隔一重在长面上起千鸟破风），顶层入母屋，脊两端立鯱。
 * f 为天守台的框，ish 为石垣高；black 为下见板张（黑），否则白壁
 */
function tenshu(c: Ctx, f: Frame, base: number, g1: number, tiers: number, ish: number, black: boolean, small = false) {
  const { w } = c
  const roof = ROOF.kawara[1]
  // 石垣：下大上小，略带弧度（分两段收）
  const spread = Math.max(1.2, ish * 0.32)
  w.c = ISHIGAKI
  w.face = MAT.stone
  taper(w, rectOf(f, spread), rectOf(f, spread * 0.3), base, g1 + ish * 0.55)
  taper(w, rectOf(f, spread * 0.3), rectOf(f), g1 + ish * 0.55, g1 + ish)
  cap(w, rectOf(f), g1 + ish)
  w.roofFace = MAT.tileEast
  w.roofTh = 0.28
  w.soffit = MAT.rafter
  w.gableFace = MAT.plaster
  const side = Math.min(f.a, f.b)
  const step = (side * 0.62) / Math.max(1, tiers - 1)
  let y = g1 + ish
  for (let i = 0; i < tiers; i++) {
    const t: Frame = { ...f, a: f.a - step * i - 0.25, b: f.b - step * i - 0.25 }
    const h = (i === 0 ? 4 : 3.3) * (small ? 0.88 : 1)
    // 墙：白壁；下见板张的下半是黑漆木板
    if (black) {
      w.c = BLACK_BOARD
      w.face = MAT.board
      walls(w, rectOf(t), y - 0.05, y + h * 0.55)
      w.c = PLASTER
      w.face = MAT.plaster | WIN
      w.style = STYLE.slit
      walls(w, rectOf(t), y + h * 0.55, y + h, { win: [true, true, true, true], door: -1 })
    } else {
      w.c = PLASTER
      w.face = MAT.plaster | WIN
      w.style = STYLE.slit
      walls(w, rectOf(t), y - 0.05, y + h, { win: [true, true, true, true], door: -1 })
    }
    w.style = 0
    y += h
    const over = 1.25 + (tiers - i) * 0.08
    if (i === tiers - 1) {
      const r = irimoya(w, t, y, 0.62, over, roof, PLASTER, 'curved', { upturn: 0.3, ribs: 0.13 })
      ridgeTile(c, t, r.r, r.yr, roof)
      // 鯱
      w.c = GILT
      w.face = MAT.gilt
      for (const e of [-1, 1]) {
        const p = at(t, e * (r.r - 0.1), 0)
        lathe(w, p, r.yr + 0.3, [[0.2, 0], [0.26, 0.25], [0.1, 0.75], [0, 1]], 6)
      }
      return
    }
    const rise = step * 0.48 + 0.2
    const ye = skirt(w, t, y, over, step, y + rise, roof, 'curved', { upturn: 0.3, ribs: 0.13 })
    // 千鸟破风：出檐上三角形的小山墙，隔一重设在长面或短面
    const onLong = i % 2 === 0
    const span = onLong ? t.a : t.b
    const depthHalf = (step + over * 0.55) / 2
    const wc = Math.min(span * 0.34, 3.4) * (small ? 0.8 : 1)
    if (wc > 1.1 && !(small && i > 0)) {
      for (const sd of [-1, 1]) {
        const inner = (onLong ? t.b : t.a) - step
        const ctr = onLong ? at(t, 0, sd * (inner + depthHalf)) : at(t, sd * (inner + depthHalf), 0)
        const u: P = onLong ? [t.v[0] * sd, t.v[1] * sd] : [t.u[0] * sd, t.u[1] * sd]
        const gf: Frame = { c: ctr, u, v: [-u[1], u[0]], a: depthHalf, b: wc }
        w.gableWin = false
        gable(w, gf, ye + 0.25, Math.min(0.95, (rise + 2.2) / wc), 0.25, roof, PLASTER, 'curved', 0.5)
      }
    }
    y += rise
  }
}

function yagura(c: Ctx, s: Site) {
  const { f, g1, base, t3 } = s
  // 橹：矮石垣上的两重
  tenshu(c, f, base, g1, 2, Math.min(4.5, 2 + Math.min(f.a, f.b) * 0.4), t3 > 0.6, true)
}

/** 天守群的共同量：石垣高、黑白、重数 */
interface Castle {
  ish: number
  black: boolean
  tiers: number
  g1: number
}
function castleOf(c: Ctx, g: Group): Castle | null {
  if (g.memo.has('castle')) return g.memo.get('castle') as Castle | null
  const main = g.of('tenshu')[0]
  let out: Castle | null = null
  if (main) {
    let g1 = -Infinity
    for (const p of main.poly) g1 = Math.max(g1, c.H(p[0], p[1]))
    let a = 0
    for (let i = 0; i < main.poly.length; i++) a = Math.max(a, Math.hypot(main.poly[i][0] - main.poly[(i + 1) % main.poly.length][0], main.poly[i][1] - main.poly[(i + 1) % main.poly.length][1]))
    // 重数：大天守的台上叠着几块逐层收小的平面（生成器给的）
    const tiers = clamp(g.of('tenshuTier').length + 1, 3, 5)
    out = { ish: clamp(4.5 + a * 0.16, 6, 10), black: g.seed > 0.55, tiers, g1 }
  }
  g.memo.set('castle', out)
  return out
}

function part(c: Ctx, s: Site, g: Group): boolean {
  const p = s.b.part!
  if (p === 'honden') {
    honden(c, s, g)
    return true
  }
  const k = castleOf(c, g)
  if (!k) return false
  const { f, base } = s
  switch (p) {
    case 'tenshu':
      tenshu(c, f, base, k.g1, k.tiers, k.ish, k.black)
      return true
    case 'tenshuTier':
    case 'tierSmall':
      // 逐层收小的平面只是生成器给二维图的示意：立体由大天守一并搭出
      return true
    case 'kotenshu':
      tenshu(c, f, base, k.g1, 3, k.ish, k.black, true)
      return true
    case 'tsuke':
      tenshu(c, f, base, k.g1, 2, k.ish * 0.85, k.black, true)
      return true
    case 'watari': {
      // 渡橹：石垣上一段白壁的廊，连着大小天守
      const { w } = c
      w.c = ISHIGAKI
      w.face = MAT.stone
      const sp = k.ish * 0.2
      taper(w, rectOf(f, sp), rectOf(f), base, k.g1 + k.ish)
      w.c = PLASTER
      w.face = MAT.plaster | WIN
      w.style = STYLE.slit
      walls(w, rectOf(f), k.g1 + k.ish, k.g1 + k.ish + 3.4, { win: [true, true, true, true], door: -1 })
      w.style = 0
      w.roofFace = MAT.tileEast
      w.roofTh = 0.26
      w.soffit = MAT.rafter
      w.gableFace = MAT.plaster
      hip(w, f, k.g1 + k.ish + 3.4, 0.55, 0.9, ROOF.kawara[1], 'curved', { upturn: 0.15 })
      return true
    }
  }
  return false
}

// —————————————————————— 五重塔、亭、鸟居 ——————————————————————

/** 五重塔：方形，五重深远的出檐逐层略收，顶上相轮 */
function gojunoto(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const ct = centroid(b.poly)
  const r0 = Math.min(f.a, f.b)
  const ph = Math.atan2(f.u[1] + f.v[1], f.u[0] + f.v[0])
  const roof = pick(ROOF.kawara, tone)
  const col = b.part === 'garan.pagoda' || (!b.part && hashOf(tone, 3) > 0.75) ? VERMILION : WOOD_DARK
  w.c = STONE
  w.face = MAT.stone
  prism(w, circle(ct, r0 * 1.25 * Math.SQRT2, 4, ph), base, g1 + 0.9)
  w.soffit = MAT.rafter
  w.roofFace = MAT.tileEast
  w.roofTh = 0.22
  let y = g1 + 0.9
  const tiers = 5
  for (let i = 0; i < tiers; i++) {
    const r = r0 * 0.62 * (1 - i * 0.075)
    const h = i === 0 ? 3.6 : 2.5
    const sq: Frame = { c: ct, u: f.u, v: f.v, a: r, b: r }
    w.c = col
    w.face = MAT.hall | WIN
    w.style = STYLE.lattice
    walls(w, rectOf(sq), y - 0.05, y + h, { win: [i === 0, i === 0, i === 0, i === 0], door: -1 })
    w.style = 0
    // 斗拱：墙顶一圈
    w.face = MAT.dougong
    w.style = 3
    walls(w, rectOf(sq, 0.3), y + h - 0.45, y + h)
    w.style = 0
    y += h
    const eo = (2.1 + r0 * 0.16) * (1 - i * 0.05)
    const last = i === tiers - 1
    tent(w, ct, 4, ph, (r + 0.3 + eo) * Math.SQRT2, y - 0.25, last ? 0 : r * 0.9 * Math.SQRT2, y + (last ? r * 1.1 + 0.6 : 0.75), roof, 'curved', { upturn: 0.3, ribs: 0.11 })
    y += last ? r * 1.1 + 0.6 : 0.75
    if (!last) {
      // 缘：上一重脚下的栏杆台
      w.c = col
      w.face = MAT.plain
      block(w, rectOf(sq, 0.35 - r0 * 0.045), y, y + 0.3)
      y += 0.3
    }
  }
  // 相轮：露盘、九轮、水烟、宝珠
  w.c = hex('#5c5a4a')
  w.face = MAT.metal
  const hs = r0 * 1.5 + 2.5
  const prof: [number, number][] = [[0.42, 0], [0.42, 0.3], [0.12, 0.34]]
  for (let i = 0; i < 9; i++) {
    const yy = 0.6 + (i / 9) * hs * 0.62
    const rr = 0.36 - i * 0.022
    prof.push([0.1, yy], [rr, yy + 0.04], [rr, yy + 0.14], [0.1, yy + 0.18])
  }
  prof.push([0.08, hs * 0.72], [0.2, hs * 0.8], [0.06, hs * 0.92], [0, hs])
  lathe(w, ct, y - 0.2, prof, 8)
}

/** 东屋：四根柱子托着的宝形小顶 */
function azumaya(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const ct = centroid(b.poly)
  const r = Math.min(f.a, f.b)
  const n = b.poly.length >= 6 ? 6 : 4
  const ph = n === 4 ? Math.atan2(f.u[1] + f.v[1], f.u[0] + f.v[0]) : Math.PI / n
  const R = n === 4 ? r * Math.SQRT2 : r
  w.c = STONE
  w.face = MAT.stone
  prism(w, circle(ct, R * 1.02, n, ph), base, g1 + 0.25)
  const top = g1 + 0.25 + 2.3
  w.c = WOOD_WA
  w.face = MAT.plain
  for (const p of circle(ct, R * 0.82, n, ph)) tube(w, p, 0.09, 0.09, g1 + 0.25, top, 6)
  block(w, circle(ct, R * 0.88, n, ph), top - 0.25, top)
  const thatch = hashOf(tone, 4) > 0.5
  w.roofFace = thatch ? MAT.thatch : MAT.shingle
  w.roofTh = thatch ? 0.3 : 0.14
  w.soffit = thatch ? MAT.plain : MAT.rafter
  tent(w, ct, n, ph, R * 1.35 + 0.4, top - 0.2, 0, top + r * 0.9, thatch ? pick(ROOF.thatch, tone) : pick(ROOF.shingle, tone), 'curved')
  finial(w, ct, top + r * 0.85, 0.12, 0.45, TIMBER_DARK, MAT.plain)
}

/** 鸟居（明神鸟居）：两根圆柱，上翘的笠木与岛木，贯与额束 */
function torii(c: Ctx, s: Site) {
  const { w } = c
  const { f, g1, base, b } = s
  // 平面是一道横梁：长向是鸟居的面宽
  const span = f.a * 2
  const half = span * 0.36
  const h = clamp(span * 0.82, 2.2, 9.5)
  const r = h * 0.045 + 0.02
  const top = g1 + h
  const stone = /石/.test(b.role ?? '')
  w.c = stone ? STONE : VERMILION
  w.face = MAT.plain
  for (const sd of [-1, 1]) {
    const p0 = at(f, sd * half, 0)
    // 柱：下粗上细，脚下一圈黑色的根卷
    tube(w, p0, r * 1.08, r * 0.92, base, top - h * 0.1, 8)
    w.c = hex('#262422')
    lathe(w, p0, g1 - 0.05, [[r * 1.25, 0], [r * 1.25, h * 0.06], [r * 1.05, h * 0.065]], 8)
    w.c = stone ? STONE : VERMILION
  }
  // 贯：穿过两柱的横枋，两端出头
  const th = h * 0.055
  block(w, rectOf(sub(f, 0, 0, half * 1.22, r * 0.7)), top - h * 0.3, top - h * 0.3 + th * 1.5)
  // 额束
  block(w, rectOf(sub(f, 0, 0, r * 0.8, r * 0.6)), top - h * 0.3 + th * 1.5, top - h * 0.11)
  // 岛木与笠木：当中平、两端上翘
  const reach = half * 1.42
  for (const [dy, hh, col, bw] of [[0, th * 1.4, stone ? STONE : VERMILION, r * 1.1], [th * 1.4, th * 1.2, stone ? shade(STONE, 0.8) : hex('#2a2725'), r * 1.45]] as const) {
    w.c = col
    const y0 = top - h * 0.1 + dy
    block(w, rectOf(sub(f, 0, 0, half * 0.75, bw)), y0, y0 + hh)
    for (const sd of [-1, 1]) slab(w, at(f, sd * half * 0.75, 0), at(f, sd * reach, 0), bw, y0 + hh, y0 + hh + h * 0.045, hh)
  }
}
