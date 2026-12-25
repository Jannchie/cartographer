/** 伊斯兰的庭院：水池与四分的花圃、陶罐、葡萄架、铺毯的凉床、盆栽的柑橘与馕坑。纯函数，在 Worker 中运行 */
import { GRAIN } from '../../../../render/town3d/detail'
import type { RGB } from '../../../../render/town3d/mesh'
import { EARTH, LIME, TIMBER, hex } from '../../../../render/town3d/shared'
import { arbor, beds, clothesline, jars, type Yard, type YardItem, type YardKit } from '../../../../render/town3d/yards'

const WATER: RGB = hex('#3f8f96')
const TILE: RGB[] = ['#2f7f88', '#3a6ea0', '#c9a24a'].map(hex)
const LEAF: RGB[] = ['#4f7a40', '#648a48', '#3f6a40'].map(hex)
const RUG: RGB[] = ['#9c3b34', '#7a3f52', '#b5722f', '#39566e'].map(hex)

/** 盆栽的柑橘 */
const citrus = (y: Yard, s: number, t: number, k: number) => {
  y.drum(s, t, 0, 0.42, 0.22, [176, 112, 76])
  y.box(s, t, 0.42, 0.85, 0.03, 0.03, [96, 78, 56], GRAIN.wood)
  y.bush(s, t, 0.36, LEAF[k % 3], 0.85)
  for (let i = 0; i < 4; i++) y.box(s + Math.cos(i * 1.6 + k) * 0.3, t + Math.sin(i * 1.6 + k) * 0.3, 1 + (i % 2) * 0.12, 1.08 + (i % 2) * 0.12, 0.035, 0.035, [222, 132, 40])
}

/** 天井与院子的水池：八角或方的釉砖池，池心一支喷口 */
function pool(y: Yard, a: number, b: number) {
  if (y.tone > 0.5 && Math.abs(a - b) < 0.3) {
    y.drum(0, 0, 0, 0.3, a, LIME, GRAIN.stone)
    y.drum(0, 0, 0, 0.31, a * 0.82, TILE[0])
    y.drum(0, 0, 0.2, 0.33, a * 0.74, WATER)
  } else {
    y.box(0, 0, 0, 0.28, a, b, LIME, GRAIN.stone)
    y.box(0, 0, 0, 0.29, a - 0.12, b - 0.12, TILE[1])
    y.box(0, 0, 0, 0.3, a - 0.2, b - 0.2, WATER)
  }
  y.drum(0, 0, 0.2, 0.55, 0.09, LIME)
  y.drum(0, 0, 0.55, 0.6, 0.2, LIME)
}

/** 房子里的内院：当中水池，院角几盆柑橘；画笔的框为内院的大小 */
export function atrium(y: Yard) {
  const { a, b } = y.f
  const m = Math.min(a, b)
  if (m < 0.9) return
  pool(y, Math.min(a * 0.42, 1.6), Math.min(b * 0.42, 1.1))
  let k = 0
  for (const e of [-1, 1]) for (const g of [-1, 1]) if (y.h(k++) > 0.35) citrus(y, e * (a - 0.42), g * (b - 0.42), k)
}

const POOL: YardItem = { r: 1.35, at: 'open', weight: 2, draw: (y) => pool(y, 1.15, y.h(1) > 0.5 ? 1.15 : 0.8) }

/** 四分的花圃：十字水渠把一方地分成四块，中心一口小池 */
const CHAHAR: YardItem = {
  r: 1.8,
  at: 'open',
  weight: 2,
  min: 70,
  draw(y) {
    y.box(0, 0, 0, 0.1, 1.45, 1.45, LIME, GRAIN.stone)
    y.box(0, 0, 0, 0.11, 1.4, 0.1, WATER)
    y.box(0, 0, 0, 0.11, 0.1, 1.4, WATER)
    for (const e of [-1, 1])
      for (const g of [-1, 1]) {
        y.box(e * 0.78, g * 0.78, 0, 0.14, 0.52, 0.52, [112, 88, 62])
        y.bush(e * 0.78, g * 0.78, 0.4, y.h(e + g * 2 + 4) > 0.4 ? LEAF[1] : [198, 84, 92], 0.12)
      }
    y.drum(0, 0, 0, 0.26, 0.42, TILE[1])
    y.drum(0, 0, 0.2, 0.27, 0.32, WATER)
  },
}

/** 凉床：矮木台铺着毯子，靠边几只靠枕，当中一只茶盘 */
const TAKHT: YardItem = {
  r: 1.45,
  at: 'edge',
  weight: 1.8,
  draw(y) {
    y.box(0, 0, 0.32, 0.42, 1.25, 0.8, TIMBER, GRAIN.wood)
    for (const s of [-1.15, 1.15]) for (const t of [-0.7, 0.7]) y.box(s, t, 0, 0.34, 0.06, 0.06, TIMBER, GRAIN.wood)
    const c = Math.floor(y.h(1) * 4)
    y.box(0, 0, 0.42, 0.44, 1.18, 0.73, RUG[c])
    y.box(0, 0, 0.42, 0.45, 0.95, 0.5, RUG[(c + 1) % 4])
    y.box(0, 0, 0.42, 0.455, 0.6, 0.24, [214, 188, 136])
    y.box(0, -0.76, 0.42, 0.75, 1.2, 0.03, TIMBER, GRAIN.wood)
    for (let i = 0; i < 3; i++) y.roll(-0.75 + i * 0.75, -0.58, 0.44, 0.26, 0.2, 0.12, RUG[(c + i + 2) % 4], GRAIN.plain)
    y.drum(0, 0.1, 0.45, 0.5, 0.17, [190, 158, 82])
  },
}

/** 馕坑：土坯的圆灶，旁边码着柴 */
const OVEN: YardItem = {
  r: 1,
  at: 'edge',
  weight: 1.1,
  draw(y) {
    y.drum(-0.2, 0, 0, 0.5, 0.56, EARTH[3])
    y.drum(-0.2, 0, 0.5, 0.78, 0.42, EARTH[1])
    y.drum(-0.2, 0, 0.78, 0.8, 0.22, [46, 38, 32])
    for (let i = 0; i < 4; i++) y.roll(0.66, -0.2 + (i % 2) * 0.24, 0.02 + (i >> 1) * 0.2, 0.32, 0.2, 0.12, [138, 110, 80], GRAIN.wood, 1.4)
  },
}

const TREES: YardItem = {
  r: 1.2,
  at: 'edge',
  weight: 1.8,
  draw(y) {
    for (let i = 0; i < 3; i++) citrus(y, -0.8 + i * 0.8, 0, i)
  },
}
const JARS: YardItem = { ...jars(hex('#b98a62'), [60, 48, 38], GRAIN.plain, 1.1), weight: 1.8 }
const VINE: YardItem = { ...arbor(TIMBER, hex('#8a6a48')), weight: 1.5, min: 50 }
const BEDS: YardItem = { ...beds(EARTH[2]), weight: 1.4, min: 80 }
const LINE: YardItem = { ...clothesline(['#e3dcc8', '#a56a55', '#6f8790', '#b8975f'].map(hex)), weight: 0.8, min: 60 }

const all = [POOL, CHAHAR, TAKHT, TREES, JARS, VINE, BEDS, OVEN, LINE]
export const yard: YardKit = { walled: all, garden: all, court: all }
