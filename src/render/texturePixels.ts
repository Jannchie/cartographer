import { Biome, reliefKm, type World } from '../gen/types'
import { smoothstep } from '../gen/util'
import { ecotoneRadius, hash } from './atlas/fields'
import { PHYSICAL, seabed } from './palette'

/** 地表贴图的像素（RGBA）：不依赖 DOM，可在生成 Worker 里算好再转移给主线程 */
export interface TexturePixels {
  width: number
  height: number
  color: Uint8ClampedArray
  roughness: Uint8ClampedArray
}

/**
 * 写实地表贴图：群系底色（格间平滑过渡）+ 海拔/坡度/气温决定的岩石与积雪 +
 * 凹凸度暗化（谷暗脊亮）+ 细颗粒噪声。另输出一张粗糙度贴图
 */
export function physicalTexturePixels(world: World, scale = 2): TexturePixels {
  const px = textureRows(textureSource(world, 0, world.H, false), scale, 0, world.H * scale)
  return { width: world.W * scale, height: world.H * scale, ...px }
}

/** 贴图像素取用的场：分段传给辅助线程、编辑后判断哪些像素行要重算都按这张表 */
export const TEXTURE_FIELDS = ['elevation', 'water', 'temperature', 'biome'] as const
type TextureField = (typeof TEXTURE_FIELDS)[number]
/** 贴图要用到的那部分世界 */
export type TextureWorld = Pick<World, 'W' | 'H' | 'kmPerCell' | TextureField>

/**
 * 算一段贴图像素行要用的格：整行的一段，从 row0 起 rows 行（行号按全图）。
 * 只把这一段交给辅助线程或局部重算，结果与整张图一起算逐字节相同（见 textureRows）
 */
export interface TextureSource extends Pick<World, 'W' | 'H' | TextureField> {
  km: number
  row0: number
  rows: number
}

/** 贴图像素行 [py0, py1) 依赖的格行 [r0, r1)：取样的两行格，加上羽化够得着的行（不少于坡度要用的上下各 1 行） */
export function textureSourceRows(W: number, H: number, scale: number, py0: number, py1: number): [number, number] {
  const reach = ecotoneRadius(W) * BLUR_PASSES
  return [Math.max(0, cellRow(H, scale, py0) - reach), Math.min(H, cellRow(H, scale, py1 - 1) + 2 + reach)]
}

/** 像素行 py 双线性取样的上一格行 */
function cellRow(H: number, scale: number, py: number) {
  return Math.min(H - 2, Math.floor(Math.min(H - 1.001, Math.max(0, (py + 0.5) / scale - 0.5))))
}

/** 取出格行 [r0, r1) 的输入。copy：复制一份（可转移给辅助线程）；否则是原数组的视图 */
export function textureSource(world: TextureWorld, r0: number, r1: number, copy = true): TextureSource {
  const { W } = world
  const a = r0 * W
  const b = r1 * W
  const cut = <T extends Float32Array | Uint8Array>(x: T) => (copy ? x.slice(a, b) : x.subarray(a, b)) as T
  return {
    W,
    H: world.H,
    km: reliefKm(world),
    row0: r0,
    rows: r1 - r0,
    elevation: cut(world.elevation),
    water: cut(world.water),
    temperature: cut(world.temperature),
    biome: cut(world.biome),
  }
}

/**
 * 贴图像素行 [py0, py1)（整行宽）。src 要覆盖 textureSourceRows 给出的格行：
 * 羽化在这段格上做，靠近段边（不是图边）的几行与整图不同，但取样用不到那几行，所以结果与整图逐字节相同
 */
