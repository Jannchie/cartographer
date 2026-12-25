/**
 * 西式的公共建筑：按用途分形制——行会大厅（底层拱廊、阶梯山墙、钟亭）、市场的厅、交易所的叠层敞廊、酒馆（前院外廊、连排小山墙）、
 * 大学（石砌、长窗、门楼）、医院（大坡顶上成排的老虎窗）、兵营、酒庄；没有用途的按尺寸给一座厅堂。纯函数，在 Worker 中运行
 */
import type { P } from '../../../../settlement/geom'
import { DOOR, MAT, STYLE, WIN, at, block, crenels, flat, gable, gableWall, grow, halfHip, hip, rectOf, shade, sub, walls, type Frame, type RGB } from '../../../../render/town3d/mesh'
import { chimney, dormer, hashOf, type Site } from '../../../../render/town3d/kit'
import { edgeFacing } from '../../../../render/town3d/groups'
import { cupola, edgeFrame, gallery, oriel, scrolled, sign, stepped } from '../../../../render/town3d/parts'
import { ROOF, STONE_DARK, TIMBER, TIMBER_DARK, hex, type Ctx } from '../../../../render/town3d/shared'
import { dialect, skin } from './look'

/** 屋脊上的小尖塔（与教堂共用，见 buildings.ts） */
type Fleche = (c: Ctx, p: P, y: number, r: number, roof: RGB) => void
const COPING = hex('#b9b0a0')

export function hall(c: Ctx, s: Site, fleche: Fleche) {
  const { f, use } = s
  switch (use.mark) {
    case 'guild':
      return guild(c, s, fleche)
    case 'exchange':
      return exchange(c, s)
    case 'tavern':
      return tavern(c, s)
    case 'school':
      return college(c, s, fleche)
    case 'hospital':
      return hospital(c, s, fleche)
    case 'barracks':
      return barracks(c, s)
    case 'winery':
      return winery(c, s)
  }
  if ((use.ward === 'market' || use.ward === 'plaza') && f.a > 4) return guild(c, s, fleche)
  plain(c, s, fleche)
}

/** 一般的厅：石砌或砖砌的一两层，四坡、半截四坡或带山墙的两坡 */
function plain(c: Ctx, s: Site, fleche: Fleche) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, base, tone, t2 } = s
  const civic = b.kind === 'civic'
  const D = dialect(c.town)
  const sk = skin(c, tone, civic ? { timber: D.south ? 0 : 3, plaster: 3, stone: 3, brick: 1.5 } : { stone: 5, brick: 3, plaster: 2 })
  const floors = Math.max(1, s.floors || (civic && f.b > 4 ? 2 : 1))
  const top = g1 + floors * storey + (civic ? 0.6 : 1.6)
  w.c = sk.wall
  w.face = sk.wm | WIN
  walls(w, b.poly, base, top, fac)
  const sq = f.a - f.b < 1.2
  const k = (sq ? 1.25 : 0.9 + t2 * 0.25) * (D.south ? 0.45 : 1)
  const h = hashOf(tone, 70)
  if (sq || h < 0.35) hip(w, f, top, k, 0.45, sk.roof)
  else if (h < 0.6) halfHip(w, f, top, k, 0.45, sk.roof, sk.wall, 0.4)
  else {
    w.gableWin = f.b > 3
    w.gableStyle = f.b > 4 ? STYLE.loft : STYLE.attic
    gable(w, f, top, k, 0.45, sk.roof, sk.wall)
    w.gableWin = false
  }
  const ridge = top + f.b * k
  if (f.a > 4) chimney(w, f, f.a * 0.6 * (tone > 0.5 ? 1 : -1), f.b * 0.25, top, ridge + 0.9, 0.5)
  if ((civic || f.a > 12) && f.a > 6 && f.b > 3.2 && hashOf(tone, 3) > 0.35) fleche(c, f.c, ridge - 0.6, Math.min(1.1, f.b * 0.22), sk.roof)
  if (f.b > 3.4 && f.a > 5 && !D.south) dormers(c, f, top, k, sk.wall, sk.wm, sk.roof, f.a > 9 ? 3 : 2)
}

