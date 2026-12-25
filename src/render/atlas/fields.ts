import { Biome, reliefKm, type World } from '../../gen/types'
import { blur, sampleField, smoothstep } from '../../gen/util'
import type { RGB } from '../palette'

export function hash(x: number, y: number) {
  let h = (x * 374761393 + y * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** 平滑值噪声（像素坐标，cell 为特征尺寸） */
export function vnoise(x: number, y: number, cell: number) {
  const gx = x / cell
  const gy = y / cell
  const x0 = Math.floor(gx)
  const y0 = Math.floor(gy)
  let fx = gx - x0
  let fy = gy - y0
  fx = fx * fx * (3 - 2 * fx)
  fy = fy * fy * (3 - 2 * fy)
  const a = hash(x0, y0)
  const b = hash(x0 + 1, y0)
  const c = hash(x0, y0 + 1)
  const d = hash(x0 + 1, y0 + 1)
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
}

/** 多层旋转叠加的值噪声，消除单层值噪声的方格感，约 [0,1] */
export function fnoise(x: number, y: number, cell: number) {
  const a = vnoise(x, y, cell)
  const b = vnoise(x * 0.8 - y * 0.6 + 317, x * 0.6 + y * 0.8 - 91, cell * 0.53)
  const c = vnoise(x * 0.28 + y * 0.96 - 733, -x * 0.96 + y * 0.28 + 211, cell * 0.29)
  return a * 0.55 + b * 0.3 + c * 0.15
}

/** 在颜色 o 上按 a 混入 (r,g,b) */
export function mix(o: Float32Array, r: number, g: number, b: number, a: number) {
  if (a <= 0) return
  if (a > 1) a = 1
  o[0] += (r - o[0]) * a
  o[1] += (g - o[1]) * a
  o[2] += (b - o[2]) * a
}

export function mixc(o: Float32Array, c: RGB, a: number) {
  mix(o, c[0], c[1], c[2], a)
}

export function set(o: Float32Array, c: RGB) {
  o[0] = c[0]
  o[1] = c[1]
  o[2] = c[2]
}

/** 细线的抗锯齿覆盖率：sd 为到线的像素距离，w 为半线宽 */
export function line(sd: number, w: number) {
  return 1 - smoothstep(w - 0.5, w + 0.6, sd)
}

// ———————————————————————— 晕渲（Imhof 式） ————————————————————————

/** 光源：西北方、高度角约 32°（屏幕坐标，y 向下；单位向量） */
const LX = -0.6
const LY = -0.6
const LZ = 0.53
/** 晕渲的垂直夸张 */
export const SHADE_Z = 14

/** 坡面法线 (nx, ny, 1) 的朗伯亮度，平地 = 1 */
export function lambert(nx: number, ny: number) {
  return (nx * LX + ny * LY + LZ) / Math.hypot(nx, ny, 1) / LZ
}

/**
 * Imhof 式明暗：局部坡面叠加大尺度的概括坡面（读出整座山体的受光与背光，而不只是一道道沟谷），
 * 对比随海拔增强——高山锐利、低地柔和，相当于大气透视让远处（低处）的明暗变淡。
 * local、general 为朗伯亮度（平地 = 1），h 为海拔 km
 */
export function imhofShade(local: number, general: number, h: number) {
  const c = 0.5 + 0.65 * smoothstep(0.05, 3.2, h)
  const s = 1 + ((local - 1) * 0.72 + (general - 1) * 0.55) * c
  return Math.min(1.15, Math.max(0.35, s))
}

const generalCache = new WeakMap<World, Float32Array>()
/** 概括坡面的朗伯亮度（格尺度，按世界缓存）：海拔大半径模糊后再求坡面，只剩山体的大轮廓 */
export function generalShade(world: World) {
  let g = generalCache.get(world)
  if (g) return g
  const { W, H, elevation: e } = world
  const km = reliefKm(world)
  const N = W * H
  const eb = new Float32Array(N)
  for (let i = 0; i < N; i++) eb[i] = Math.max(0, e[i])
  blur(eb, W, H, 5, 2)
  g = new Float32Array(N).fill(1)
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x
      const nx = (-(eb[i + 1] - eb[i - 1]) / (2 * km)) * SHADE_Z
      const ny = (-(eb[i + W] - eb[i - W]) / (2 * km)) * SHADE_Z
      g[i] = lambert(nx, ny)
    }
  }
  generalCache.set(world, g)
  return g
}

/** 各风格的晕渲色调 */
export interface ReliefTone {
  /** 明暗强度：1 = 完整晕渲 */
  amt: number
  /** 背光面偏向的冷色、受光面偏向的暖色 */
  cool: RGB
  warm: RGB
  /** 冷暖色偏的强度 */
  tint: number
  /** 低地的空气透视：向 haze 色淡出 */
  haze?: RGB
  hazeAmt?: number
}

