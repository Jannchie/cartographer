/**
 * 近景的立体细节：瓦垄、脊瓦、石板与木瓦的一层层叠边、椽头，窗台、窗楣、窗框、百叶、花箱、门框与台阶、
 * 墙角的隅石、层间的线脚与檐下的飞檐、木骨架的柱与梁、殿堂的檐柱与额枋、土坯墙上伸出的木梁头……
 *
 * 体块的网格（mesh.ts）保持轻：墙是一块面，窗由着色器画。这里按同一套开间规则（见 buildingShader.ts）在原位补上
 * 真实的凹凸，每件是一个实例（长方体或半圆筒），按 48 米的格子分组，由 detailLayer.ts 只画镜头近旁的；
 * 每件带一个可见距离 reach，随距离缩进墙面、屋面里，露出底下画出来的同一件东西，看不出切换。
 * mesh.ts 的 walls、slabQuad、檐口与脊瓦调用这里，所以各文明的房子不必逐个写。纯函数，在 Worker 中运行。
 * 开间、窗洞尺寸、按户的随机取值与 buildingShader.ts 一致：改一处要同步改另一处
 */
import type { P } from '../../settlement/geom'
import { MAT, STYLE, TILE } from './materials'

export type V3 = readonly [number, number, number]
/** 收束一个顶点（neighbours.ts）：不必挪时原样返回同一个数组 */
export type Fit = (p: V3) => V3
type RGB = readonly [number, number, number]
/** 塌了腰的屋面：at 为 (x, z) 处往下垂多少（米），cuts 为沿檐口分几段 */
export interface Sag {
  at(x: number, z: number): number
  cuts: number
}

/** 实例的形状：长方体（缺朝下的一面）、半圆筒（沿局部 x，圆面朝局部 y） */
export const SHAPE = { box: 0, roll: 1 } as const
/** 细节的纹样（detailLayer.ts 的片元按它画）：leaf 是开着花的花箱，crop 是只有叶子的菜垄、藤叶与灌木 */
export const GRAIN = { plain: 0, clay: 1, kawara: 2, slate: 3, shingle: 4, wood: 5, louver: 6, stone: 7, leaf: 8, straw: 9, crop: 10 } as const

/** 每个实例的三段数据：位置与生卒（Float32 × 6）、四元数 + 半尺寸 + 可见距离（Int16 × 8）、颜色 + 纹样 + 种子（Uint8 × 8） */
export const DET_F = 6
export const DET_Q = 8
export const DET_B = 8
/** 半尺寸的量化：每米多少格（Int16，最大 16 米） */
export const HALF_UNIT = 2048

export interface DetailCell {
  shape: number
  first: number
  count: number
  box: [number, number, number, number, number, number]
}
export interface DetailBuild {
  f: Float32Array
  q: Int16Array
  b: Uint8Array
  cells: DetailCell[]
}

const CELL = 48
/** 可见距离按 4 米一档、最多 128 档（finish 按它计数排序） */
const REACH_STEP = 4
const LEVELS = 128

/** 与 buildingShader.ts 的 hash12 相同（单精度的舍入差别只在阈值边上才显出来） */
const fract = (x: number) => x - Math.floor(x)
export function hash12(x: number, y: number): number {
  let a = fract(x * 0.1031)
  let b = fract(y * 0.1031)
  let c = a
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33)
  a += d
  b += d
  c += d
  return fract((a + b) * c)
}

/** 立面的着色器族：0 西式、1 东方、2 和式、3 伊斯兰 */
export type Facade3D = 0 | 1 | 2 | 3

export class DetailSink {
  private n = 0
  private f = new Float32Array(DET_F * 4096)
  private q = new Int16Array(DET_Q * 4096)
  private b = new Uint8Array(DET_B * 4096)
  private shape = new Uint8Array(4096)
  /** 立面的着色器族与层高 */
  constructor(
    readonly facade: Facade3D,
    readonly storey: number,
  ) {}

  private grow() {
    const k = this.shape.length * 2
    const g = <T extends Float32Array | Int16Array | Uint8Array>(a: T, b: T) => (b.set(a), b)
    this.f = g(this.f, new Float32Array(DET_F * k))
    this.q = g(this.q, new Int16Array(DET_Q * k))
    this.b = g(this.b, new Uint8Array(DET_B * k))
    this.shape = g(this.shape, new Uint8Array(k))
  }