function dormers(c: Ctx, f: Frame, top: number, k: number, wall: RGB, wm: number, roof: RGB, n: number, hw = 0.62) {
  const { w } = c
  w.face = wm === MAT.timber || wm === MAT.clap ? MAT.plaster : wm
  for (const sg of [-1, 1]) for (let i = 0; i < n; i++) dormer(w, f, f.a * (n === 1 ? 0 : -0.68 + (1.36 * i) / (n - 1)), sg, top, k, wall, roof, hw)
}

/** 行会大厅、市场的厅：底层一圈敞开的拱廊，楼上是大厅的高窗；两端阶梯或涡卷山墙，脊上一座钟亭 */
function guild(c: Ctx, s: Site, fleche: Fleche) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, base, tone } = s
  const D = dialect(c.town)
  const sk = skin(c, tone, { stone: 4 + (D.walls.stone ?? 0), brick: 2 + (D.walls.brick ?? 0), plaster: 1.5 }, D.south ? undefined : { slate: 5, clay: 4 })
  const big = f.b > 5
  const y1 = g1 + 4.2
  const top = y1 + storey * (big ? 1.9 : 1.35)
  const k = D.south ? 0.45 : 1.05
  w.c = shade(sk.wall, 1.04)
  w.face = (sk.wm === MAT.brick ? MAT.stone : sk.wm) | WIN
  if (w.face === (MAT.stone | WIN) && sk.wm === MAT.brick) w.c = COPING
  w.style = STYLE.arcade
  walls(w, b.poly, base, y1)
  w.style = 0
  w.c = COPING
  w.face = MAT.plain
  block(w, grow(b.poly, 0.14), y1 - 0.05, y1 + 0.22)
  w.c = sk.wall
  w.face = sk.wm | WIN
  w.style = STYLE.lancet
  walls(w, b.poly, y1 + 0.2, top, { win: b.poly.map(() => true), door: -1 })
  w.style = 0
  w.gableFace = sk.wm
  const ridge = top + f.b * k
  if (D.south || f.a - f.b < 1) {
    hip(w, f, top, k, 0.5, sk.roof)
  } else {
    gable(w, f, top, k, 0.25, sk.roof, sk.wall, 'straight', 0, true)
    w.gableWin = true
    w.gableStyle = STYLE.loft
    const pts = tone > 0.45 ? stepped(f, top, k, big ? 6 : 4, 0.55) : scrolled(f, top, k)
    for (const e of [-1, 1]) {
      w.c = sk.wall
      gableWall(w, f, e, pts, 0.5, 0.1, top, COPING, 0.14, 0.08)
    }
    w.gableWin = false
    dormers(c, f, top, k, sk.wall, sk.wm, sk.roof, Math.max(2, Math.round(f.a / 3)), 0.75)
  }
  // 正中的挑窗（宣读告示的地方）与屋脊上的钟亭
  if (fac.door >= 0) {
    const e = edgeFrame(b.poly, fac.door)
    if (e.a > 4) oriel(w, e, 0, 1.3, 0.9, y1 + 0.5, top - 0.3, { wall: sk.wall, face: sk.wm, pane: COPING, roof: sk.roof, top: 'gable', corbel: true })
  }
  if (f.a > 6) {
    w.roofFace = MAT.metal
    if (big) {
      cupola(w, f, ridge - 0.7, 1.15, 2.8, hex('#8a7a66'), ROOF.copper)
      fleche(c, f.c, ridge + 3.2, 0.42, ROOF.copper)
    } else fleche(c, f.c, ridge - 0.6, 0.8, sk.roof)
  }
}