/** 按 Imhof 的设色原则给陆地像素上明暗：阴影偏冷、受光偏暖，低地蒙一层淡淡的雾色 */
export function reliefTone(o: Float32Array, p: Px, r: ReliefTone) {
  const d = (p.shade - 1) * r.amt
  const m = 1 + d
  o[0] *= m
  o[1] *= m
  o[2] *= m
  if (d < 0) mixc(o, r.cool, -d * r.tint)
  else mixc(o, r.warm, d * r.tint * 1.6)
  if (r.haze && r.hazeAmt) mixc(o, r.haze, (1 - smoothstep(0.05, 2.2, p.h)) * r.hazeAmt)
}

/** 每个像素的地理量（由栅格双线性采样得到） */
export interface Px {
  px: number
  py: number
  gx: number
  gy: number
  /** 最近格索引 */
  i: number
  /** 海拔 km */
  h: number
  /** 海拔梯度（km/像素）及其分量（指向上坡） */
  gpx: number
  dhx: number
  dhy: number
  /** Imhof 式山体晕渲（见 imhofShade），平地 ≈ 1 */
  shade: number
  /** 到海岸线的有符号距离（像素，陆地为正；远距离时来自距离场） */
  coast: number
  /** 海岸线附近的精确像素距离 |h|/|∇h| */
  coastSd: number
  /** 湖泊覆盖 0~1 与湖岸像素距离 */
  lake: number
  lakeSd: number
  /** 年均温 */
  T: number
}

/** 每个世界、每个缩放比共享的采样器 */
export class Fields {
  readonly W: number
  readonly H: number
  readonly MW: number
  readonly MH: number
  readonly lake: Float32Array
  private colorCache = new Map<string, [Float32Array, Float32Array, Float32Array]>()

  constructor(readonly world: World, readonly S: number) {
    this.W = world.W
    this.H = world.H
    this.MW = world.W * S
    this.MH = world.H * S
    const N = world.W * world.H
    this.lake = new Float32Array(N)
    for (let i = 0; i < N; i++) this.lake[i] = world.biome[i] === Biome.Lake ? 1 : 0
  }

  sample(a: ArrayLike<number>, gx: number, gy: number) {
    return sampleField(a, this.W, this.H, gx, gy)
  }

  private warped: Int32Array | null = null
  /**
   * 每格取群系色的来源格。群系沿气候等值线划分，平原上常是近乎笔直的长线：
   * 陆地格的取样位置按低频噪声挪几格，边界随之弯曲。与调色板无关，各风格共用。
   */
  private warpedSource() {
    if (this.warped) return this.warped
    const { W, H } = this
    const { biome: bio, elevation: e } = this.world
    const src = new Int32Array(W * H)
    const amp = ecotoneRadius(W) * 4
    const cell = ecotoneRadius(W) * 10
    const warpable = (k: number) => e[k] > 0 && bio[k] !== Biome.Lake && bio[k] !== Biome.Beach
    for (let i = 0; i < src.length; i++) {
      src[i] = i
      if (!warpable(i)) continue
      const x = i % W
      const y = (i - x) / W
      const sx = Math.round(x + (fnoise(x, y, cell) - 0.5) * 2 * amp)
      const sy = Math.round(y + (fnoise(x + 1931, y - 777, cell) - 0.5) * 2 * amp)
      const j = sy * W + sx
      if (sx >= 0 && sx < W && sy >= 0 && sy < H && warpable(j)) src[i] = j
    }
    return (this.warped = src)
  }

  private ecotone: { land: Float32Array; water: Float32Array; denLand: Float32Array; denWater: Float32Array } | null = null
  /**
   * 陆地与水域分开羽化后按格拼回（原地）：岸线两侧颜色互不渗透，群系之间渐变。
   * 遮罩与分母与调色板无关，按世界缓存。
   */
  private featherBiomes(ch: Float32Array[]) {
    const { W, H } = this
    const N = W * H
    const r = ecotoneRadius(W)
    const tmp = new Float32Array(N)
    if (!this.ecotone) {
      const { elevation: e, biome } = this.world
      const land = new Float32Array(N)
      const water = new Float32Array(N)
      for (let i = 0; i < N; i++) {
        land[i] = e[i] > 0 && biome[i] !== Biome.Lake ? 1 : 0
        water[i] = 1 - land[i]
      }
      const denLand = blur(Float32Array.from(land), W, H, r, 2, tmp)
      const denWater = blur(Float32Array.from(water), W, H, r, 2, tmp)
      this.ecotone = { land, water, denLand, denWater }
    }
    const { land, water, denLand, denWater } = this.ecotone
    const onLand = new Float32Array(N)
    const onWater = new Float32Array(N)
    for (const c of ch) {
      maskedNum(c, land, denLand, W, H, r, 2, onLand, tmp)
      maskedNum(c, water, denWater, W, H, r, 2, onWater, tmp)
      for (let i = 0; i < N; i++) c[i] = land[i] ? onLand[i] : onWater[i]
    }
  }

