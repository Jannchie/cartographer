/**
 * 叶簇贴图：树冠表面的叶簇卡片（treeMeshes.ts 的 cards）取样的图集，程序化画出，不依赖 three.js。
 *
 * 4 行 4 列：每行一种叶（见 FOLIAGE），同一行的四格是四簇不同的排布。
 * R 为叶的明暗（簇里层的叶暗、面上的亮），G 为每片叶的随机数（叶与叶的色差、零星的花果），A 为覆盖。
 * 逐级缩小时覆盖会变稀（边缘的半透明像素过不了 alpha 测试），所以各级 mip 按最细一级的覆盖率放大 alpha：远处的树冠不变秃。
 */
import { mulberry32 } from '../../gen/rng'

/** 叶的种类：阔叶、针叶（自簇根向上散开的几根带针小枝）、狭长叶（竹、柳）、小叶（樱、枫、灌木、绿篱） */
export const FOLIAGE = { broad: 0, needle: 1, narrow: 2, small: 3 } as const
export type Foliage = keyof typeof FOLIAGE

/** 每边的格数、每格的边长（像素） */
export const LEAF_GRID = 4
const CELL = 128
const SIZE = CELL * LEAF_GRID

export interface LeafAtlas {
  size: number
  mips: { data: Uint8Array<ArrayBuffer>; width: number; height: number }[]
}

