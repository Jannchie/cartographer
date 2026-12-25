/** 东方的院子：影壁、水缸、石桌凳、花台与湖石、盆景架、晒匾、菜畦、酱缸与十字甬道。纯函数，在 Worker 中运行 */
import { GRAIN } from '../../../../render/town3d/detail'
import type { RGB } from '../../../../render/town3d/mesh'
import { GREY_BRICK, ROOF, STONE_EAST, WHITEWASH, hex } from '../../../../render/town3d/shared'
import { beds, clothesline, coop, jars, woodpile, type Yard, type YardItem, type YardKit } from '../../../../render/town3d/yards'

const WOOD = hex('#5e4334')
const LEAF: RGB[] = ['#4f7a44', '#5f8a4c', '#6d8f4a'].map(hex)
const FLOWER: RGB[] = ['#c65a6a', '#d98a9a', '#e0b04c', '#e9dfd0'].map(hex)

/** 影壁：须弥座上一道粉壁，瓦顶 */
const SCREEN: YardItem = {
  r: 1.5,
  at: 'open',
  weight: 0.9,
  min: 80,
  draw(y) {
    y.box(0, 0, 0, 0.35, 1.4, 0.24, GREY_BRICK[0], GRAIN.stone)
    y.box(0, 0, 0.35, 1.8, 1.28, 0.15, WHITEWASH)
    for (const e of [-1, 1]) y.box(0, e * 0.13, 0.85, 1.4, 0.36, 0.03, GREY_BRICK[1], GRAIN.stone, 0)
    y.roof(0, 0, 1.8, 1.45, 0.36, 0.6, ROOF.grey[0], GRAIN.kawara)
    y.box(0, 0, 1.98, 2.1, 1.45, 0.06, ROOF.grey[3])
  },
}

/** 荷花缸：两口大陶缸，一口养着荷叶 */
const LOTUS: YardItem = {
  r: 1.1,
  at: 'open',
  weight: 1.6,
  draw(y) {
    for (const s of [-0.55, 0.55]) {
      y.drum(s, 0, 0, 0.3, 0.3, [98, 74, 58])
      y.drum(s, 0, 0.3, 0.66, 0.42, [112, 84, 64])
      y.drum(s, 0, 0.66, 0.68, 0.36, [62, 88, 84])
      for (let i = 0; i < 3; i++) y.drum(s + (y.h(i + (s > 0 ? 5 : 0)) - 0.5) * 0.4, (y.h(9 + i) - 0.5) * 0.4, 0.72 + i * 0.09, 0.75 + i * 0.09, 0.13, LEAF[i])
    }
  },
}

/** 石桌与四只石鼓凳 */
const STONES: YardItem = {
  r: 1.1,
  at: 'open',
  weight: 1.4,
  draw(y) {
    y.drum(0, 0, 0, 0.66, 0.2, STONE_EAST, GRAIN.stone)
    y.drum(0, 0, 0.66, 0.76, 0.48, [168, 166, 158], GRAIN.stone)
    for (let i = 0; i < 4; i++) y.drum(Math.cos(i * 1.571 + 0.78) * 0.85, Math.sin(i * 1.571 + 0.78) * 0.85, 0, 0.44, 0.17, STONE_EAST, GRAIN.stone)
  },
}

/** 花台：砖砌的矮台上一峰湖石、几丛花木 */
const TERRACE: YardItem = {
  r: 1.35,
  at: 'edge',
  weight: 2,
  draw(y) {
    y.box(0, 0, 0, 0.42, 1.25, 0.6, GREY_BRICK[2], GRAIN.stone)
    y.box(0, 0, 0, 0.45, 1.14, 0.5, [92, 74, 54])
    const p = (y.h(1) - 0.5) * 1.1
    const rock: RGB = [158, 160, 156]
    y.box(p, -0.05, 0.42, 1.05, 0.26, 0.2, rock, GRAIN.stone, 0.4)
    y.box(p + 0.12, 0, 0.9, 1.55, 0.17, 0.15, rock, GRAIN.stone, 1.1)
    y.box(p - 0.16, 0.05, 0.8, 1.25, 0.12, 0.12, rock, GRAIN.stone, 0.1)
    for (let i = 0; i < 4; i++) {
      const s = -0.95 + i * 0.63
      if (Math.abs(s - p) < 0.35) continue
      y.bush(s, (y.h(3 + i) - 0.5) * 0.4, 0.27 + y.h(7 + i) * 0.13, y.h(11 + i) > 0.55 ? FLOWER[Math.floor(y.h(15 + i) * 4)] : LEAF[i % 3], 0.42)
    }
  },
}