/** 交易所：上下两层的敞廊，墙顶一圈石栏，低缓的四坡顶 */
function exchange(c: Ctx, s: Site) {
  const { w } = c
  const { b, f, g1, base, tone } = s
  const sk = skin(c, tone, { stone: 4, plaster: 2 }, dialect(c.town).south ? undefined : { slate: 3, clay: 5 })
  const top = g1 + 9.2
  w.c = sk.wall
  w.face = sk.wm | WIN
  w.style = STYLE.tiers
  walls(w, b.poly, base, top)
  w.style = 0
  w.c = COPING
  w.face = MAT.plain
  block(w, grow(b.poly, 0.25), top - 0.3, top)
  hip(w, f, top, dialect(c.town).south ? 0.42 : 0.72, 0.3, sk.roof)
}

/** 酒馆临街的大堂：两层半，正面两三座连排的小山墙，朝院子一面是外廊，门边挂着大招牌 */
function tavern(c: Ctx, s: Site) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, g0, base, tone, use } = s
  const D = dialect(c.town)
  const sk = skin(c, tone, D.south ? { plaster: 5, stone: 2 } : { timber: 6, plaster: 2, brick: 1.5 })
  const top = g1 + storey * 2.15
  const k = D.south ? 0.45 : 1.02
  w.c = sk.wall
  w.face = sk.wm | WIN
  walls(w, b.poly, base, top, fac)
  halfHip(w, f, top, k, 0.45, sk.roof, sk.wall, 0.4)
  const court = edgeFacing(b.poly, [use.at![0] - f.c[0], use.at![1] - f.c[1]])
  const yard = edgeFrame(b.poly, court)
  const sg = yard.v[0] * f.v[0] + yard.v[1] * f.v[1] > 0 ? -1 : 1
  // 临街一面的连排小山墙：墙面直接升成山尖
  if (!D.south && f.a > 6) {
    const n = f.a > 9 ? 3 : 2
    const wc = Math.min(2.5, (f.a * 0.82) / n)
    for (let i = 0; i < n; i++) {
      const x = f.a * (-0.66 + (1.32 * i) / (n - 1))
      w.gableWin = true
      w.gableStyle = STYLE.attic
      gable(w, { c: at(f, x, (sg * f.b) / 2), u: f.v, v: [-f.u[0], -f.u[1]], a: f.b / 2, b: wc }, top, Math.min(1.1, (f.b * k * 0.9) / wc), 0.3, sk.roof, sk.wall)
    }
    w.gableWin = false
  }
  for (const e of [-0.72, 0.72]) chimney(w, f, f.a * e, -sg * f.b * 0.3, top, top + f.b * k + 1, 0.55)
  if (g1 - g0 < 0.9) gallery(w, yard, -yard.a + 0.3, yard.a - 0.3, 1.2, g1 + storey, g1 + storey * 2 - 0.3, g0 - 0.3, TIMBER_DARK, sk.roof)
  if (fac.door >= 0) {
    const e = edgeFrame(b.poly, fac.door)
    sign(w, e, 1.6, g1 + storey + 0.9, hex('#7c2f28'))
    sign(w, e, -1.6, g1 + storey + 0.9, hex('#a27a35'))
  }
}