export function leafAtlas(): LeafAtlas {
  const rnd = mulberry32(91)
  const r = (a: number, b: number) => a + (b - a) * rnd()
  const data = new Uint8Array(SIZE * SIZE * 4)
  // 空处也填上中间的明暗：缩小时叶缘不混进黑边
  for (let k = 0; k < data.length; k += 4) data[k] = data[k + 1] = 128

  /** 一片叶：中心、朝向、半长、半宽（格边长为 1），明暗。近叶尖收窄，中肋略亮，两半一明一暗 */
  const leaf = (ox: number, oy: number, cx: number, cy: number, dir: number, len: number, wid: number, tone: number) => {
    const hue = Math.floor(rnd() * 256)
    const c = Math.cos(dir)
    const s = Math.sin(dir)
    const px = cx * CELL
    const py = cy * CELL
    const L = len * CELL
    const W = Math.max(0.75, wid * CELL)
    const reach = Math.ceil(Math.max(L, W))
    for (let y = Math.floor(py - reach); y <= py + reach; y++)
      for (let x = Math.floor(px - reach); x <= px + reach; x++) {
        if (x < 2 || y < 2 || x >= CELL - 2 || y >= CELL - 2) continue
        const u = ((x - px) * c + (y - py) * s) / L
        const v = (-(x - px) * s + (y - py) * c) / W
        if (Math.abs(u) > 1 || Math.abs(v) > (1 - u * u) * (1 - 0.3 * u)) continue
        const k = ((y + oy) * SIZE + x + ox) * 4
        data[k] = 255 * Math.min(1, tone * (v > 0 ? 1.08 : 0.92) * (Math.abs(v) < 0.14 ? 1.1 : 1) * (0.9 + 0.14 * u))
        data[k + 1] = hue
        data[k + 3] = 255
      }
  }
  /** 一簇阔叶：几根小枝向外散开，叶绕着小枝长；自外而内、自暗而亮地铺 */
  const spray = (ox: number, oy: number, twigs: number, per: number, len: number, wid: number) => {
    const a0 = r(0, 6.28)
    const all: [number, number, number, number][] = []
    for (let i = 0; i < twigs; i++) {
      const a = a0 + (i / twigs) * Math.PI * 2 + r(-0.25, 0.25)
      const reach = r(0.3, 0.44)
      for (let j = 0; j < per; j++) {
        const d = reach * Math.sqrt((j + rnd()) / per)
        const side = j % 2 ? 1 : -1
        const off = side * r(0, 0.09)
        all.push([0.5 + Math.cos(a) * d - Math.sin(a) * off, 0.5 + Math.sin(a) * d + Math.cos(a) * off, a + side * r(0.3, 1.1), d])
      }
    }
    all.sort((p, q) => q[3] - p[3] + r(-0.12, 0.12))
    all.forEach(([x, y, dir], i) => leaf(ox, oy, x, y, dir, len * r(0.8, 1.2), wid * r(0.85, 1.15), 0.36 + (0.42 * i) / all.length + r(-0.16, 0.2)))
  }
  for (let col = 0; col < LEAF_GRID; col++) {
    const ox = col * CELL
    spray(ox, FOLIAGE.broad * CELL, 7, 17, 0.056, 0.031)
    spray(ox, FOLIAGE.narrow * CELL, 8, 13, 0.115, 0.017)
    spray(ox, FOLIAGE.small * CELL, 9, 21, 0.037, 0.023)
    // 针叶：小枝自簇根向上散开，针在两侧斜伸
    const stems = 7
    for (let i = 0; i < stems; i++) {
      const order = (i * 3) % stems
      const a = Math.PI / 2 + (order / (stems - 1) - 0.5) * 1.5 + r(-0.08, 0.08)
      const reach = r(0.62, 0.86) * (1 - 0.25 * Math.abs(order / (stems - 1) - 0.5))
      const tone = 0.5 + (0.3 * i) / stems
      for (let j = 0; j < 26; j++) {
        const t = (j + 0.5) / 26
        const x = 0.5 + Math.cos(a) * reach * t
        const y = 0.08 + Math.sin(a) * reach * t
        for (const side of [-1, 1]) leaf(ox, FOLIAGE.needle * CELL, x + Math.cos(a + side * 0.7) * 0.03, y + Math.sin(a + side * 0.7) * 0.03, a + side * r(0.55, 0.85), 0.055 * (1.15 - 0.5 * t), 0.012, tone + 0.2 * t + r(-0.08, 0.08))
      }
    }
  }

  const mips: LeafAtlas['mips'] = [{ data, width: SIZE, height: SIZE }]
  /** 第 row 行里 alpha 乘 k 之后过得了测试的像素数的占比 */
  const cover = (a: Uint8Array, s: number, row: number, k: number) => {
    const h = s / LEAF_GRID
    let n = 0
    for (let i = row * h * s; i < (row + 1) * h * s; i++) if (a[i * 4 + 3] * k > 127) n++
    return n / (h * s)
  }
  const goal = Array.from({ length: LEAF_GRID }, (_, row) => cover(data, SIZE, row, 1))
  for (let s = SIZE / 2; s >= 1; s /= 2) {
    const p = mips[mips.length - 1].data
    const e = new Uint8Array(s * s * 4)
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++)
        for (let c = 0; c < 4; c++) {
          const k = (y * s * 4 + x * 2) * 4 + c
          e[(y * s + x) * 4 + c] = (p[k] + p[k + 4] + p[k + s * 8] + p[k + s * 8 + 4]) / 4
        }
    mips.push({ data: e, width: s, height: s })
  }
  // 放大留到各级都缩完再做：下一级按没放大过的 alpha 平均
  for (const m of mips.slice(1)) {
    if (m.width < LEAF_GRID * 2) {
      for (let i = 3; i < m.data.length; i += 4) m.data[i] = 255
      continue
    }
    const rowLen = (m.width / LEAF_GRID) * m.width
    for (let row = 0; row < LEAF_GRID; row++) {
      let lo = 0.5
      let hi = 8
      for (let i = 0; i < 12; i++) {
        const k = (lo + hi) / 2
        if (cover(m.data, m.width, row, k) < goal[row]) lo = k
        else hi = k
      }
      for (let i = row * rowLen; i < (row + 1) * rowLen; i++) m.data[i * 4 + 3] = Math.min(255, m.data[i * 4 + 3] * hi)
    }
  }
  return { size: SIZE, mips }
}