  /**
   * 一件：中心 c，局部 x 轴 X、y 轴 Y（都是单位向量，互相垂直；Y 朝外，远处沿它缩进去），半尺寸 (hx, hy, hz)；
   * ny：屋面上的瓦件所在坡面法线的竖直分量（着色器据此算顺坡坐标），其余为 0
   */
  add(shape: number, cx: number, cy: number, cz: number, X: V3, Y: V3, hx: number, hy: number, hz: number, col: RGB, grain: number, reach: number, w: { born: number; died: number; base: number; seed: number; derelict: boolean; fit: Fit | null }, ny = 0) {
    if (hx <= 0.004) return
    // 落在隔壁屋里的不要
    if (w.fit) {
      const p: [number, number, number] = [cx, cy, cz]
      if (w.fit(p) !== p) return
    }
    if (this.n >= this.shape.length) this.grow()
    const i = this.n++
    const f = i * DET_F
    this.f[f] = cx
    this.f[f + 1] = cy
    this.f[f + 2] = cz
    this.f[f + 3] = w.born
    this.f[f + 4] = w.died
    this.f[f + 5] = w.base
    // 旋转矩阵（X、Y、Z = X × Y 为列）→ 四元数
    const zx = X[1] * Y[2] - X[2] * Y[1]
    const zy = X[2] * Y[0] - X[0] * Y[2]
    const zz = X[0] * Y[1] - X[1] * Y[0]
    const t = X[0] + Y[1] + zz
    let qx: number
    let qy: number
    let qz: number
    let qw: number
    if (t > 0) {
      const s = 0.5 / Math.sqrt(t + 1)
      qw = 0.25 / s
      qx = (Y[2] - zy) * s
      qy = (zx - X[2]) * s
      qz = (X[1] - Y[0]) * s
    } else if (X[0] > Y[1] && X[0] > zz) {
      const s = 2 * Math.sqrt(1 + X[0] - Y[1] - zz)
      qw = (Y[2] - zy) / s
      qx = 0.25 * s
      qy = (Y[0] + X[1]) / s
      qz = (zx + X[2]) / s
    } else if (Y[1] > zz) {
      const s = 2 * Math.sqrt(1 + Y[1] - X[0] - zz)
      qw = (zx - X[2]) / s
      qx = (Y[0] + X[1]) / s
      qy = 0.25 * s
      qz = (zy + Y[2]) / s
    } else {
      const s = 2 * Math.sqrt(1 + zz - X[0] - Y[1])
      qw = (X[1] - Y[0]) / s
      qx = (zx + X[2]) / s
      qy = (zy + Y[2]) / s
      qz = 0.25 * s
    }
    const k = i * DET_Q
    this.q[k] = qx * 32767
    this.q[k + 1] = qy * 32767
    this.q[k + 2] = qz * 32767
    this.q[k + 3] = qw * 32767
    this.q[k + 4] = Math.min(32767, hx * HALF_UNIT)
    this.q[k + 5] = Math.min(32767, hy * HALF_UNIT)
    this.q[k + 6] = Math.min(32767, hz * HALF_UNIT)
    this.q[k + 7] = Math.min(LEVELS - 1, Math.round(reach / REACH_STEP)) * REACH_STEP
    const b = i * DET_B
    this.b[b] = col[0]
    this.b[b + 1] = col[1]
    this.b[b + 2] = col[2]
    this.b[b + 3] = grain
    this.b[b + 4] = w.seed
    this.b[b + 5] = Math.round(ny * NY_UNIT)
    this.b[b + 6] = w.derelict ? 255 : 0
    this.shape[i] = shape
  }

  /** 按格子与形状分组，组内按可见距离从远到近排（镜头离得远时只画前面的一截）：一遍计数排序 */
  finish(): DetailBuild {
    const n = this.n
    let nx = 1
    let nz = 1
    for (let i = 0; i < n; i++) {
      nx = Math.max(nx, Math.floor(this.f[i * DET_F] / CELL) + 1)
      nz = Math.max(nz, Math.floor(this.f[i * DET_F + 2] / CELL) + 1)
    }
    const key = new Uint32Array(n)
    const start = new Uint32Array(nx * nz * 2 * LEVELS + 1)
    for (let i = 0; i < n; i++) {
      const cx = Math.max(0, Math.floor(this.f[i * DET_F] / CELL))
      const cz = Math.max(0, Math.floor(this.f[i * DET_F + 2] / CELL))
      const k = ((cz * nx + cx) * 2 + this.shape[i]) * LEVELS + LEVELS - 1 - this.q[i * DET_Q + 7] / REACH_STEP
      key[i] = k
      start[k + 1]++
    }
    for (let k = 1; k < start.length; k++) start[k] += start[k - 1]
    // 各格的范围（计数还没被下面的放置挪动）
    const cells: DetailCell[] = []
    const cellOf = new Int32Array(nx * nz * 2).fill(-1)
    for (let g = 0; g < cellOf.length; g++) {
      const first = start[g * LEVELS]
      const count = start[(g + 1) * LEVELS] - first
      if (!count) continue
      cellOf[g] = cells.length
      cells.push({ shape: g & 1, first, count, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] })
    }
    const f = new Float32Array(n * DET_F)
    const q = new Int16Array(n * DET_Q)
    const b = new Uint8Array(n * DET_B)
    // 几百万件逐个搬：整数的两段按 32 位一搬
    const QW = DET_Q / 2
    const BW = DET_B / 4
    const f0 = this.f
    const qw0 = new Int32Array(this.q.buffer)
    const bw0 = new Int32Array(this.b.buffer)
    const qw = new Int32Array(q.buffer)
    const bw = new Int32Array(b.buffer)
    for (let s = 0; s < n; s++) {
      const i = start[key[s]]++
      const fi = i * DET_F
      const fs = s * DET_F
      f[fi] = f0[fs]
      f[fi + 1] = f0[fs + 1]
      f[fi + 2] = f0[fs + 2]
      f[fi + 3] = f0[fs + 3]
      f[fi + 4] = f0[fs + 4]
      f[fi + 5] = f0[fs + 5]
      for (let k = 0; k < QW; k++) qw[i * QW + k] = qw0[s * QW + k]
      for (let k = 0; k < BW; k++) bw[i * BW + k] = bw0[s * BW + k]
      // 件的长向可能伸出中心：按最长的半尺寸放宽
      const r = Math.max(q[i * DET_Q + 4], q[i * DET_Q + 5], q[i * DET_Q + 6]) / HALF_UNIT
      const box = cells[cellOf[Math.floor(key[s] / LEVELS)]].box
      for (let k = 0; k < 3; k++) {
        const v = f[i * DET_F + k]
        if (v - r < box[k]) box[k] = v - r
        if (v + r > box[k + 3]) box[k + 3] = v + r
      }
    }
    return { f, q, b, cells }
  }
}

// —————————————————————— 各部位 ——————————————————————

/** 写入器里细节要用到的状态（mesh.ts 的 Writer） */
interface Host {
  detail: DetailSink | null
  fit: Fit | null
  c: RGB
  born: number
  died: number
  base: number
  seed: number
  derelict: boolean
}