export function textureRows(src: TextureSource, scale: number, py0: number, py1: number): { color: Uint8ClampedArray; roughness: Uint8ClampedArray } {
  const { W, H, km, row0, rows, elevation: e, water, temperature: T, biome } = src
  const N = W * H
  const M = W * rows
  /** 全图格号 → 段内下标 */
  const o0 = row0 * W
  const cr = new Float32Array(M)
  const cg = new Float32Array(M)
  const cb = new Float32Array(M)
  for (let i = 0; i < M; i++) {
    const h = e[i]
    if (h <= 0) {
      const c = seabed(-h)
      cr[i] = c[0]
      cg[i] = c[1]
      cb[i] = c[2]
    } else if (biome[i] === Biome.Lake) {
      const c = seabed((water[i] - h) * 3 + 0.05)
      cr[i] = c[0]
      cg[i] = c[1]
      cb[i] = c[2]
    } else {
      const base = PHYSICAL[biome[i]]
      // 高处略偏灰褐，低处略偏暖
      const hi = smoothstep(0.4, 2.8, h)
      cr[i] = base[0] * (1 - hi * 0.12) + 128 * hi * 0.12
      cg[i] = base[1] * (1 - hi * 0.16) + 118 * hi * 0.16
      cb[i] = base[2] * (1 - hi * 0.1) + 104 * hi * 0.1
    }
  }
  // 陆、海分开羽化（归一化卷积），岸线两侧的颜色互不渗透
  const isLand = new Float32Array(M)
  const isSea = new Float32Array(M)
  for (let i = 0; i < M; i++) {
    isLand[i] = e[i] > 0 ? 1 : 0
    isSea[i] = 1 - isLand[i]
  }
  const radius = ecotoneRadius(W)
  const [lr, lg, lb] = maskedBlurExact([cr, cg, cb], isLand, W, rows, radius)
  const [sr, sg, sb] = maskedBlurExact([cr, cg, cb], isSea, W, rows, radius)

  // 每格只算一次的坡度项（一格被 scale² 个像素取样）：裸岩、积雪的坡度系数、凹凸度。
  // 是否算陆地按像素的插值高度定，所以海格也要算
  const rockK = new Float64Array(M)
  const snowK = new Float64Array(M)
  const cavK = new Float64Array(M)
  const cy0 = cellRow(H, scale, py0)
  const cy1 = cellRow(H, scale, py1 - 1)
  for (let y0 = cy0; y0 <= cy1; y0++) {
    const ym = Math.max(0, y0 - 1), yp = Math.min(H - 1, y0 + 2)
    for (let x0 = 0; x0 < W - 1; x0++) {
      const i = y0 * W + x0
      const li = i - o0
      const xm = Math.max(0, x0 - 1), xp = Math.min(W - 1, x0 + 2)
      const gxv = (e[y0 * W + xp - o0] - e[y0 * W + xm - o0]) / ((xp - xm) * km)
      const gyv = (e[yp * W + x0 - o0] - e[ym * W + x0 - o0]) / ((yp - ym) * km)
      const slope = Math.hypot(gxv, gyv)
      rockK[li] = smoothstep(0.16, 0.36, slope) * 0.45
      snowK[li] = 1 - smoothstep(0.25, 0.5, slope) * 0.55
      const lap = e[(i - 1 >= 0 ? i - 1 : i) - o0] + e[li + 1] + e[Math.max(0, i - W) - o0] + e[Math.min(N - 1, i + W) - o0] - 4 * e[li]
      cavK[li] = Math.max(-0.12, Math.min(0.12, -lap * 0.5))
    }
  }

  const TW = W * scale
  const d = new Uint8ClampedArray(TW * (py1 - py0) * 4)
  const rd = new Uint8ClampedArray(TW * (py1 - py0) * 4)
  // 各像素列的取样格与权重（每行都一样）
  const xs = new Int32Array(TW)
  const fxs = new Float64Array(TW)
  for (let px = 0; px < TW; px++) {
    const gx = Math.min(W - 1.001, Math.max(0, (px + 0.5) / scale - 0.5))
    xs[px] = Math.min(W - 2, Math.floor(gx))
    fxs[px] = gx - xs[px]
  }

  const bil = (a: Float32Array, i: number, fx: number, fy: number) => (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + W] * (1 - fx) + a[i + W + 1] * fx) * fy

  for (let py = py0; py < py1; py++) {
    const gy = Math.min(H - 1.001, Math.max(0, (py + 0.5) / scale - 0.5))
    const y0 = Math.min(H - 2, Math.floor(gy))
    const fy = gy - y0
    const rowO = (py - py0) * TW * 4
    for (let px = 0; px < TW; px++) {
      const x0 = xs[px]
      const fx = fxs[px]
      const li = y0 * W + x0 - o0
      const h = bil(e, li, fx, fy)
      const onLand = h > 0
      let r = bil(onLand ? lr : sr, li, fx, fy)
      let g = bil(onLand ? lg : sg, li, fx, fy)
      let b = bil(onLand ? lb : sb, li, fx, fy)
      const o = rowO + px * 4
      let roughV = 235
      if (h > 0 && biome[li] !== Biome.Lake) {
        // 裸岩：陡坡
        const rock = rockK[li]
        r += (122 - r) * rock
        g += (113 - g) * rock
        b += (102 - b) * rock
        // 积雪：随温度与海拔，陡坡上积不住
        const t = bil(T, li, fx, fy)
        const snow = smoothstep(-1.5, -6, t) * snowK[li]
        r += (242 - r) * snow
        g += (245 - g) * snow
        b += (248 - b) * snow
        // 凹凸度：谷暗脊亮
        const cav = cavK[li]
        r *= 1 + cav
        g *= 1 + cav
        b *= 1 + cav
        if (snow > 0.5) roughV = 170
      }
      const n = (hash(px, py) - 0.5) * 10
      d[o] = r + n
      d[o + 1] = g + n
      d[o + 2] = b + n
      d[o + 3] = 255
      rd[o] = rd[o + 1] = rd[o + 2] = roughV
      rd[o + 3] = 255
    }
  }
  return { color: d, roughness: rd }
}