  /** 按调色板生成羽化过的每格群系底色 */
  biomeColors(key: string, palette: Record<number, RGB>, tweak?: (c: RGB, i: number) => RGB) {
    let c = this.colorCache.get(key)
    if (c) return c
    const { W, H } = this
    const N = W * H
    const r = new Float32Array(N)
    const g = new Float32Array(N)
    const b = new Float32Array(N)
    const bio = this.world.biome
    const src = this.warpedSource()
    for (let i = 0; i < N; i++) {
      let col = palette[bio[src[i]]]
      if (tweak) col = tweak(col, i)
      r[i] = col[0]
      g[i] = col[1]
      b[i] = col[2]
    }
    this.featherBiomes([r, g, b])
    c = [r, g, b]
    this.colorCache.set(key, c)
    return c
  }

  /** 逐像素扫描，fn 写入颜色 */
  scan(fn: (p: Px, o: Float32Array) => void): ImageData {
    const { W, S, MW, MH, world } = this
    const e = world.elevation
    const km = reliefKm(world)
    const img = new ImageData(MW, MH)
    const d = img.data
    const o = new Float32Array(3)
    const p = {} as Px
    const zf = SHADE_Z
    const general = generalShade(world)
    for (let py = 0; py < MH; py++) {
      const gy = (py + 0.5) / S - 0.5
      for (let px = 0; px < MW; px++) {
        const gx = (px + 0.5) / S - 0.5
        const h = this.sample(e, gx, gy)
        const hL = this.sample(e, gx - 0.5, gy)
        const hR = this.sample(e, gx + 0.5, gy)
        const hU = this.sample(e, gx, gy - 0.5)
        const hD = this.sample(e, gx, gy + 0.5)
        const gpx = Math.hypot(hR - hL, hD - hU) / S + 1e-6
        const nx = (-(Math.max(0, hR) - Math.max(0, hL)) / km) * zf
        const ny = (-(Math.max(0, hD) - Math.max(0, hU)) / km) * zf
        p.px = px
        p.py = py
        p.gx = gx
        p.gy = gy
        p.i = Math.min(this.H - 1, Math.max(0, Math.round(gy))) * W + Math.min(W - 1, Math.max(0, Math.round(gx)))
        p.h = h
        p.gpx = gpx
        p.dhx = (hR - hL) / S
        p.dhy = (hD - hU) / S
        p.shade = imhofShade(lambert(nx, ny), this.sample(general, gx, gy), h)
        p.coastSd = Math.abs(h) / gpx
        p.coast = this.sample(world.coastDist, gx, gy) * S
        const lm = this.sample(this.lake, gx, gy)
        p.lake = lm
        if (lm > 0.02 && lm < 0.98) {
          const lgx = this.sample(this.lake, gx + 0.5, gy) - this.sample(this.lake, gx - 0.5, gy)
          const lgy = this.sample(this.lake, gx, gy + 0.5) - this.sample(this.lake, gx, gy - 0.5)
          p.lakeSd = Math.abs(lm - 0.5) / ((Math.hypot(lgx, lgy) + 1e-6) / S)
        } else p.lakeSd = 99
        p.T = this.sample(world.temperature, gx, gy)
        fn(p, o)
        const k = (py * MW + px) * 4
        d[k] = o[0]
        d[k + 1] = o[1]
        d[k + 2] = o[2]
        d[k + 3] = 255
      }
    }
    return img
  }
}

/** 群系过渡带的羽化半径（格）：群系由气候阈值逐格判定，不羽化时相邻群系之间是硬边 */
export const ecotoneRadius = (W: number) => Math.max(1, Math.round(W / 512))

/** 归一化卷积的分子：只在 mask 为 1 的格之间模糊。num 原地改写为分子 / den */
function maskedNum(c: Float32Array, mask: Float32Array, den: Float32Array, W: number, H: number, radius: number, passes: number, num: Float32Array, tmp: Float32Array) {
  for (let i = 0; i < c.length; i++) num[i] = c[i] * mask[i]
  blur(num, W, H, radius, passes, tmp)
  for (let i = 0; i < c.length; i++) num[i] = den[i] > 1e-4 ? num[i] / den[i] : c[i]
}

/**
 * 归一化卷积：只在 mask 为 1 的格之间模糊，mask 两侧的颜色互不渗透。
 * 返回新数组；mask 外、但在半径内的格得到 mask 内颜色的外推值（供岸线处双线性采样），更远的格保留原值。
 */
export function maskedBlur(ch: Float32Array[], mask: Float32Array, W: number, H: number, radius: number, passes = 2): Float32Array[] {
  const tmp = new Float32Array(W * H)
  const den = blur(Float32Array.from(mask), W, H, radius, passes, tmp)
  return ch.map((c) => {
    const num = new Float32Array(c.length)
    maskedNum(c, mask, den, W, H, radius, passes, num, tmp)
    return num
  })
}

/** 纸张纹理：细颗粒 + 大块晕染 */
export function paperGrain(o: Float32Array, px: number, py: number, amt = 1) {
  const g = (hash(px, py) - 0.5) * 7 * amt
  const b = ((fnoise(px, py, 40) - 0.5) * 5 + (fnoise(px + 511, py, 150) - 0.5) * 8) * amt
  o[0] += g + b
  o[1] += g + b
  o[2] += g * 0.9 + b
}