/** 着色器里的颜色（线性）→ 顶点色（sRGB 0 ~ 255） */
const lin = (r: number, g: number, b: number): RGB => [r, g, b].map((x) => Math.min(255, Math.round(Math.pow(x, 1 / 2.2) * 255))) as unknown as RGB
const mul = (c: RGB, k: number): RGB => [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)]
const UP: V3 = [0, 1, 0]
const STONE = lin(0.6, 0.58, 0.52)
const SILL = lin(0.62, 0.6, 0.55)

/** ny 的量化：坐标有几百米，两层着色器取的 ny 差一点顺坡坐标就错开，所以几何端也用量化后的 */
const NY_UNIT = 255

/**
 * 一块坡面（四边形）的朝向：法线、它的水平长度 sl、顺坡的水平方向 (dx, dz)，与屋面坐标：
 * along 沿檐口、down 沿坡面，米。瓦件的排布、建筑着色器画的瓦、缺瓦的位置都按它。太小、太陡、近乎水平的为 null
 */
export function roofPlane([a, b, c, d]: readonly V3[]) {
  // 法线：两条对角线的叉积，朝上
  const ux = c[0] - a[0]
  const uy = c[1] - a[1]
  const uz = c[2] - a[2]
  const vx = d[0] - b[0]
  const vy = d[1] - b[1]
  const vz = d[2] - b[2]
  let nx = uy * vz - uz * vy
  let ny = uz * vx - ux * vz
  let nz = ux * vy - uy * vx
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz)
  if (nl < 0.4) return null
  const sg = ny < 0 ? -1 / nl : 1 / nl
  nx *= sg
  ny *= sg
  nz *= sg
  const sl = Math.sqrt(nx * nx + nz * nz)
  if (sl < 0.08 || ny < 0.05) return null
  const dx = nx / sl
  const dz = nz / sl
  const q = Math.round(ny * NY_UNIT) / NY_UNIT
  return { nx, ny, nz, sl, dx, dz, along: (x: number, z: number) => z * dx - x * dz, down: (x: number, z: number) => (x * dx + z * dz) / q }
}

/**
 * 一块平的屋面（凸四边形，可退化成三角形）：筒瓦、弧瓦每垄一条顺坡的半圆筒；石板瓦、木瓦一层层微微翘起的板。
 * sag：屋面塌了腰时各件跟着放低、转向
 */
export function roofDetail(w: Host, quad: readonly V3[], mat: number, sag?: Sag) {
  const D = w.detail!
  const rib = mat === MAT.tile || mat === MAT.tileEast
  if (!rib && mat !== MAT.slate && mat !== MAT.shingle) return
  // 与屋面的顶点同样收束（neighbours.ts），瓦垄不伸出收短了的檐口
  const [a, b, c, d] = w.fit ? quad.map(w.fit) : quad
  const plane = roofPlane([a, b, c, d])
  if (!plane) return
  const { nx, ny, nz, sl, dx, dz } = plane
  const ax = -dz
  const az = dx
  const al: number[] = []
  const dn: number[] = []
  for (const p of quad) {
    al.push(p[0] * ax + p[2] * az)
    dn.push(p[0] * dx + p[2] * dz)
  }
  const o = a[0] * dx + a[2] * dz
  const yAt = (t: number) => a[1] - ((t - o) * sl) / ny
  const S: V3 = [dx * ny, -sl, dz * ny]
  const low = sag ? sag.at : () => 0
  /** 沿 u = x 的线裁进四边形：另一坐标 v 的范围 */
  const clip = (u: number[], v: number[], x: number): [number, number] | null => {
    let lo = Infinity
    let hi = -Infinity
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) & 3
      const p = u[i]
      const q = u[j]
      if ((p <= x && q > x) || (q <= x && p > x)) {
        const t = v[i] + ((v[j] - v[i]) * (x - p)) / (q - p)
        if (t < lo) lo = t
        if (t > hi) hi = t
      }
    }
    return hi - lo > 0.12 ? [lo, hi] : null
  }
  if (rib) {
    const clay = mat === MAT.tile
    const tw = (clay ? TILE.tile : TILE.tileEast)[0]
    const r = clay ? 0.108 : 0.072
    const h = clay ? 0.045 : 0.075
    const x0 = Math.min(...al)
    const x1 = Math.max(...al)
    for (let i = Math.floor(x0 / tw); ; i++) {
      const x = (i + (clay ? 0.43 : 0.5)) * tw
      if (x > x1 - 0.05) break
      if (x < x0 + 0.05) continue
      const s = clip(al, dn, x)
      if (!s) continue
      const m = (s[0] + s[1]) / 2
      const y0 = yAt(s[0]) - low(ax * x + dx * s[0], az * x + dz * s[0])
      const y1 = yAt(s[1]) - low(ax * x + dx * s[1], az * x + dz * s[1])
      const run = s[1] - s[0]
      const len = Math.hypot(run, y1 - y0)
      const [cs, sn] = [run / len, (y0 - y1) / len]
      D.add(SHAPE.roll, ax * x + dx * m, (y0 + y1) / 2, az * x + dz * m, [dx * cs, -sn, dz * cs], [dx * sn, cs, dz * sn], len / 2 + 0.03, h, r, clay ? w.c : mul(w.c, 1.06), clay ? GRAIN.clay : GRAIN.kawara, clay ? 130 : 140, w, ny)
    }
    return
  }
  // 叠边：每层按坡面量约 0.4 / 0.32 米，下沿翘起
  const slate = mat === MAT.slate
  const t0 = Math.min(...dn)
  const t1 = Math.max(...dn)
  // 层高取整数层排满坡面：曲面屋顶一折接一折，折线处空着零头会露出下一折瓦的端面，连成一条细线
  const rows = Math.max(1, Math.round((t1 - t0) / ny / (slate ? 0.4 : 0.32)))
  const step = (t1 - t0) / rows
  const rh = step / ny
  const lift = slate ? 0.028 : 0.032
  // 层自身绕檐口方向略转一点：下沿离屋面 lift
  const e = lift / rh
  const el = Math.sqrt(1 + e * e)
  const Y: V3 = [(nx - S[0] * e) / el, (ny - S[1] * e) / el, (nz - S[2] * e) / el]
  for (let row = 0; row < rows; row++) {
    const t = t1 - (row + 0.5) * step
    const s = clip(dn, al, t)
    if (!s) continue
    // 塌了腰的屋面上一层分几段，各随下垂转一点；近檐处几乎不垂，整条一件
    const mid = (s[0] + s[1]) / 2
    const n = low(ax * mid + dx * t, az * mid + dz * t) < 0.03 ? 1 : Math.max(1, Math.min(sag!.cuts, Math.round((s[1] - s[0]) / 1.5)))
    for (let i = 0; i < n; i++) {
      const p = s[0] + ((s[1] - s[0]) * i) / n
      const q = s[0] + ((s[1] - s[0]) * (i + 1)) / n
      const yp = low(ax * p + dx * t, az * p + dz * t)
      const yq = low(ax * q + dx * t, az * q + dz * t)
      const len = Math.hypot(q - p, yp - yq)
      const [cs, sn] = [(q - p) / len, (yp - yq) / len]
      const X: V3 = [ax * cs, sn, az * cs]
      // 朝外的方向去掉沿 X 的一份，两轴仍互相垂直
      const k = Y[0] * X[0] + Y[1] * X[1] + Y[2] * X[2]
      const l = Math.sqrt(1 - k * k)
      const m = (p + q) / 2
      D.add(SHAPE.box, ax * m + dx * t + nx * lift * 0.5, yAt(t) - (yp + yq) / 2 + ny * lift * 0.5, az * m + dz * t + nz * lift * 0.5, X, [(Y[0] - k * X[0]) / l, (Y[1] - k * X[1]) / l, (Y[2] - k * X[2]) / l], len / 2, 0.016, rh / 2, w.c, slate ? GRAIN.slate : GRAIN.shingle, 120, w, ny)
    }
  }
}

