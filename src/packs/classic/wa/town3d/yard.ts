/** 和式的庭院：飞石、石灯笼、手水钵、枯山水、刈込的灌木、竹垣、柿干架与菜畦。纯函数，在 Worker 中运行 */
import { GRAIN } from '../../../../render/town3d/detail'
import type { RGB } from '../../../../render/town3d/mesh'
import { GRANITE, ROOF, hex } from '../../../../render/town3d/shared'
import { beds, clothesline, jars, woodpile, type Yard, type YardItem, type YardKit } from '../../../../render/town3d/yards'

const MOSS: RGB[] = ['#4d6e3c', '#5b7a40', '#46663e'].map(hex)
const AZALEA: RGB[] = ['#c0607a', '#d79aa8', '#5b7a40', '#4d6e3c'].map(hex)
const ROCK: RGB[] = ['#7d7c78', '#8b8880', '#6d6e6c'].map(hex)
const BAMBOO = hex('#a8935c')

const lantern = (y: Yard, s: number, t: number) => {
  y.drum(s, t, 0, 0.14, 0.26, GRANITE, GRAIN.stone)
  y.drum(s, t, 0.14, 0.78, 0.09, GRANITE, GRAIN.stone)
  y.box(s, t, 0.78, 0.88, 0.2, 0.2, GRANITE, GRAIN.stone)
  y.box(s, t, 0.88, 1.12, 0.13, 0.13, [70, 66, 58])
  for (const e of [-0.12, 0.12]) for (const g of [-0.12, 0.12]) y.box(s + e, t + g, 0.88, 1.12, 0.03, 0.03, GRANITE)
  y.box(s, t, 1.12, 1.2, 0.29, 0.29, GRANITE, GRAIN.stone)
  y.box(s, t, 1.2, 1.29, 0.18, 0.18, GRANITE, GRAIN.stone)
  y.box(s, t, 1.29, 1.42, 0.06, 0.06, GRANITE)
}
const rock = (y: Yard, s: number, t: number, r: number, k: number) => {
  const col = ROCK[k % 3]
  y.box(s, t, 0, r * 0.75, r, r * 0.7, col, GRAIN.stone, y.h(20 + k) * 3)
  y.box(s + r * 0.1, t, 0, r * 1.15, r * 0.6, r * 0.45, col, GRAIN.stone, y.h(24 + k) * 3)
}

/** 飞石：一串踏石，两旁几丛刈込 */
const STEPS: YardItem = {
  r: 1.7,
  at: 'open',
  weight: 3,
  draw(y) {
    for (let i = 0; i < 6; i++) y.drum(-1.4 + i * 0.56, Math.sin(i * 1.3 + y.tone * 6) * 0.22, 0, 0.09, 0.2 + y.h(i) * 0.06, ROCK[i % 3], GRAIN.stone)
    y.bush(-0.7, 0.85, 0.42 + y.h(8) * 0.15, MOSS[0])
    y.bush(0.1, 1.05, 0.34, AZALEA[Math.floor(y.h(9) * 4)])
    y.bush(0.9, -0.85, 0.46, MOSS[1])
  },
}

/** 石灯笼与景石 */
const LANTERN: YardItem = {
  r: 1.05,
  at: 'edge',
  weight: 2.4,
  draw(y) {
    lantern(y, 0, 0)
    rock(y, 0.62, 0.15, 0.32, 1)
    y.bush(-0.6, 0.05, 0.4, AZALEA[Math.floor(y.h(1) * 4)])
    y.bush(-0.25, 0.5, 0.24, MOSS[2])
  },
}

/** 手水钵：凿成钵的石头，竹管引水，脚边铺着卵石 */
const BASIN: YardItem = {
  r: 1,
  at: 'edge',
  weight: 1.6,
  draw(y) {
    y.drum(0, 0.1, 0, 0.05, 0.75, [150, 148, 142], GRAIN.stone)
    y.drum(0, 0, 0, 0.55, 0.32, ROCK[0], GRAIN.stone)
    y.drum(0, 0, 0.55, 0.56, 0.22, [62, 84, 88])
    y.box(0, -0.62, 0, 0.92, 0.035, 0.035, BAMBOO, GRAIN.wood)
    y.box(0, -0.38, 0.84, 0.9, 0.03, 0.3, BAMBOO, GRAIN.wood)
    rock(y, -0.6, -0.1, 0.24, 2)
    y.bush(0.62, -0.2, 0.32, MOSS[0])
  },
}