/** 盆景：条凳上一排盆栽 */
const POTS: YardItem = {
  r: 1.2,
  at: 'edge',
  weight: 1.3,
  draw(y) {
    y.box(0, 0, 0.5, 0.57, 1.1, 0.2, WOOD, GRAIN.wood)
    for (const s of [-0.9, 0.9]) y.box(s, 0, 0, 0.5, 0.05, 0.17, WOOD, GRAIN.wood)
    for (let i = 0; i < 4; i++) {
      const s = -0.8 + i * 0.53
      y.box(s, 0, 0.57, 0.72, 0.15, 0.11, i & 1 ? [92, 112, 120] : [142, 86, 62])
      y.bush(s, 0, 0.17 + y.h(i) * 0.07, y.h(5 + i) > 0.7 ? FLOWER[i] : LEAF[i % 3], 0.74)
    }
  },
}

/** 晒架：斜支的竹架上摆着几只圆匾，晒着谷子、辣椒与干菜 */
const TRAYS: YardItem = {
  r: 1.5,
  at: 'open',
  weight: 1.5,
  min: 45,
  draw(y) {
    const dry: RGB[] = [[204, 160, 76], [172, 58, 42], [128, 120, 68], [222, 206, 162]]
    for (const s of [-1.25, 0, 1.25]) for (const t of [-0.55, 0.55]) y.box(s, t, 0, 0.78, 0.03, 0.03, [150, 134, 88], GRAIN.wood)
    for (const t of [-0.55, 0.55]) y.box(0, t, 0.78, 0.82, 1.35, 0.03, [160, 142, 94], GRAIN.wood)
    for (let i = 0; i < 3; i++) {
      y.drum(-0.9 + i * 0.9, 0, 0.82, 0.88, 0.44, [176, 150, 98], GRAIN.straw)
      y.drum(-0.9 + i * 0.9, 0, 0.88, 0.89, 0.38, dry[Math.floor(y.h(i) * 4)])
    }
  },
}

const JARS: YardItem = { ...jars(hex('#5f4636'), hex('#8a7a5a'), GRAIN.plain), weight: 2 }
const BEDS: YardItem = { ...beds(), weight: 3, min: 70 }
const WOODS: YardItem = { ...woodpile(ROOF.thatch[0], GRAIN.straw), weight: 1.3 }
const LINE: YardItem = { ...clothesline(['#40597a', '#7a8fa0', '#d9d2c0', '#8a4a40'].map(hex)), weight: 1, min: 60 }
const COOP: YardItem = { ...coop(ROOF.thatch[2], GRAIN.straw), weight: 1, min: 70 }

export const yard: YardKit = {
  walled: [TERRACE, LOTUS, STONES, POTS, SCREEN, JARS, TRAYS, BEDS, WOODS, LINE, COOP],
  garden: [{ ...BEDS, weight: 6 }, TRAYS, WOODS, JARS, LINE, COOP],
  court: [LOTUS, STONES, TERRACE, POTS],
}

/** 合院的天井：十字甬道，四角摆花台与缸；画笔的框为天井的大小 */
export function atrium(y: Yard) {
  const { a, b } = y.f
  const pave: RGB = [164, 160, 150]
  y.box(0, 0, 0, 0.07, 0.6, b, pave, GRAIN.stone)
  y.box(0, 0, 0, 0.065, a, 0.5, pave, GRAIN.stone)
  if (a < 1.9 || b < 1.5) return
  for (const e of [-1, 1])
    for (const g of [-1, 1]) {
      const s = e * (0.6 + a) * 0.5
      const t = g * (0.5 + b) * 0.5
      const k = y.h((e + 1) * 2 + g + 1)
      const r = Math.min(0.55, (a - 0.6) * 0.32, (b - 0.5) * 0.36)
      if (k < 0.45) {
        y.box(s, t, 0, 0.3, r * 1.3, r * 1.1, GREY_BRICK[1], GRAIN.stone)
        y.bush(s, t, r * 1.1, k < 0.2 ? FLOWER[Math.floor(k * 20)] : LEAF[Math.floor(k * 6)], 0.3)
      } else if (k < 0.75) {
        y.drum(s, t, 0, 0.6, r * 0.8, [106, 80, 62])
        y.drum(s, t, 0.6, 0.62, r * 0.65, [62, 88, 84])
      } else y.bush(s, t, r * 1.2, LEAF[1])
    }
}
