/** 西式的院子：菜畦、柴垛、酒桶、蜂箱、鸡舍、水井、推车、葡萄架与晾衣绳。纯函数，在 Worker 中运行 */
import { GRAIN } from '../../../../render/town3d/detail'
import { ROOF, STONE, TIMBER, hex } from '../../../../render/town3d/shared'
import { arbor, beds, clothesline, coop, flowers, jars, woodpile, type YardItem, type YardKit } from '../../../../render/town3d/yards'

const LINEN = ['#e6e0d2', '#d8d0bc', '#8fa0ae', '#b98a78', '#e9e4d8'].map(hex)

/** 蜂箱：木架上一排草编的蜂窝，顶上一道遮雨的板 */
const HIVES: YardItem = {
  r: 1.15,
  at: 'edge',
  weight: 1.2,
  draw(y) {
    y.box(0, 0, 0.42, 0.5, 1.05, 0.3, TIMBER, GRAIN.wood)
    for (const s of [-0.95, 0.95]) y.box(s, 0, 0, 1.4, 0.05, 0.28, TIMBER, GRAIN.wood)
    for (let i = 0; i < 3; i++) {
      const s = -0.62 + i * 0.62
      y.drum(s, 0, 0.5, 0.72, 0.24, [188, 158, 98], GRAIN.straw)
      y.drum(s, 0, 0.72, 0.9, 0.18, [180, 150, 92], GRAIN.straw)
      y.drum(s, 0, 0.9, 0.98, 0.09, [172, 142, 86], GRAIN.straw)
    }
    y.slope(0, 0.04, 1.44, 1.15, 0.42, 0.3, ROOF.shingle[0], GRAIN.shingle)
  },
}

/** 双轮的推车，车把着地，有的装着干草 */
const CART: YardItem = {
  r: 1.45,
  at: 'open',
  weight: 0.9,
  min: 60,
  draw(y) {
    y.box(0.1, 0, 0.55, 0.62, 0.85, 0.45, TIMBER, GRAIN.wood)
    for (const e of [-1, 1]) {
      y.box(0.1, e * 0.45, 0.62, 0.92, 0.85, 0.025, TIMBER, GRAIN.wood)
      for (const k of [0, Math.PI / 4]) y.box(0.15, e * 0.56, 0.02, 0.92, k ? 0.3 : 0.45, 0.03, [92, 74, 56], GRAIN.wood)
      y.box(-1.1, e * 0.34, 0.42, 0.48, 0.5, 0.03, TIMBER, GRAIN.wood)
    }
    if (y.h(1) > 0.4) y.roll(0.1, 0, 0.6, 0.8, 0.55, 0.44, [198, 170, 104], GRAIN.straw)
  },
}

/** 石砌的水井：井圈、两根柱、轱辘与小两坡顶 */
const WELL: YardItem = {
  r: 1.05,
  at: 'open',
  weight: 0.7,
  min: 90,
  draw(y) {
    y.drum(0, 0, 0, 0.8, 0.68, STONE, GRAIN.stone)
    y.drum(0, 0, 0.8, 0.82, 0.48, [44, 58, 62])
    for (const e of [-1, 1]) y.box(e * 0.6, 0, 0, 2, 0.06, 0.06, TIMBER, GRAIN.wood)
    y.roll(0, 0, 1.45, 0.56, 0.1, 0.1, [120, 92, 64], GRAIN.wood)
    y.roof(0, 0, 2, 0.85, 0.62, 0.75, ROOF.shingle[1])
  },
}

/** 树下的桌凳 */
const TABLE: YardItem = {
  r: 1.1,
  at: 'open',
  weight: 0.8,
  draw(y) {
    y.box(0, 0, 0.68, 0.75, 0.85, 0.36, [150, 122, 90], GRAIN.wood)
    for (const s of [-0.62, 0.62]) y.box(s, 0, 0, 0.68, 0.05, 0.3, TIMBER, GRAIN.wood)
    for (const e of [-1, 1]) y.box(0, e * 0.68, 0.38, 0.44, 0.8, 0.13, [140, 114, 84], GRAIN.wood)
  },
}

const BEDS: YardItem = { ...beds(), weight: 5, min: 40 }
const FRAMED: YardItem = { ...beds(hex('#8d7657')), weight: 2, min: 40 }
const WOODS: YardItem = { ...woodpile(ROOF.shingle[1]), weight: 2.2 }
const BARRELS: YardItem = { ...jars(hex('#7a5f43'), [54, 66, 68], GRAIN.wood), r: 0.95, weight: 1.6 }
const LINE: YardItem = { ...clothesline(LINEN), weight: 1.6, min: 45 }
const COOP: YardItem = { ...coop(ROOF.thatch[1], GRAIN.straw), weight: 1.4, min: 45 }
const VINE: YardItem = { ...arbor(TIMBER, hex('#8a6f50')), weight: 0.8, min: 70 }
const BORDER: YardItem = { ...flowers(STONE), weight: 1.5 }

const all = [BEDS, FRAMED, WOODS, BARRELS, LINE, COOP, VINE, BORDER, HIVES, CART, WELL, TABLE]
export const yard: YardKit = { walled: all, garden: all, court: [WELL, BARRELS, WOODS, CART, BORDER] }