/** 脊瓦：自 a 到 b 一节压一节的半圆瓦；草顶是一整条粗的草脊，压着一排短木 */
export function ridgeDetail(w: Host, a: V3, b: V3, r: number, col: RGB, mat: number) {
  const D = w.detail!
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  if (L < 0.4) return
  const X: V3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L]
  const h = Math.hypot(X[0], X[2]) || 1
  const Y: V3 = [(-X[0] * X[1]) / h, h, (-X[2] * X[1]) / h]
  if (mat === MAT.thatch) {
    D.add(SHAPE.roll, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.08, (a[2] + b[2]) / 2, X, Y, L / 2, 0.24, 0.34, mul(col, 0.95), GRAIN.straw, 240, w)
    const n = Math.max(2, Math.round(L / 1.3))
    const Z: V3 = [-X[2] / h, 0, X[0] / h]
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n
      D.add(SHAPE.box, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + 0.15, a[2] + (b[2] - a[2]) * t, Z, UP, 0.42, 0.045, 0.045, [104, 84, 62], GRAIN.wood, 120, w)
    }
    return
  }
  const n = Math.max(1, Math.round(L / 0.42))
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    // 逐节一高一低地搭接
    D.add(SHAPE.roll, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + (i & 1 ? 0.012 : 0), a[2] + (b[2] - a[2]) * t, X, Y, L / n / 2 + 0.02, r * (i & 1 ? 0.92 : 1), r, col, GRAIN.plain, 190, w)
  }
}

/**
 * 檐口下的椽头：自 a 到 b（檐口的上棱），朝外 out（水平），屋面近檐处的坡度 k、板厚 th、出檐 o
 */
export function eaveDetail(w: Host, a: V3, b: V3, out: V3, k: number, th: number, o: number, col: RGB) {
  const D = w.detail!
  if (o < 0.22) return
  const L = Math.hypot(b[0] - a[0], b[2] - a[2])
  if (L < 0.8) return
  const ol = Math.hypot(out[0], out[2]) || 1
  const ox = out[0] / ol
  const oz = out[2] / ol
  const len = Math.min(0.75, o + 0.1)
  const m = Math.sqrt(1 + k * k)
  // 局部 x 顺坡朝上（向里），y 朝下：缺的那一面贴着檐底
  const X: V3 = [-ox / m, k / m, -oz / m]
  const Y: V3 = [(-ox * k) / m, -1 / m, (-oz * k) / m]
  const n = Math.max(2, Math.round(L / (D.facade === 0 ? 0.62 : 0.52)))
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    const x = a[0] + (b[0] - a[0]) * t - (ox * len) / 2 + ox * 0.03
    const z = a[2] + (b[2] - a[2]) * t - (oz * len) / 2 + oz * 0.03
    D.add(SHAPE.box, x, a[1] + (b[1] - a[1]) * t - th + (k * len) / 2, z, X, Y, len / 2, 0.09, 0.045, col, GRAIN.wood, 100, w)
  }
}