/** 羽化的遍数 */
const BLUR_PASSES = 2
/** 定点数的一个单位：2^-20。颜色不超过 255，放得进 32 位整数 */
const FIXED = 1 << 20

/**
 * 归一化卷积：只在 mask 为 1 的格之间模糊，两侧的颜色互不渗透；mask 外、半径内的格得到外推值（供岸线处双线性采样），更远的格保留原值。
 * 用定点整数累加：浮点的滑动窗口（atlas/fields.ts 的 maskedNum）舍入误差随起点变，分段算与整图算会差最后几位；这里每格的结果只取决于窗口里的值
 */
function maskedBlurExact(ch: Float32Array[], mask: Float32Array, W: number, H: number, radius: number): Float32Array[] {
  const tmp = new Int32Array(W * H)
  const den = new Int32Array(W * H)
  for (let i = 0; i < den.length; i++) den[i] = mask[i] * FIXED
  boxFixed(den, tmp, W, H, radius)
  const num = new Int32Array(W * H)
  return ch.map((c) => {
    for (let i = 0; i < num.length; i++) num[i] = mask[i] ? Math.round(c[i] * FIXED) : 0
    boxFixed(num, tmp, W, H, radius)
    const out = new Float32Array(c.length)
    for (let i = 0; i < out.length; i++) out[i] = den[i] > FIXED * 1e-4 ? num[i] / den[i] : c[i]
    return out
  })
}

/** 盒式模糊（原地），边界按最边上的值延伸 */
function boxFixed(a: Int32Array, tmp: Int32Array, W: number, H: number, r: number) {
  const n = 2 * r + 1
  // 纵向按行累加：每列一个累加器，内存按顺序访问
  const acc = new Float64Array(W)
  for (let pass = 0; pass < BLUR_PASSES; pass++) {
    for (let y = 0; y < H; y++) {
      const o = y * W
      const last = o + W - 1
      let s = 0
      for (let x = -r; x <= r; x++) s += a[Math.min(last, Math.max(o, o + x))]
      for (let i = o; i <= last; i++) {
        tmp[i] = s / n + 0.5
        s += a[Math.min(last, i + r + 1)] - a[Math.max(o, i - r)]
      }
    }
    acc.fill(0)
    for (let y = -r; y <= r; y++) {
      const o = Math.min(H - 1, Math.max(0, y)) * W
      for (let x = 0; x < W; x++) acc[x] += tmp[o + x]
    }
    for (let y = 0; y < H; y++) {
      const o = y * W
      const add = Math.min(H - 1, y + r + 1) * W
      const drop = Math.max(0, y - r) * W
      for (let x = 0; x < W; x++) {
        a[o + x] = acc[x] / n + 0.5
        acc[x] += tmp[add + x] - tmp[drop + x]
      }
    }
  }
}