/** 枯山水：一方白砂，耙出的水纹，三块立石 */
const GRAVEL: YardItem = {
  r: 1.8,
  at: 'open',
  weight: 1.8,
  min: 90,
  draw(y) {
    y.box(0, 0, 0, 0.07, 1.55, 1.05, [128, 126, 120], GRAIN.stone)
    y.box(0, 0, 0, 0.08, 1.47, 0.97, [214, 210, 198])
    for (let i = 0; i < 8; i++) y.box(0, -0.84 + i * 0.24, 0.05, 0.1, 1.45, 0.045, [198, 194, 182])
    y.drum(-0.6, 0.15, 0, 0.12, 0.5, MOSS[1], GRAIN.crop)
    rock(y, -0.65, 0.2, 0.32, 0)
    rock(y, -0.25, 0.05, 0.2, 1)
    rock(y, 0.85, -0.35, 0.26, 2)
  },
}

/** 竹垣：一段编竹的矮篱，前面种着竹子与灌木 */
const FENCE: YardItem = {
  r: 1.35,
  at: 'edge',
  weight: 1.4,
  draw(y) {
    for (let i = 0; i < 11; i++) y.box(-1.25 + i * 0.25, -0.3, 0, 1.2, 0.045, 0.02, BAMBOO, GRAIN.wood)
    for (const h of [0.35, 0.95]) y.box(0, -0.26, h, h + 0.06, 1.3, 0.025, [120, 100, 62], GRAIN.wood)
    for (let i = 0; i < 4; i++) y.bush(-0.95 + i * 0.63, 0.15, 0.26 + y.h(i) * 0.14, i & 1 ? MOSS[0] : AZALEA[Math.floor(y.h(5 + i) * 4)])
  },
}

/** 柿干架：竹架上挂着一串串柿子，另一头晾着萝卜 */
const PERSIMMON: YardItem = {
  r: 1.45,
  at: 'open',
  weight: 1,
  draw(y) {
    for (const s of [-1.25, 1.25]) for (const t of [-0.25, 0.25]) y.box(s, t, 0, 2, 0.03, 0.03, BAMBOO, GRAIN.wood)
    for (const h of [1.2, 1.95]) y.box(0, 0, h, h + 0.05, 1.35, 0.03, BAMBOO, GRAIN.wood)
    for (let i = 0; i < 9; i++) for (let j = 0; j < 3; j++) y.box(-1 + i * 0.25, 0, 1.78 - j * 0.19, 1.89 - j * 0.19, 0.055, 0.055, i > 5 ? [226, 220, 202] : [206, 104, 42])
  },
}

const BEDS: YardItem = { ...beds(), weight: 3.4, min: 50 }
const WOODS: YardItem = { ...woodpile(ROOF.shingle[0]), weight: 1.6 }
const TUBS: YardItem = { ...jars(hex('#8a6d4c'), hex('#5f4a36'), GRAIN.wood), r: 0.95, weight: 1.2 }
const LINE: YardItem = { ...clothesline(['#2c4a72', '#d9d1bd', '#4f6f8c', '#7a2f2a'].map(hex)), weight: 0.8, min: 60 }
/** 刈込：几丛修圆的灌木 */
const TOPIARY: YardItem = {
  r: 1.3,
  at: 'edge',
  weight: 2,
  draw(y) {
    for (let i = 0; i < 4; i++) y.bush(-0.9 + i * 0.6, (y.h(i) - 0.5) * 0.7, 0.32 + y.h(5 + i) * 0.22, AZALEA[Math.floor(y.h(10 + i) * 4)])
    rock(y, 0.2, 0.7, 0.25, 1)
  },
}
export const yard: YardKit = {
  walled: [STEPS, LANTERN, BASIN, GRAVEL, FENCE, TOPIARY, PERSIMMON, WOODS],
  garden: [BEDS, WOODS, TUBS, PERSIMMON, LINE, TOPIARY, { ...STEPS, weight: 1.2 }, { ...LANTERN, weight: 0.7 }, FENCE],
  court: [STEPS, LANTERN, BASIN, TOPIARY],
}