/** 墙面上的定位：起点 a、沿墙单位向量、外法线、墙脚（y = 0）的高度 */
interface Wall {
  ax: number
  az: number
  T: V3
  N: V3
  yb: number
}
/** 贴着墙的一件：沿墙 x、离地 y，半宽 hx、半高 hy，凸出 d */
function on(w: Host, W: Wall, shape: number, x: number, y: number, hx: number, hy: number, d: number, col: RGB, grain: number, reach: number) {
  w.detail!.add(shape, W.ax + W.T[0] * x, W.yb + y, W.az + W.T[2] * x, W.T, W.N, hx, d, hy, col, grain, reach, w)
}
/** 竖放的一件（局部 x 朝上）：柱、窗梃 */
function post(w: Host, W: Wall, shape: number, x: number, y0: number, y1: number, hw: number, d: number, col: RGB, grain: number, reach: number) {
  w.detail!.add(shape, W.ax + W.T[0] * x, W.yb + (y0 + y1) / 2, W.az + W.T[2] * x, UP, W.N, (y1 - y0) / 2, d, hw, col, grain, reach, w)
}
/** 四根木条的框 */
function frame(w: Host, W: Wall, x: number, y0: number, y1: number, hw: number, t: number, d: number, col: RGB, grain: number, reach: number) {
  for (const s of [-1, 1]) post(w, W, SHAPE.box, x + s * (hw + t), y0 - t * 2, y1 + t * 2, t, d, col, grain, reach)
  on(w, W, SHAPE.box, x, y1 + t, hw + t * 2, t, d * 1.15, col, grain, reach)
  on(w, W, SHAPE.box, x, y0 - t, hw + t * 2.4, t, d * 1.4, col, grain, reach)
}

/** 门窗之外、按材质选的木色（与着色器的木骨架一致） */
function timberWood(seed: number): RGB {
  const tw = hash12(seed, 8.3)
  return tw < 0.5 ? lin(0.13, 0.08, 0.05) : tw < 0.72 ? lin(0.2, 0.17, 0.14) : tw < 0.88 ? lin(0.21, 0.055, 0.035) : lin(0.055, 0.05, 0.048)
}

/**
 * 一面墙：起点 a，沿墙 (dx, dz)、长 L，自 y0 到 y1；mat 为材质编号，win、door 为开窗、开门，style 为立面样式
 */
