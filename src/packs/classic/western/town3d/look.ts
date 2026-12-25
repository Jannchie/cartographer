/**
 * 西式房子的材料：一座城出自同一方水土，墙与屋面以一两种材料为主（木骨架、砖、石、抹灰、板壁），
 * 由气候与种子定；每栋再按自己的随机数抽。民居与公共建筑共用。纯函数，在 Worker 中运行
 */
import type { P } from '../../../../settlement/geom'
import { MAT, mixRGB, rectOf, shade, tent, walls, type Frame, type RGB } from '../../../../render/town3d/mesh'
import { finial, hashOf } from '../../../../render/town3d/kit'
import { ASHLAR, BRICK_WALL, GILT, ROOF, TIMBER_DARK, hex, pick, weigh, type Ctx, type TownLook } from '../../../../render/town3d/shared'

/** 抹灰墙：以米白为主，间有赭、玫瑰、灰绿、灰蓝的粉刷 */
export const WALL = ['#e9dfc8', '#ddd0b4', '#cdbf9f', '#efe6d2', '#d9c7a8', '#e4d8bf'].map(hex)
const TINT = ['#d3ad6c', '#c99680', '#b7bd9f', '#b4bcbd', '#c48b64', '#dcc489', '#c9a9a0'].map(hex)
/** 板壁：旧木的灰褐，或刷成铁红、赭黄、灰蓝 */
const CLAP = ['#8c7a64', '#7d6d5b', '#8e3f31', '#b88d4a', '#a5a096', '#6f7f86'].map(hex)
/** 木骨架填充墙 */
const INFILL = ['#e6dcc6', '#dfd2b6', '#e9e2d2', '#d8bf8c', '#cfa38a', '#b9b9a2'].map(hex)
/** 南方的筒瓦：偏黄偏浅的陶色 */
const CLAY_SOUTH = ['#b8734f', '#c08158', '#ad6a4a', '#b98a66', '#a8674b'].map(hex)
/** 盖石、线脚的石色 */
export const COPING: RGB = hex('#b9b0a0')
const STONE_SLAB = ['#857c6d', '#7a7266', '#8f8676'].map(hex)

type WallKind = 'timber' | 'plaster' | 'stone' | 'brick' | 'clap'
type RoofKind = 'clay' | 'slate' | 'shingle' | 'slab' | 'south'
export interface Dialect {
  /** 暖而干的南方：低平的坡屋面、敞廊、抹灰墙 */
  south: boolean
  walls: Partial<Record<WallKind, number>>
  roofs: Partial<Record<RoofKind, number>>
  /** 屋面坡度的倍数 */
  steep: number
}

const NORTH: Dialect = { south: false, walls: { clap: 4, timber: 2.4, stone: 2, plaster: 1.6 }, roofs: { shingle: 4, slate: 3, clay: 3 }, steep: 1.12 }
const SOUTH: Dialect = { south: true, walls: { plaster: 6, stone: 3, brick: 1 }, roofs: { south: 9, clay: 1 }, steep: 0.5 }
const TEMPERATE: Dialect[] = [
  // 木骨架的城：红瓦、挑出的楼层
  { south: false, walls: { timber: 4.6, plaster: 3, stone: 1.2, brick: 0.7, clap: 0.5 }, roofs: { clay: 8, slate: 1.4, shingle: 0.6 }, steep: 1.08 },
  // 砖城：阶梯山墙的商人宅
  { south: false, walls: { brick: 4.4, plaster: 2.6, timber: 2, stone: 1 }, roofs: { clay: 8, slate: 2 }, steep: 1.1 },
  // 石城：石墙、石板瓦
  { south: false, walls: { stone: 4.8, plaster: 2.8, timber: 1.6, brick: 0.8 }, roofs: { slate: 4, clay: 3.6, slab: 2.4 }, steep: 1 },
]
export function dialect(t: TownLook): Dialect {
  if (t.temp !== null && t.temp >= 15.5) return SOUTH
  if (t.temp !== null && t.temp <= 4) return NORTH
  return TEMPERATE[Math.min(2, Math.floor(t.seed * 3))]
}

export interface Skin {
  /** 墙面材质与颜色 */
  wm: number
  wall: RGB
  roof: RGB
}
/** 抽一栋房子的墙与屋面，并把写入器的屋面、山墙材质设好 */
export function skin(c: Ctx, tone: number, walls?: Partial<Record<WallKind, number>>, roofs?: Partial<Record<RoofKind, number>>): Skin {
  const d = dialect(c.town)
  const { w } = c
  const kind = weigh(walls ?? d.walls, hashOf(tone, 21))
  const h = hashOf(tone, 22)
  const wm = { timber: MAT.timber, plaster: MAT.plaster, stone: MAT.stone, brick: MAT.brick, clap: MAT.clap }[kind]
  const wall =
    kind === 'stone' ? shade(pick(ASHLAR, h), 0.94) : kind === 'brick' ? pick(BRICK_WALL, h) : kind === 'clap' ? pick(CLAP, h) : kind === 'timber' ? pick(INFILL, h) : hashOf(tone, 23) < (d.south ? 0.5 : 0.3) ? pick(TINT, h) : pick(WALL, h)
  const rk = weigh(roofs ?? d.roofs, hashOf(tone, 24))
  const rt = hashOf(tone, 25)
  const roof = pick({ clay: ROOF.clay, slate: ROOF.slate, shingle: ROOF.shingle, slab: STONE_SLAB, south: CLAY_SOUTH }[rk], rt)
  w.roofFace = { clay: MAT.tile, slate: MAT.slate, shingle: MAT.shingle, slab: MAT.slate, south: MAT.tile }[rk]
  w.roofTh = 0.24
  w.gableFace = wm
  return { wm, wall, roof }
}

/** 砌的墙（砖、石、抹灰）：木骨架与板壁不算 */
export const masonryOf = (wm: number) => wm !== MAT.timber && wm !== MAT.clap
/** 小块墙面（老虎窗、窗屋的侧墙）的材质：木骨架、板壁的房子用抹灰 */
export const infillOf = (wm: number): number => (masonryOf(wm) ? wm : MAT.plaster)

/** 屋脊上的小尖塔：方座、百叶的一段、细高的尖顶 */
export function fleche(c: Ctx, p: P, y: number, r: number, roof: RGB) {
  const { w } = c
  const f: Frame = { c: p, u: [1, 0], v: [0, 1], a: r, b: r }
  w.c = TIMBER_DARK
  w.face = MAT.board
  walls(w, rectOf(f), y, y + r * 2.4)
  w.roofFace = MAT.metal
  w.c = ROOF.lead
  tent(w, p, 4, Math.PI / 4, r * 1.75, y + r * 2.4, 0, y + r * 2.4 + r * 4.5, mixRGB(roof, ROOF.lead, 0.5), 'straight')
  finial(w, p, y + r * 6.8, r * 0.14, r * 0.9, GILT)
}