/** 大学的一翼：石墙、一排尖拱长窗，陡石板顶；临街的一翼当中是带墙垛的门楼 */
function college(c: Ctx, s: Site, fleche: Fleche) {
  const { w } = c
  const { b, f, g1, base, tone, t3 } = s
  const sk = skin(c, use(tone), { stone: 5, brick: 2 }, dialect(c.town).south ? undefined : { slate: 6, clay: 1.5 })
  const top = g1 + 7.4
  const k = dialect(c.town).south ? 0.5 : 1.15
  w.c = sk.wall
  w.face = sk.wm | WIN
  w.style = STYLE.lancet
  walls(w, b.poly, base, top)
  w.style = 0
  // 扶壁：开间之间
  w.c = shade(sk.wall, 1.03)
  w.face = sk.wm
  const n = Math.max(2, Math.round((f.a * 2) / 4.4))
  for (const sd of [-1, 1]) for (let i = 0; i <= n; i++) block(w, rectOf(sub(f, -f.a + (f.a * 2 * i) / n, sd * (f.b + 0.25), 0.3, 0.3)), base, top - 1.8)
  w.gableWin = f.b > 3
  gable(w, f, top, k, 0.35, sk.roof, sk.wall)
  w.gableWin = false
  dormers(c, f, top, k, sk.wall, sk.wm, sk.roof, Math.max(2, Math.round(f.a / 3.6)))
  if (b.kind === 'hall') {
    fleche(c, f.c, top + f.b * k - 0.6, 0.95, sk.roof)
    return
  }
  // 门楼：高出两层，四角小塔，正面大门
  const r = Math.min(3.6, f.b + 0.35)
  const q: Frame = { ...f, a: r, b: f.b + 0.35 }
  const yt = top + f.b * k + 2.4
  w.c = shade(sk.wall, 1.02)
  w.face = sk.wm | WIN
  w.style = STYLE.portal
  walls(w, rectOf(q), base, top + 1)
  w.style = STYLE.belfry
  walls(w, rectOf(q), top + 1, yt)
  w.style = 0
  w.gableFace = sk.wm
  flat(w, q, yt, STONE_DARK, sk.wall, 0.8)
  w.c = sk.wall
  crenels(w, q, yt + 0.8, 0.35, 0.7, 1.7)
  for (const [a, e] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const tf = sub(q, a * q.a, e * q.b, 0.5, 0.5)
    w.c = sk.wall
    w.face = sk.wm
    walls(w, rectOf(tf), base, yt + 1.6)
    w.roofTh = 0.05
    hip(w, tf, yt + 1.6, 2.6, 0.1, t3 > 0.5 ? ROOF.lead : sk.roof)
    w.roofTh = 0.24
  }
}
/** 一组方院的各翼取同样的石头 */
const use = (t: number) => Math.floor(t * 3) / 3 + 0.11

/** 医院的病房大厅：矮墙、极大的坡顶，两排老虎窗，当中一座小尖塔 */
function hospital(c: Ctx, s: Site, fleche: Fleche) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, base, tone } = s
  const D = dialect(c.town)
  const sk = skin(c, tone, { stone: 4, plaster: 3, brick: 2 })
  const top = g1 + storey * 1.5
  const k = D.south ? 0.6 : 1.35
  w.c = sk.wall
  w.face = sk.wm | WIN
  walls(w, b.poly, base, top, fac)
  hip(w, f, top, k, 0.5, sk.roof)
  if (!D.south) dormers(c, f, top, k, sk.wall, sk.wm, sk.roof, Math.max(3, Math.round(f.a / 2.6)), 0.8)
  fleche(c, f.c, top + f.b * k - 0.6, 0.8, sk.roof)
}

/** 兵营：长条的两层石屋，整齐的小窗，几座对称的烟囱 */
function barracks(c: Ctx, s: Site) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, base, tone } = s
  const D = dialect(c.town)
  const sk = skin(c, tone, { stone: 5, plaster: 2, brick: 2 })
  const top = g1 + storey * 2
  const k = D.south ? 0.45 : 0.85
  w.c = shade(sk.wall, 0.94)
  w.face = sk.wm | WIN
  walls(w, b.poly, base, top, fac)
  if (f.b > 2.5) halfHip(w, f, top, k, 0.4, sk.roof, sk.wall, 0.35)
  else gable(w, f, top, k, 0.4, sk.roof, sk.wall)
  const n = Math.max(1, Math.round(f.a / 5))
  for (let i = 0; i < n; i++) chimney(w, f, n === 1 ? 0 : f.a * (-0.75 + (1.5 * i) / (n - 1)), 0, top, top + f.b * k + 0.9, 0.5)
}