export function wallDetail(w: Host, a: P, dx: number, dz: number, L: number, y0: number, y1: number, mat: number, style: number, win: boolean, door: boolean) {
  const D = w.detail!
  const cu = D.facade
  // 斗拱层的样式位是层高，不是 STYLE（见 mesh.ts 的 bracketBand）
  if (mat === MAT.dougong || L < 1 || y1 - y0 < 1 || (!win && !door && style !== STYLE.arcade && style !== STYLE.lattice && style !== STYLE.tiers)) return
  const T: V3 = [dx / L, 0, dz / L]
  // 外法线（与 mesh.ts 的 walls 一致）
  const N: V3 = [-T[2], 0, T[0]]
  const yb = w.base + 0.6
  const W: Wall = { ax: a[0], az: a[1], T, N, yb }
  const seed = w.seed / 127
  const H = y1 - yb
  const lo = y0 - yb
  const storey = D.storey
  const c = w.c
  const masonry = mat === MAT.plain || mat === MAT.stone || mat === MAT.brick || mat === MAT.adobe
  const pick = (k: number) => hash12(seed * 19 + 1.7, k)
  const ground = lo < 0.3

  // —— 按开间立柱的几种立面 ——
  if (style === STYLE.arcade || style === STYLE.tiers || style === STYLE.lattice) {
    const bay = style === STYLE.lattice ? (cu < 2 ? 3.9 : 2.9) : cu > 2 ? 3.3 : 2.9
    const nb = Math.max(1, Math.floor(L / bay + 0.35))
    const bw = L / nb
    if (style === STYLE.lattice) {
      const east = cu < 2
      // 朱漆与否的判断同着色器（线性色的红超过绿的四倍）
      const lacq = Math.pow(c[0] / Math.max(1, c[1]), 2.2) > 4
      const cc = east ? (lacq ? lin(0.36, 0.055, 0.035) : mul(c, 0.98)) : lacq ? mul(c, 0.9) : lin(0.17, 0.11, 0.07)
      const bc = east ? (lacq ? lin(0.07, 0.2, 0.2) : mul(c, 0.88)) : lacq ? mul(c, 0.85) : lin(0.2, 0.13, 0.085)
      const bh = east ? 0.31 : 0.17
      for (let i = 0; i <= nb; i++) {
        const x = Math.min(L - 0.16, Math.max(0.16, i * bw))
        post(w, W, east ? SHAPE.roll : SHAPE.box, x, lo, H - 0.12, east ? 0.19 : 0.13, east ? 0.2 : 0.1, cc, GRAIN.wood, 260)
        if (east) on(w, W, SHAPE.box, x, 0.1, 0.27, 0.12, 0.27, STONE, GRAIN.stone, 120)
      }
      on(w, W, SHAPE.box, L / 2, H - bh - 0.1, L / 2, bh - 0.04, 0.09, bc, GRAIN.plain, 240)
      if (ground) on(w, W, SHAPE.box, L / 2, 0.11, L / 2, 0.11, 0.07, east ? lin(0.45, 0.44, 0.42) : cc, GRAIN.stone, 140)
      return
    }
    // 拱廊：开间之间的壁柱，连同柱头与柱础；叠层的每层一道线脚
    const tier = style === STYLE.tiers ? 4.6 : H
    const tiers = style === STYLE.tiers ? Math.max(1, Math.floor(H / 4.6 + 0.25)) : 1
    const pc = mul(c, 1.06)
    for (let k = 0; k < tiers; k++) {
      const b0 = Math.max(lo, k * tier)
      const b1 = k === tiers - 1 ? H : (k + 1) * tier
      for (let i = 0; i <= nb; i++) {
        const x = Math.min(L - 0.16, Math.max(0.16, i * bw))
        post(w, W, cu === 0 ? SHAPE.roll : SHAPE.box, x, b0, b1 - 0.3, 0.15, 0.13, pc, GRAIN.stone, 220)
        on(w, W, SHAPE.box, x, b1 - 1.05, 0.23, 0.09, 0.2, pc, GRAIN.stone, 150)
        on(w, W, SHAPE.box, x, b0 + 0.14, 0.23, 0.14, 0.19, pc, GRAIN.stone, 150)
      }
      on(w, W, SHAPE.box, L / 2, b1 - 0.16, L / 2, 0.14, 0.14, pc, GRAIN.stone, 260)
    }
    return
  }
  if (style === STYLE.lancet) {
    // 长窗的石窗台与墙顶的线脚
    on(w, W, SHAPE.box, L / 2, H - 0.16, L / 2, 0.15, 0.14, mul(c, 1.06), GRAIN.stone, 260)
    if (ground) on(w, W, SHAPE.box, L / 2, 0.4, L / 2, 0.42, 0.1, mul(c, 0.94), GRAIN.stone, 240)
    return
  }
  if (style === STYLE.koshi) {
    // 町家的格子：底层每开间的柱、鸭居与一根根格棂
    const nb = Math.max(1, Math.floor(L / 1.82 + 0.35))
    const bw = L / nb
    const wood = lin(0.105, 0.065, 0.042)
    for (let i = 0; i <= nb; i++) post(w, W, SHAPE.box, Math.min(L - 0.07, Math.max(0.07, i * bw)), Math.max(0, lo), Math.min(H, 2.75), 0.07, 0.07, wood, GRAIN.wood, 170)
    if (ground) {
      on(w, W, SHAPE.box, L / 2, 2.46, L / 2, 0.1, 0.1, wood, GRAIN.wood, 200)
      const dr = Math.floor(nb * 0.5)
      for (let i = 0; i < nb; i++) {
        if (i === dr) continue
        on(w, W, SHAPE.box, (i + 0.5) * bw, 0.27, bw / 2 - 0.07, 0.06, 0.09, wood, GRAIN.wood, 120)
        const n = Math.max(3, Math.round((bw - 0.2) / 0.16))
        for (let k = 0; k < n; k++) post(w, W, SHAPE.box, i * bw + 0.1 + ((k + 0.5) * (bw - 0.2)) / n, 0.32, 2.36, 0.022, 0.07, wood, GRAIN.wood, 80)
      }
    }
    if (win && H > storey + 1.2) on(w, W, SHAPE.box, L / 2, storey + Math.min(1.35, (H - storey) * 0.5) - 0.5, L / 2 - 0.2, 0.05, 0.08, mul(c, 0.95), GRAIN.plain, 120)
    return
  }
  if (style !== STYLE.house && style !== STYLE.shop && style !== STYLE.upper) return

  const bay = [2.5, 3, 1.82, 3.4][cu]
  const nb = Math.max(1, Math.floor(L / bay + 0.35))
  const bw = L / nb
  const dr = door && ground ? Math.floor(nb * 0.5) : -1
  const shop = style === STYLE.shop && ground
  const doorHalf = [0.58, 0.8, 0.8, 0.55][cu]

  // 最高一排窗的窗顶到墙顶的余地：放得下才加檐下的线脚（屋面在墙线处与墙顶齐平，线脚要让开板厚）
  const headY = [2.25, 2.15, 2.1, 2.37][cu] + 0.16
  let clear = H - lo
  for (let k = 0; k * storey < H; k++) if (k * storey + headY + 0.14 < H) clear = H - k * storey - headY
  // —— 勒脚：绕开门洞 ——
  if (ground && !shop && (cu < 2 || cu === 3 || mat === MAT.stone)) {
    const ph = cu === 1 ? 0.3 : 0.24
    const pc = cu === 3 ? mul(c, 0.86) : mat === MAT.stone || mat === MAT.brick ? mul(c, 0.82) : lin(0.36, 0.34, 0.3)
    const piece = (x0: number, x1: number) => {
      if (x1 - x0 > 0.15) on(w, W, SHAPE.box, (x0 + x1) / 2, ph - 0.2, (x1 - x0) / 2, ph + 0.2, 0.07, pc, GRAIN.stone, 230)
    }
    if (dr >= 0) {
      const m = (dr + 0.5) * bw
      piece(0, m - doorHalf - 0.14)
      piece(m + doorHalf + 0.14, L)
    } else piece(0, L)
  }
  // —— 木骨架、穿斗、真壁的柱与梁 ——
  const y00 = Math.max(0, lo)
  if (mat === MAT.timber && cu === 0) {
    const wood = timberWood(seed)
    const from = Math.max(storey, lo)
    const top = Math.floor((H + 0.2) / storey)
    if (H - from > 1) {
      for (let i = 0; i <= nb; i++) post(w, W, SHAPE.box, Math.min(L - 0.09, Math.max(0.09, i * bw)), from, H - 0.16, 0.09, 0.05, wood, GRAIN.wood, 230)
      for (let k = Math.ceil(from / storey - 0.05); k <= top; k++) on(w, W, SHAPE.box, L / 2, Math.min(H - 0.36, k * storey + 0.02), L / 2, 0.11, 0.075, wood, GRAIN.wood, 260)
      // 挑出的楼层：楼板的搁栅头
      if (lo > storey - 0.4) {
        const n = Math.max(2, Math.round(L / 0.6))
        for (let i = 0; i < n; i++) on(w, W, SHAPE.box, ((i + 0.5) * L) / n, lo + 0.02, 0.07, 0.09, 0.14, wood, GRAIN.wood, 110)
      }
    }
  } else if (mat === MAT.frame) {
    const wood = lin(0.13, 0.075, 0.045)
    for (let i = 0; i <= nb * 3; i++) post(w, W, SHAPE.box, Math.min(L - 0.07, Math.max(0.07, (i * bw) / 3)), y00, H - 0.16, 0.065, 0.045, wood, GRAIN.wood, 200)
  } else if (mat === MAT.wa) {
    const wood = lin(0.16, 0.11, 0.075)
    for (let i = 0; i <= nb; i++) post(w, W, SHAPE.box, Math.min(L - 0.08, Math.max(0.08, i * bw)), y00, H - 0.16, 0.075, 0.045, wood, GRAIN.wood, 210)
    for (let k = 0; k * storey < H - 1; k++) if ((k + 1) * storey - 0.35 < H && (k + 1) * storey - 0.35 > y00) on(w, W, SHAPE.box, L / 2, (k + 1) * storey - 0.35, L / 2, 0.065, 0.06, wood, GRAIN.wood, 200)
  } else if (masonry) {
    if (cu === 0) {
      // 檐下的飞檐、层间的线脚、墙角的隅石
      const trim = mat === MAT.brick ? mul(c, 1.12) : mat === MAT.stone ? mul(c, 1.08) : pick(1) > 0.5 ? STONE : mul(c, 1.06)
      if (clear > 0.7) {
        on(w, W, SHAPE.box, L / 2, H - 0.5, L / 2, 0.1, 0.11, trim, GRAIN.stone, 260)
        on(w, W, SHAPE.box, L / 2, H - 0.65, L / 2, 0.05, 0.055, trim, GRAIN.stone, 150)
      }
      if (pick(2) > 0.4) for (let k = 1; k * storey < H - 1.6; k++) if (k * storey > lo + 0.3) on(w, W, SHAPE.box, L / 2, k * storey + 0.02, L / 2, 0.075, 0.06, trim, GRAIN.stone, 230)
      if (pick(3) > 0.5 && ground) {
        const q = mat === MAT.brick || mat === MAT.plain ? STONE : mul(c, 1.1)
        const n = Math.floor((H - 0.75) / 0.44)
        for (let i = 0; i < n; i++)
          for (const e of [0, 1]) {
            const hx = (i + e) & 1 ? 0.23 : 0.14
            on(w, W, SHAPE.box, e ? L - hx : hx, 0.72 + i * 0.44, hx, 0.195, 0.045, q, GRAIN.stone, 180)
          }
      }
    } else if (cu === 1) {
      // 墙顶叠涩的几皮砖
      if (clear > 0.5) {
        on(w, W, SHAPE.box, L / 2, H - 0.33, L / 2, 0.06, 0.14, mul(c, 0.94), GRAIN.stone, 200)
        on(w, W, SHAPE.box, L / 2, H - 0.45, L / 2, 0.05, 0.08, mul(c, 0.94), GRAIN.stone, 150)
      }
    } else if (cu === 3) {
      on(w, W, SHAPE.box, L / 2, H - 0.06, L / 2, 0.08, 0.06, mul(c, 1.06), GRAIN.plain, 230)
      // 土坯房伸出墙外的木梁头
      if (mat === MAT.adobe && pick(4) > 0.35) {
        const n = Math.max(2, Math.round(L / 0.85))
        const wood: RGB = [106, 82, 58]
        for (let i = 0; i < n; i++) on(w, W, SHAPE.box, ((i + 0.5) * L) / n, H - 0.42, 0.06, 0.06, 0.3, wood, GRAIN.wood, 170)
      }
    }
  }

  // —— 门 ——
  if (dr >= 0 && !shop) {
    const x = (dr + 0.5) * bw
    const dh = [1.18, 1.12, 1.12, 1.2][cu] * 2
    if (bw > doorHalf * 2 + 0.3 && H > dh + 0.4) {
      const fc = cu === 0 ? lin(0.55, 0.5, 0.43) : cu === 3 ? STONE : lin(0.12, 0.08, 0.05)
      const g = cu === 0 || cu === 3 ? GRAIN.stone : GRAIN.wood
      for (const s of [-1, 1]) post(w, W, SHAPE.box, x + s * (doorHalf + 0.09), 0, dh + 0.04, 0.09, 0.09, fc, g, 170)
      on(w, W, SHAPE.box, x, dh + 0.12, doorHalf + 0.26, 0.09, 0.14, fc, g, 180)
      // 台阶
      on(w, W, SHAPE.box, x, -0.1, doorHalf + 0.28, 0.2, 0.42, lin(0.45, 0.43, 0.4), GRAIN.stone, 160)
      if (cu === 0 && pick(5) > 0.6) {
        // 门上的小雨棚：两根牛腿托着
        const k = 0.42
        const m = Math.sqrt(1 + k * k)
        D.add(SHAPE.box, W.ax + T[0] * x + N[0] * 0.36, yb + dh + 0.62, W.az + T[2] * x + N[2] * 0.36, T, [(N[0] * k) / m, 1 / m, (N[2] * k) / m], doorHalf + 0.34, 0.05, 0.42, lin(0.16, 0.1, 0.07), GRAIN.shingle, 190, w)
        for (const s of [-1, 1]) on(w, W, SHAPE.box, x + s * (doorHalf + 0.12), dh + 0.42, 0.045, 0.045, 0.6, lin(0.2, 0.13, 0.085), GRAIN.wood, 130)
      }
      if (cu === 1) {
        // 门簪与门枕石
        for (const s of [-1, 1]) on(w, W, SHAPE.box, x + s * (doorHalf + 0.06), 0.16, 0.12, 0.2, 0.26, STONE, GRAIN.stone, 120)
        for (const s of [-0.4, 0.4]) on(w, W, SHAPE.box, x + s, dh + 0.12, 0.06, 0.06, 0.22, lin(0.3, 0.09, 0.05), GRAIN.wood, 90)
      }
    }
  }
  if (shop) {
    // 铺面的木柱与过梁、柜台板
    const wood = cu === 1 || cu === 2 ? lin(0.2, 0.13, 0.085) : lin(0.24, 0.16, 0.1)
    const sw = bw * 0.5 - 0.2
    if (bw > 1.6 && H > 2.9)
      for (let i = 0; i < nb; i++) {
        const x = (i + 0.5) * bw
        for (const s of [-1, 1]) post(w, W, SHAPE.box, x + s * sw, 0, 2.5, 0.075, 0.09, wood, GRAIN.wood, 190)
        on(w, W, SHAPE.box, x, 2.56, sw + 0.12, 0.1, 0.13, wood, GRAIN.wood, 210)
        if (i !== dr) on(w, W, SHAPE.box, x, 0.9, sw, 0.035, 0.24, mul(wood, 1.15), GRAIN.wood, 150)
      }
  }

  // —— 窗 ——
  if (!win) return
  const wv = hash12(seed, 9.1)
  const shC = ((): RGB => {
    const hs = hash12(seed, 5.1)
    return hs < 0.3 ? lin(0.12, 0.22, 0.13) : hs < 0.55 ? lin(0.12, 0.17, 0.26) : hs < 0.8 ? lin(0.32, 0.08, 0.06) : lin(0.26, 0.17, 0.1)
  })()
  const floors = Math.ceil(H / storey)
  for (let k = 0; k < floors; k++) {
    const gr = k === 0
    if (gr && (cu === 3 || style === STYLE.upper)) continue
    if (gr && shop) continue
    let hw: number
    let hh: number
    let cy: number
    if (cu === 0) {
      ;[hw, hh] = wv < 0.4 ? [0.46, 0.7] : wv < 0.62 ? [0.66, 0.62] : wv < 0.82 ? [0.36, 0.78] : [0.42, 0.5]
      cy = 1.55
    } else if (cu === 1) [hw, hh, cy] = [0.62, 0.6, 1.55]
    else if (cu === 2) [hw, hh, cy] = gr ? [0.72, 0.6, 1.5] : [0.55, 0.32, 1.7]
    else [hw, hh, cy] = [0.36, 0.62, 1.75]
    if (bw <= hw * 2 + 0.5 || cy + hh + 0.3 >= H - k * storey) continue
    const y = k * storey + cy
    if (y - hh < lo) continue
    const arch = cu === 3 || (cu === 0 && (mat === MAT.stone || mat === MAT.brick) && wv > 0.3 && wv < 0.8)
    for (let i = 0; i < nb; i++) {
      if (gr && i === dr) continue
      const x = (i + 0.5) * bw
      if (cu === 0) {
        on(w, W, SHAPE.box, x, y - hh - 0.045, hw + 0.1, 0.05, 0.13, SILL, GRAIN.stone, 170)
        if (mat !== MAT.timber && !arch) on(w, W, SHAPE.box, x, y + hh + 0.08, hw + 0.11, 0.08, 0.075, STONE, GRAIN.stone, 170)
        const sh = hash12(seed, 2.3) > 0.45 && mat !== MAT.stone && !arch && hw < 0.6
        if (sh) {
          for (const s of [-1, 1]) {
            // 略微敞开一点的百叶：外侧离墙远些
            const t = 0.1 + 0.1 * hash12(seed * 91 + i, k + s * 3)
            const X: V3 = [T[0] * s + N[0] * t, 0, T[2] * s + N[2] * t]
            const l = Math.hypot(X[0], X[2])
            const u: V3 = [X[0] / l, 0, X[2] / l]
            const n: V3 = [N[0] - T[0] * s * t, 0, N[2] - T[2] * s * t]
            const px = x + s * (hw + 0.02 + hw / 2)
            D.add(SHAPE.box, W.ax + T[0] * px + N[0] * (0.03 + (hw / 2) * t), yb + y, W.az + T[2] * px + N[2] * (0.03 + (hw / 2) * t), u, [n[0] / l, 0, n[2] / l], hw / 2, 0.022, hh, shC, GRAIN.louver, 190, w)
          }
        } else if (!arch && mat !== MAT.timber) for (const s of [-1, 1]) post(w, W, SHAPE.box, x + s * (hw + 0.045), y - hh, y + hh, 0.05, 0.05, STONE, GRAIN.stone, 130)
        // 窗台上的花箱
        if (!gr && pick(6) > 0.62 && hash12(seed * 53 + i, k) > 0.35) {
          on(w, W, SHAPE.box, x, y - hh + 0.06, hw * 0.92, 0.075, 0.24, lin(0.2, 0.12, 0.08), GRAIN.wood, 130)
          D.add(SHAPE.roll, W.ax + T[0] * x + N[0] * 0.14, yb + y - hh + 0.1, W.az + T[2] * x + N[2] * 0.14, T, UP, hw * 0.9, 0.17, 0.14, [84, 118, 58], GRAIN.leaf, 150, w)
        }
      } else if (cu === 3) {
        on(w, W, SHAPE.box, x, y - hh - 0.045, hw + 0.1, 0.05, 0.12, mul(c, 1.08), GRAIN.stone, 150)
        for (const s of [-1, 1]) post(w, W, SHAPE.box, x + s * (hw + 0.07), y - hh, y + hh * 0.4, 0.05, 0.045, mul(c, 1.08), GRAIN.plain, 110)
      } else {
        const fc = cu === 2 ? lin(0.16, 0.11, 0.07) : wv < 0.3 ? lin(0.33, 0.08, 0.05) : wv < 0.8 ? lin(0.15, 0.085, 0.05) : lin(0.08, 0.13, 0.11)
        frame(w, W, x, y - hh, y + hh, hw, 0.04, 0.07, fc, GRAIN.wood, 150)
        // 窗上的小披檐：东方的砖挑檐、和式的木板庇
        if (cu === 1 ? masonry && pick(7) > 0.45 : gr && pick(7) > 0.5) on(w, W, SHAPE.box, x, y + hh + 0.24, hw + 0.2, 0.05, cu === 1 ? 0.2 : 0.42, cu === 1 ? mul(c, 0.8) : lin(0.14, 0.1, 0.075), GRAIN.wood, 170)
        if (cu === 2 && gr) for (let q = 0; q < 6; q++) post(w, W, SHAPE.box, x - hw + ((q + 0.5) * hw * 2) / 6, y - hh, y + hh, 0.02, 0.055, fc, GRAIN.wood, 75)
      }
    }
  }
}