/** 酒庄：石砌的底层（酒窖的大门拱），上面抹灰或木构，半截四坡的大屋顶 */
function winery(c: Ctx, s: Site) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, base, tone } = s
  const D = dialect(c.town)
  const sk = skin(c, use(tone), D.south ? { plaster: 4, stone: 4 } : { timber: 3, plaster: 4, stone: 3 })
  const y1 = g1 + 2.9
  const top = y1 + storey
  const k = D.south ? 0.45 : 0.95
  w.c = hex('#a39a88')
  w.face = MAT.stone | WIN
  w.style = STYLE.arcade
  walls(w, b.poly, base, y1)
  w.style = 0
  const face = sk.wm === MAT.timber ? MAT.plaster : sk.wm
  w.c = sk.wall
  w.face = face | WIN
  walls(w, b.poly, y1, top, { win: fac.win, door: -1 })
  w.gableFace = face
  w.gableWin = f.b > 3
  halfHip(w, f, top, k, 0.6, sk.roof, sk.wall, 0.4)
  w.gableWin = false
  if (tone > 0.4) chimney(w, f, f.a * 0.5, f.b * 0.3, top, top + f.b * k + 0.8)
}

/** 公共建筑群里的附属长屋：酒馆的马厩（朝院子一排敞口、楼上草料阁楼）、学舍、修士的居所 */
export function annex(c: Ctx, s: Site) {
  const { w } = c
  const { storey } = c.kit
  const { b, f, fac, g1, g0, base, tone, use: u } = s
  const D = dialect(c.town)
  const court = edgeFacing(b.poly, [u.at![0] - f.c[0], u.at![1] - f.c[1]])
  const k = D.south ? 0.45 : 0.98
  if (u.mark === 'tavern') {
    const sk = skin(c, tone, { stone: 2, plaster: 2, clap: D.south ? 0 : 3 })
    const y1 = g1 + 2.8
    const top = y1 + 1.9
    w.c = sk.wall
    w.face = sk.wm | WIN
    walls(w, b.poly, base, y1, { win: fac.win, door: court, alt: (i) => (i === court ? { face: sk.wm | WIN | DOOR, style: STYLE.shop } : null) })
    w.c = shade(TIMBER, 1.1)
    w.face = MAT.board
    walls(w, b.poly, y1, top)
    w.gableFace = MAT.board
    halfHip(w, f, top, k, 0.6, sk.roof, w.c, 0.4)
    return
  }
  const college_ = u.mark === 'school'
  const sk = college_ ? skin(c, use(tone), { stone: 5, brick: 2 }, D.south ? undefined : { slate: 6, clay: 1.5 }) : skin(c, tone, { timber: D.south ? 0 : 4, plaster: 3, stone: 2 })
  const top = g1 + storey * 2
  w.c = sk.wall
  w.face = sk.wm | WIN
  walls(w, b.poly, base, top, fac)
  w.gableWin = f.b > 2.6
  gable(w, f, top, k, 0.4, sk.roof, sk.wall)
  w.gableWin = false
  if (!D.south) dormers(c, f, top, k, sk.wall, sk.wm, sk.roof, Math.max(1, Math.round(f.a / 3.5)))
  for (const e of [-0.6, 0.6]) chimney(w, f, f.a * e, 0, top, top + f.b * k + 0.9, 0.42, sk.wm === MAT.stone ? shade(sk.wall, 0.86) : undefined)
  if (!college_ && g1 - g0 < 0.9) {
    const e = edgeFrame(b.poly, court)
    gallery(w, e, -e.a + 0.3, e.a - 0.3, 1.1, g1 + storey, g1 + storey * 2 - 0.35, g0 - 0.3, TIMBER_DARK, sk.roof)
  }
}
