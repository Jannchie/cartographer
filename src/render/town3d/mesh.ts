/**
 * 聚落沙盘的几何写入器与参数化构件（墙体、勒脚、平顶、两坡、四坡、歇山、攒尖、单坡、旋转体）。
 * 屋面是有厚度的板：屋面、底板（出檐下可见）、檐口封檐板与山面的博风边；墙面带沿墙坐标，窗与门在着色器里按墙居中排布。
 * 纯函数，不依赖 three.js 与 DOM，可在 Worker 里运行。坐标单位为米：x 向东、y 向上、z 向南（聚落平面的 y）。
 * 三角形按所在的块写进各自的缓冲（块供视锥裁剪），每个顶点带生卒与地基高度：
 * 成长回放只改着色器里的人口，不重建几何。
 */
import { signedArea, unit, type P, type Poly } from '../../settlement/geom'
import { GRAIN, SHAPE, eaveDetail, ridgeDetail, roofDetail, roofPlane, type DetailSink, type Fit, type Sag, wallDetail } from './detail'
import { DOOR, MAT, ROOF_UV, STYLE, TILE, WIN } from './materials'

export { DOOR, MAT, STYLE, WIN }

export type RGB = readonly [number, number, number]

/** 一块网格（可转移的类型化数组） */
export interface TownChunk {
  /** 顶点位置（米） */
  pos: Float32Array
  /** 法线（Int8 归一化） */
  nrm: Int8Array
  /** sRGB 颜色 + 材质字节（a：低 6 位为材质 MAT，WIN 位为开窗的墙面，DOOR 位为开门的墙面） */
  col: Uint8Array
  /** 每顶点的立面坐标：墙面为 (沿墙米数, 墙长 + 1024 × 立面样式 STYLE, 墙顶高度)，其余为 0 */
  uv: Float32Array
  /** 每顶点 (出生人口, 消亡人口, 地基高度) */
  life: Float32Array
  /** 每个三角形所属建筑在 st.buildings 中的下标（城墙、桥、码头等为 -1） */
  ids: Int32Array
  /** 包围盒 [x0, y0, z0, x1, y1, z1]（米） */
  box: number[]
}

/** 不会消亡：Infinity 进不了顶点属性的部分驱动，用一个大数 */
export const NEVER = 1e9

/** 每块的缓冲：各属性按顶点数一起增长 */
class Buf {
  /** 顶点数与容量 */
  n = 0
  cap = 768
  pos = new Float32Array(this.cap * 3)
  /** 法线，第四位是所在实体的随机数（见 Writer.seed） */
  nrm = new Int8Array(this.cap * 4)
  col = new Uint8Array(this.cap * 4)
  life = new Float32Array(this.cap * 3)
  uv = new Float32Array(this.cap * 3)
  ids = new Int32Array(this.cap / 3)
  box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  grow() {
    const cap = this.cap * 2
    const f = (a: Float32Array, k: number) => {
      const b = new Float32Array(cap * k)
      b.set(a)
      return b
    }
    this.pos = f(this.pos, 3)
    this.life = f(this.life, 3)
    this.uv = f(this.uv, 3)
    const nrm = new Int8Array(cap * 4)
    nrm.set(this.nrm)
    this.nrm = nrm
    const col = new Uint8Array(cap * 4)
    col.set(this.col)
    this.col = col
    const ids = new Int32Array(cap / 3)
    ids.set(this.ids)
    this.ids = ids
    this.cap = cap
  }
}

/**
 * 写入器：先用 at() 选块、设好颜色 c 与生卒，再写三角形。
 * 三角形逆时针（从外侧看）为正面；tri 的法线按三角形求出（平面），triN 逐顶点给法线（圆柱、穹顶这类光滑表面）
 */
export class Writer {
  private bufs: Buf[]
  private cur: Buf
  /** 当前颜色（sRGB 0~255）与材质字节（MAT，开窗的墙面再加 WIN、开门的墙面加 DOOR） */
  c: RGB = [255, 255, 255]
  face = 0
  /** 立面样式（STYLE）：walls 写墙面时编进立面坐标 */
  style = 0
  /** 当前三角形各顶点的立面坐标（墙面：沿墙米数、墙长与墙顶高度）；不给为 0 */
  uvOf: ((p: V3) => readonly [number, number, number]) | null = null
  /** 屋顶构件用的材质：屋面、山墙面、屋面板厚（米）、檐底 */
  roofFace: number = MAT.tile
  gableFace: number = MAT.plaster
  roofTh = 0.18
  soffit: number = MAT.plain
  /** 山墙尖开一扇阁楼窗（gable 写山墙时带上立面坐标与开窗位） */
  gableWin = false
  /** 屋顶底下是封闭的屋子（民居）：墙线以内的底板看不见，不建 */
  closed = false
  /** 山墙尖的开窗样式：居中一扇阁楼窗，或高大山墙上的一排排小窗（STYLE.loft） */
  gableStyle: number = STYLE.attic
  born = 0
  died = NEVER
  id = -1
  /** 顶点收束到邻屋的墙外（neighbours.ts）；为空时不收 */
  fit: Fit | null = null
  /** 近景的立体细节（detail.ts）；为空时不收 */
  detail: DetailSink | null = null
  /** 荒废了（见 collapse）：随机数沿用完好时的，着色器按最旧的算 */
  derelict = false
  private ground = 0
  /** 每个实体的随机数（0 ~ 127）：着色器与立体细节据此取同样的窗型、木色、百叶 */
  seed = 0
  /** 地基高度（成长升降的支点）；设它时一并换随机数 */
  get base() {
    return this.ground
  }
  set base(y: number) {
    this.ground = y
    if (this.derelict) return
    const x = Math.sin(y * 12.9898 + this.born * 0.0731) * 43758.5453
    this.seed = Math.floor((x - Math.floor(x)) * 128)
  }

  constructor(
    private width: number,
    private height: number,
    private nx: number,
    private nz: number,
  ) {
    this.bufs = Array.from({ length: nx * nz }, () => new Buf())
    this.cur = this.bufs[0]
  }

  /** 新的一个实体：材质与屋顶样式恢复默认（免得沿用上一个实体留下的） */
  begin(born: number, died: number) {
    this.born = born
    this.died = died
    this.face = 0
    this.style = 0
    this.roofFace = MAT.tile
    this.gableFace = MAT.plaster
    this.roofTh = 0.18
    this.soffit = MAT.plain
    this.gableWin = false
    this.gableStyle = STYLE.attic
    this.derelict = false
    this.uvOf = null
  }

  /** 刚写完的实体到时刻 at 倒塌：接着写它的废墟，同一栋房子，随机数不换 */
  collapse(at: number) {
    this.begin(at, NEVER)
    this.derelict = true
  }

  /** 选定点 (x, z) 所在的块 */
  at(x: number, z: number) {
    const i = Math.min(this.nx - 1, Math.max(0, Math.floor((x / this.width) * this.nx)))
    const j = Math.min(this.nz - 1, Math.max(0, Math.floor((z / this.height) * this.nz)))
    this.cur = this.bufs[j * this.nx + i]
  }

  private vert(B: Buf, p: V3, nx: number, ny: number, nz: number) {
    const k = B.n * 3
    const at = this.fit ? this.fit(p) : p
    const x = at[0]
    const y = at[1]
    const z = at[2]
    B.pos[k] = x
    B.pos[k + 1] = y
    B.pos[k + 2] = z
    B.life[k] = this.born
    B.life[k + 1] = this.died
    B.life[k + 2] = this.base
    const q = B.n * 4
    B.nrm[q] = nx
    B.nrm[q + 1] = ny
    B.nrm[q + 2] = nz
    // 荒废的取负
    B.nrm[q + 3] = this.derelict ? -Math.max(1, this.seed) : this.seed
    const c = this.c
    B.col[q] = c[0]
    B.col[q + 1] = c[1]
    B.col[q + 2] = c[2]
    B.col[q + 3] = this.face
    if (this.uvOf) {
      const uv = this.uvOf(p)
      B.uv[k] = uv[0]
      B.uv[k + 1] = uv[1]
      B.uv[k + 2] = uv[2]
    }
    const box = B.box
    if (x < box[0]) box[0] = x
    if (y < box[1]) box[1] = y
    if (z < box[2]) box[2] = z
    if (x > box[3]) box[3] = x
    if (y > box[4]) box[4] = y
    if (z > box[5]) box[5] = z
    B.n++
  }

  tri(a: V3, b: V3, c: V3) {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    // 每个三角形都要求一次：Math.sqrt 比三参数的 Math.hypot 快约十倍，结果量化成 Int8 后没有差别
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz)
    // 退化的三角形（收成一点的屋脊端）不写
    if (l < 1e-9) return
    nx = Math.round((nx / l) * 127)
    ny = Math.round((ny / l) * 127)
    nz = Math.round((nz / l) * 127)
    const B = this.cur
    if (B.n + 3 > B.cap) B.grow()
    B.ids[B.n / 3] = this.id
    this.vert(B, a, nx, ny, nz)
    this.vert(B, b, nx, ny, nz)
    this.vert(B, c, nx, ny, nz)
  }

  /**
   * 逐顶点给法线的三角形（法线不必归一）；绕向按法线自动决定，退化的不写
   */
  triN(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3) {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    const gx = uy * vz - uz * vy
    const gy = uz * vx - ux * vz
    const gz = ux * vy - uy * vx
    if (gx * gx + gy * gy + gz * gz < 1e-18) return
    const B = this.cur
    if (B.n + 3 > B.cap) B.grow()
    B.ids[B.n / 3] = this.id
    const put = (p: V3, n: V3) => {
      const l = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1
      this.vert(B, p, Math.round((n[0] / l) * 127), Math.round((n[1] / l) * 127), Math.round((n[2] / l) * 127))
    }
    put(a, na)
    if (gx * (na[0] + nb[0] + nc[0]) + gy * (na[1] + nb[1] + nc[1]) + gz * (na[2] + nb[2] + nc[2]) >= 0) {
      put(b, nb)
      put(c, nc)
    } else {
      put(c, nc)
      put(b, nb)
    }
  }

  /** 四边形 abcd（逆时针） */
  quad(a: V3, b: V3, c: V3, d: V3) {
    this.tri(a, b, c)
    this.tri(a, c, d)
  }

  /** 逐顶点给法线的四边形 */
  quadN(a: V3, b: V3, c: V3, d: V3, na: V3, nb: V3, nc: V3, nd: V3) {
    this.triN(a, b, c, na, nb, nc)
    this.triN(a, c, d, na, nc, nd)
  }

  /** 朝向 out 一侧的三角形（绕向按 out 自动决定，免得山墙这类拼出来的面被背面剔除） */
  triOut(a: V3, b: V3, c: V3, out: V3) {
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1])
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (nx * out[0] + ny * out[1] + nz * out[2] >= 0) this.tri(a, b, c)
    else this.tri(a, c, b)
  }
  /** 朝向 out 一侧的平面四边形 */
  quadOut(a: V3, b: V3, c: V3, d: V3, out: V3) {
    this.triOut(a, b, c, out)
    this.triOut(a, c, d, out)
  }

  /**
   * 屋面板的一块：上表面 abcd（当前颜色与材质），下面压低 th 的底板（颜色 under、檐底材质，朝下；null 时不建）。
   * sag：屋面塌了腰，沿 ab 分段。法线仍取没塌时的平面：明暗与瓦垄不在折线处断开
   */
  slabQuad(a: V3, b: V3, c: V3, d: V3, th: number, under: RGB | null, sag?: Sag) {
    if (this.detail) roofDetail(this, [a, b, c, d], this.face, sag)
    // 瓦面带上屋面坐标，与 roofDetail 排瓦件用的同一个平面
    const uv = this.uvOf
    if (!uv && TILED.has(this.face)) this.uvOf = this.roofUv([a, b, c, d])
    if (!sag) {
      this.quadOut(a, b, c, d, UP)
      this.uvOf = uv
      if (under) this.underside(a, b, c, d, th, under)
      return
    }
    const n = upNormal(a, b, d)
    const cuts = (p: V3, q: V3) =>
      Array.from({ length: sag.cuts + 1 }, (_, i): V3 => {
        const m = lerp3(p, q, i / sag.cuts)
        return [m[0], m[1] - sag.at(m[0], m[2]), m[2]]
      })
    const lo = cuts(a, b)
    const hi = cuts(d, c)
    for (let i = 0; i < sag.cuts; i++) this.quadN(lo[i], lo[i + 1], hi[i + 1], hi[i], n, n, n, n)
    this.uvOf = uv
    if (under) for (let i = 0; i < sag.cuts; i++) this.underside(lo[i], lo[i + 1], hi[i + 1], hi[i], th, under)
  }

  /** 一块坡面上各点的屋面坐标（收束过的点按收束后的位置算） */
  private roofUv(quad: V3[]) {
    const { fit } = this
    const plane = roofPlane(fit ? quad.map(fit) : quad)
    if (!plane) return null
    return (p: V3): [number, number, number] => {
      const q = fit ? fit(p) : p
      return [plane.along(q[0], q[2]), plane.down(q[0], q[2]), ROOF_UV]
    }
  }

  /** 屋面板朝下的一面：压低 th，颜色 under、檐底材质 */
  private underside(a: V3, b: V3, c: V3, d: V3, th: number, under: RGB) {
    const lo = (p: V3): V3 => [p[0], p[1] - th, p[2]]
    const col = this.c
    const face = this.face
    this.c = under
    this.face = this.soffit
    this.quadOut(lo(a), lo(b), lo(c), lo(d), DOWN)
    this.c = col
    this.face = face
  }

  /** 板的一条边：边 ab 与压低 th 后的边围成的竖条，朝向 out */
  edgeStrip(a: V3, b: V3, th: number, out: V3) {
    this.quadOut(a, b, [b[0], b[1] - th, b[2]], [a[0], a[1] - th, a[2]], out)
  }

  /** 已写的三角形数 */
  get tris() {
    let s = 0
    for (const b of this.bufs) s += b.n / 3
    return s
  }

  finish(): TownChunk[] {
    return this.bufs
      .filter((b) => b.n > 0)
      .map((b) => ({ pos: b.pos.slice(0, b.n * 3), nrm: b.nrm.slice(0, b.n * 4), col: b.col.slice(0, b.n * 4), uv: b.uv.slice(0, b.n * 3), life: b.life.slice(0, b.n * 3), ids: b.ids.slice(0, b.n / 3), box: b.box }))
  }
}

export type V3 = [number, number, number]
export const DOWN: V3 = [0, -1, 0]
export const UP: V3 = [0, 1, 0]

/** 铺瓦的材质 */
const TILED = new Set<number>(Object.keys(TILE).map((k) => MAT[k as keyof typeof TILE]))
export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
/** 过 a、b、d 的平面朝上的法线 */
function upNormal(a: V3, b: V3, d: V3): V3 {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
  const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
  return n[1] < 0 ? [-n[0], -n[1], -n[2]] : n
}
/** 颜色按比例压暗（屋面底板、脊瓦） */
export const shade = (c: RGB, k: number): RGB => [Math.min(255, Math.round(c[0] * k)), Math.min(255, Math.round(c[1] * k)), Math.min(255, Math.round(c[2] * k))]
/** 两色相混 */
export const mixRGB = (a: RGB, b: RGB, t: number): RGB => [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)]

/** 屋面板的侧边与底板的颜色：屋面色压暗、偏向木色（封檐板、望板） */
export const underOf = (roof: RGB): RGB => mixRGB(shade(roof, 0.62), [98, 82, 66], 0.35)

/** 平面点 + 高度 → 三维点 */
export const v3 = (p: P, y: number): V3 => [p[0], y, p[1]]


/** 统一成从上方看为逆时针（三维中外法线朝外、顶面朝上的绕向） */
function upward(ring: P[]): P[] {
  return signedArea(ring) < 0 ? ring : [...ring].reverse()
}

/**
 * 逐面墙的开窗与开门（facade.ts 的分析结果）；alt 给某一面墙另换材质字节、立面样式与颜色（临街的铺面、教堂的正立面）
 */
export interface WallFac {
  win: boolean[]
  door: number
  alt?: (k: number) => { face: number; style: number; c?: RGB } | null | undefined
}

/** 墙面的立面坐标：沿墙米数自起点量起，墙长里编进立面样式 */
const wallUv = (w: Writer, ax: number, az: number, dx: number, dz: number, L: number, top: number) => {
  const uv: [number, number, number] = [0, Math.min(1000, Math.max(0.25, L)) + 1024 * w.style, top]
  w.uvOf = (p) => ((uv[0] = ((p[0] - ax) * dx + (p[2] - az) * dz) / L), uv)
}

/**
 * 竖直外墙：环从 y0 拉到 y1（y1 可逐点给出，随地形起伏的墙顶）。
 * 当前材质带 WIN 位（可开窗的立面）时，fac 给出逐面墙（ring[k] → ring[k + 1]）开不开窗、门开在哪面：
 * 不开窗的墙去掉 WIN 位，开门的墙加 DOOR 位。
 * smooth 为折角的余弦阈值：相邻两面墙的夹角小于它时共用顶点法线（圆塔、半圆后殿的弧面），缺省全是平面
 */
export function walls(w: Writer, ring: P[], y0: number, y1: number | number[], fac?: WallFac, smooth = 2) {
  const flip = signedArea(ring) >= 0
  const r = flip ? [...ring].reverse() : ring
  const tops = Array.isArray(y1) ? (flip ? [...y1].reverse() : y1) : null
  const face = w.face
  const style = w.style
  const col = w.c
  const n = r.length
  // 各面墙的外法线
  let nrm: V3[] | null = null
  if (smooth < 1) {
    nrm = r.map((a, i) => {
      const b = r[(i + 1) % n]
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      return [-(b[1] - a[1]) / L, 0, (b[0] - a[0]) / L] as V3
    })
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    // 反转后的第 i 段对应原环的第 n − 2 − i 段
    const k = flip ? (2 * n - 2 - i) % n : i
    const tp = tops ? tops[i] : (y1 as number)
    const tq = tops ? tops[j] : (y1 as number)
    // 沿墙坐标：从这面墙的起点量起（米），连同墙长与墙顶（取两端低的一端），着色器据此让窗居中排布、放不下整扇的不画
    const ax = r[i][0]
    const az = r[i][1]
    const dx = r[j][0] - ax
    const dz = r[j][1] - az
    const L = Math.hypot(dx, dz) || 1
    w.face = fac && face & WIN ? (face & ~WIN) | (fac.win[k] ? WIN : 0) | (fac.door === k ? DOOR : 0) : face
    const alt = fac?.alt?.(k)
    if (alt) {
      w.face = alt.face
      w.style = alt.style
      if (alt.c) w.c = alt.c
    }
    wallUv(w, ax, az, dx, dz, L, Math.min(tp, tq))
    const a = v3(r[i], y0)
    const b = v3(r[j], y0)
    const c = v3(r[j], tq)
    const d = v3(r[i], tp)
    if (nrm) {
      const m = nrm[i]
      const p = nrm[(i - 1 + n) % n]
      const q = nrm[j]
      const na: V3 = p[0] * m[0] + p[2] * m[2] > smooth ? [p[0] + m[0], 0, p[2] + m[2]] : m
      const nb: V3 = q[0] * m[0] + q[2] * m[2] > smooth ? [q[0] + m[0], 0, q[2] + m[2]] : m
      w.quadN(a, b, c, d, na, nb, nb, na)
    } else {
      w.quad(a, b, c, d)
      if (w.detail) wallDetail(w, r[i], dx, dz, L, y0, Math.min(tp, tq), w.face & 63, w.style, !!(w.face & WIN), !!(w.face & DOOR))
    }
    if (alt) {
      w.style = style
      w.c = col
    }
  }
  w.face = face
  w.uvOf = null
}

/**
 * 单独的一面墙：自 a 到 b，y0 到 y1，朝 out 一侧（平面向量，只用来定朝向）；带立面坐标，用当前材质与立面样式
 */
export function wall1(w: Writer, a: P, b: P, y0: number, y1: number, out: P) {
  let dx = b[0] - a[0]
  let dz = b[1] - a[1]
  // 外法线取 (−dz, dx)：与 out 反向时两端对调
  if (-dz * out[0] + dx * out[1] < 0) {
    const t = a
    a = b
    b = t
    dx = -dx
    dz = -dz
  }
  const L = Math.hypot(dx, dz) || 1
  wallUv(w, a[0], a[1], dx, dz, L, y1)
  w.quad(v3(a, y0), v3(b, y0), v3(b, y1), v3(a, y1))
  w.uvOf = null
}

/**
 * 斗拱层：沿环自 y0 到 y1 的一圈。这种材质的立面样式位记的是层高（每 0.15 米一档，着色器按它排斗拱），
 * 不是 STYLE 编号（细节层 wallDetail 因此跳过这种材质）
 */
export function bracketBand(w: Writer, ring: P[], y0: number, y1: number) {
  const { style } = w
  w.face = MAT.dougong
  w.style = Math.min(15, Math.max(1, Math.round((y1 - y0) / 0.15)))
  walls(w, ring, y0, y1)
  w.style = style
}

/** 沿环一圈朝里的墙面（栏杆、栏板的内侧；walls 总是朝外） */
export function wallsInward(w: Writer, ring: P[], y0: number, y1: number) {
  const s = signedArea(ring) >= 0 ? 1 : -1
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    wall1(w, a, b, y0, y1, [-(b[1] - a[1]) * s, (b[0] - a[0]) * s])
  }
}

/** 一圈木格栏杆：薄的一层，里外两面 */
export function railing(w: Writer, ring: P[], y0: number, y1: number) {
  w.face = MAT.lattice
  walls(w, ring, y0, y1)
  wallsInward(w, ring, y0, y1)
}

/**
 * 收分的墙：下环 lo（y0）到上环 hi（y1），两环点数相同、逐点对应（石垣、斜收的塔身、台基的斜面）
 */
export function taper(w: Writer, lo: P[], hi: P[], y0: number, y1: number) {
  const flip = signedArea(lo) >= 0
  const a = flip ? [...lo].reverse() : lo
  const b = flip ? [...hi].reverse() : hi
  const n = a.length
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = a[j][0] - a[i][0]
    const dz = a[j][1] - a[i][1]
    const L = Math.hypot(dx, dz) || 1
    wallUv(w, a[i][0], a[i][1], dx, dz, L, y1)
    w.quad(v3(a[i], y0), v3(a[j], y0), v3(b[j], y1), v3(b[i], y1))
  }
  w.uvOf = null
}

/**
 * 勒脚：墙脚外凸 d 的一圈（y0 到 y1），顶上一道朝上的窄台。环按逐点的角平分线外扩（尖角限长）
 */
export function plinth(w: Writer, ring: P[], y0: number, y1: number, d: number) {
  const r = upward(ring)
  const out = offsetRing(r, d)
  walls(w, out, y0, y1)
  for (let i = 0; i < r.length; i++) {
    const j = (i + 1) % r.length
    w.quadOut(v3(out[i], y1), v3(out[j], y1), v3(r[j], y1), v3(r[i], y1), UP)
  }
}

/**
 * 环（upward 绕向）整体外扩 d（负数内收）：每个顶点沿两条边外法线的角平分线移动，
 * 转角处斜接（两条边的偏移线交于一点），尖角处限长免得刺出去
 */
function offsetRing(r: P[], d: number): P[] {
  const n = r.length
  return r.map((b, i) => {
    const a = r[(i - 1 + n) % n]
    const c = r[(i + 1) % n]
    // 两条边的外法线（与 walls 的墙面法线一致：(−dz, dx)）
    const n1 = unit([-(b[1] - a[1]), b[0] - a[0]])
    const n2 = unit([-(c[1] - b[1]), c[0] - b[0]])
    const m = unit([n1[0] + n2[0], n1[1] + n2[1]])
    const k = Math.min(3, 1 / Math.max(0.3, m[0] * n1[0] + m[1] * n1[1]))
    return [b[0] + m[0] * d * k, b[1] + m[1] * d * k]
  })
}

/** 环整体外扩 d（负数内收），绕向不限，顶点次序与原环一致 */
export function grow(ring: P[], d: number): P[] {
  if (signedArea(ring) < 0) return offsetRing(ring, d)
  return offsetRing([...ring].reverse(), d).reverse()
}

/**
 * 环的各边分别外扩 d[k]（第 k 边为 ring[k] → ring[k + 1]），顶点次序与原环一致：出挑的楼层只在临空的几面挑出
 */
export function growEdges(ring: P[], d: number[]): P[] {
  const n = ring.length
  const sg = signedArea(ring) < 0 ? 1 : -1
  const nrm = ring.map((a, i) => {
    const b = ring[(i + 1) % n]
    const u = unit([-(b[1] - a[1]), b[0] - a[0]])
    return [u[0] * sg, u[1] * sg] as P
  })
  return ring.map((b, i) => {
    const k0 = (i - 1 + n) % n
    const n1 = nrm[k0]
    const n2 = nrm[i]
    const d1 = d[k0]
    const d2 = d[i]
    const det = n1[0] * n2[1] - n1[1] * n2[0]
    // 两边近乎平行：沿平均法线移
    if (Math.abs(det) < 0.2) return [b[0] + ((n1[0] + n2[0]) / 2) * ((d1 + d2) / 2), b[1] + ((n1[1] + n2[1]) / 2) * ((d1 + d2) / 2)] as P
    // 解 p·n1 = d1、p·n2 = d2
    return [b[0] + (d1 * n2[1] - d2 * n1[1]) / det, b[1] + (d2 * n1[0] - d1 * n2[0]) / det] as P
  })
}

/** 凸多边形的水平面（扇形三角化），朝上 */
export function cap(w: Writer, ring: P[], y: number) {
  const r = upward(ring)
  for (let i = 1; i < r.length - 1; i++) w.tri(v3(r[0], y), v3(r[i], y), v3(r[i + 1], y))
}

/** 凸多边形的水平面，朝下（出挑的楼层、门洞顶、檐下） */
export function capDown(w: Writer, ring: P[], y: number) {
  const r = upward(ring)
  for (let i = 1; i < r.length - 1; i++) w.tri(v3(r[0], y), v3(r[i + 1], y), v3(r[i], y))
}

/** 实心棱柱：墙 + 顶 */
export function prism(w: Writer, ring: P[], y0: number, y1: number) {
  walls(w, ring, y0, y1)
  cap(w, ring, y1)
}

/** 悬空的棱柱：墙 + 顶 + 底（挑出的阳台、梁、枋） */
export function block(w: Writer, ring: P[], y0: number, y1: number) {
  walls(w, ring, y0, y1)
  cap(w, ring, y1)
  capDown(w, ring, y0)
}

/** 两个环之间的水平环带（朝上或朝下）：台基的台面、出挑楼层的底 */
export function annulus(w: Writer, outer: P[], inner: P[], y: number, up = true) {
  const o = upward(outer)
  const i = upward(inner)
  const dir = up ? UP : DOWN
  for (let k = 0; k < o.length; k++) {
    const l = (k + 1) % o.length
    w.quadOut(v3(o[k], y), v3(o[l], y), v3(i[l], y), v3(i[k], y), dir)
  }
}

/** 屋顶的局部框：中心 c，屋脊方向 u，横向 v，半长 a（沿 u）、半宽 b */
export interface Frame {
  c: P
  u: P
  v: P
  a: number
  b: number
}
export const at = (f: Frame, s: number, t: number): P => [f.c[0] + f.u[0] * s + f.v[0] * t, f.c[1] + f.u[1] * s + f.v[1] * t]
/** at 的反过来：平面点在框里的 (s, t) */
export const within = (f: Frame, p: P): P => {
  const [x, z] = [p[0] - f.c[0], p[1] - f.c[1]]
  return [x * f.u[0] + z * f.u[1], x * f.v[0] + z * f.v[1]]
}
/** 框的矩形（可外扩 d） */
export const rectOf = (f: Frame, d = 0): P[] => [at(f, -f.a - d, -f.b - d), at(f, f.a + d, -f.b - d), at(f, f.a + d, f.b + d), at(f, -f.a - d, f.b + d)]
/** 框里的一个子框：中心在 (s, t)，半长 a、半宽 b，轴向不变 */
export const sub = (f: Frame, s: number, t: number, a: number, b: number): Frame => ({ c: at(f, s, t), u: f.u, v: f.v, a, b })
/** 转 90 度的框（屋脊改沿原来的横向） */
export const turned = (f: Frame): Frame => ({ c: f.c, u: f.v, v: [-f.u[0], -f.u[1]], a: f.b, b: f.a })
/** 转 180 度的框（v 掉头） */
export const flipped = (f: Frame): Frame => ({ ...f, u: [-f.u[0], -f.u[1]], v: [-f.v[0], -f.v[1]] })
/** 转到 v 最接近方向 d 的框（转 0、90、180 或 270 度，左右手系不变）：建筑的正面朝着 d */
export function faceTo(f: Frame, d: P): Frame {
  const q = Math.abs(d[0] * f.u[0] + d[1] * f.u[1]) > Math.abs(d[0] * f.v[0] + d[1] * f.v[1]) ? turned(f) : f
  return d[0] * q.v[0] + d[1] * q.v[1] < 0 ? flipped(q) : q
}

/** 平面多边形在屋脊方向上的最小外接矩形 */
export function frameOf(poly: Poly, ridge: number): Frame {
  const u: P = [Math.cos(ridge), Math.sin(ridge)]
  const v: P = [-u[1], u[0]]
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const p of poly) {
    const s = p[0] * u[0] + p[1] * u[1]
    const t = p[0] * v[0] + p[1] * v[1]
    s0 = Math.min(s0, s)
    s1 = Math.max(s1, s)
    t0 = Math.min(t0, t)
    t1 = Math.max(t1, t)
  }
  const sc = (s0 + s1) / 2
  const tc = (t0 + t1) / 2
  // 半长不小于半宽：屋脊总沿长边
  const f: Frame = { c: [u[0] * sc + v[0] * tc, u[1] * sc + v[1] * tc], u, v, a: (s1 - s0) / 2, b: (t1 - t0) / 2 }
  return f.a >= f.b ? f : turned(f)
}

/**
 * 屋面剖面：u ∈ [0, 1] 从檐口到屋脊的高度比例。
 * 西式为直坡；东亚为下凹的曲面（近脊陡、近檐缓，即举折 / 反り），分三段折线近似。
 */
export type Profile = 'straight' | 'curved' | 'flare' | 'mansard' | 'barrel'
const BANDS: Record<Profile, number[]> = { straight: [0, 1], curved: [0, 0.4, 0.72, 1], flare: [0, 0.24, 1], mansard: [0, 0.32, 1], barrel: [0, 0.034, 0.134, 0.293, 0.5, 0.741, 1] }
/** 小屋顶的曲面只分两段 */
const bandsOf = (p: Profile, b: number) => (p === 'curved' && b < 4 ? [0, 0.55, 1] : BANDS[p])
/** flare 檐口一段放缓（西式的飞檐椽）；mansard 下段陡、上段缓的折线屋面；barrel 半圆的筒拱 */
const lift = (p: Profile, u: number) => {
  switch (p) {
    case 'curved':
      return Math.pow(u, 1.55)
    case 'flare':
      return u < 0.24 ? u * 0.62 : 0.1488 + ((u - 0.24) * 0.8512) / 0.76
    case 'mansard':
      return u < 0.32 ? (u * 0.66) / 0.32 : 0.66 + ((u - 0.32) * 0.34) / 0.68
    case 'barrel':
      return Math.sqrt(Math.max(0, 1 - (1 - u) * (1 - u)))
    default:
      return u
  }
}

/**
 * 屋顶的基本参数：墙顶高度 y，坡度 k（tan，按直坡计的脊高 = 半宽 × k），出檐 o。
 * 曲面屋顶在墙线处与墙顶齐平，檐口与屋脊按剖面反推。
 */
interface Roof {
  /** 檐口高度、脊高 */
  ye: number
  yr: number
}
function roofLevels(f: Frame, y: number, k: number, o: number, p: Profile): Roof {
  const B = f.b + o
  const yr = y + f.b * k
  // 墙线处（距檐口 o）的高度比例
  const g = lift(p, o / B)
  // ye + (yr − ye)·g = y
  const ye = g >= 1 ? y : (y - yr * g) / (1 - g)
  return { ye, yr }
}

/**
 * 山墙尖开窗（gableWin）：框的 s 端（±1）、沿 u 在 x 处的那面山墙带上立面坐标——沿墙自一侧檐角量起，
 * 墙顶记窗位起排的高度 y（阁楼窗按它定位）。沿墙方向与 walls 一致（外法线的右手侧），洞口的视差才对
 */
function gableUv(w: Writer, f: Frame, x: number, s: number, y: number) {
  const o = at(f, x, f.b * s)
  w.style = w.gableStyle
  wallUv(w, o[0], o[1], -f.v[0] * 2 * f.b * s, -f.v[1] * 2 * f.b * s, 2 * f.b, y)
  w.face = w.gableFace | WIN
}

/** 屋面板厚：不超过半宽的一成（小棚子的屋面不至于成一块厚板） */
const thOf = (w: Writer, f: Frame) => Math.min(w.roofTh, 0.04 + f.b * 0.09)
/** 水平方向的单位向量（平面 → 三维） */
export const h3 = (p: P, k = 1): V3 => [p[0] * k, 0, p[1] * k]

/** 屋顶的附加做法（东亚的殿堂） */
export interface RoofOpt {
  /** 翼角起翘（米）：檐口到转角处逐渐抬高并略向外伸 */
  upturn?: number
  /** 垂脊 / 戗脊：沿屋角线的脊（宽度，米） */
  ribs?: number
}

/** 屋脊 −r ~ r 上的分段点：位置 s 与下垂 d（不塌的只有两头） */
function ridgeDips(f: Frame, r: number, sag?: Sag) {
  const n = sag?.cuts ?? 1
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = r * ((2 * i) / n - 1)
    const p = at(f, s, 0)
    return { s, d: sag?.at(p[0], p[1]) ?? 0 }
  })
}

/**
 * 屋脊的脊瓦：沿 u 从 −r 到 r、架在脊高 yr 上的三角棱（坡度 kk 的两坡上），两端封口
 */
function ridgeCap(w: Writer, f: Frame, r: number, yr: number, kk: number, roof: RGB, sag?: Sag) {
  if (r <= 0.05) return
  const rw = Math.min(0.22, 0.1 + f.b * 0.02)
  const rc = rw * 0.7
  const P = (s: number, t: number, h: number) => v3(at(f, s, t), h)
  const yb = yr - rw * kk + 0.015
  w.c = shade(roof, 0.8)
  w.face = MAT.plain
  const dips = ridgeDips(f, r, sag)
  const n = dips.length - 1
  for (let i = 0; i < n; i++) {
    const [p, q] = [dips[i], dips[i + 1]]
    for (const t of [-1, 1]) w.quadOut(P(p.s, 0, yr + rc - p.d), P(q.s, 0, yr + rc - q.d), P(q.s, rw * t, yb - q.d), P(p.s, rw * t, yb - p.d), [f.v[0] * t, 1, f.v[1] * t])
  }
  for (const e of [-1, 1]) w.triOut(P(r * e, 0, yr + rc), P(r * e, rw, yb), P(r * e, -rw, yb), h3(f.u, e))
  if (w.detail) for (let i = 0; i < n; i++) ridgeDetail(w, P(dips[i].s, 0, yr - dips[i].d), P(dips[i + 1].s, 0, yr - dips[i + 1].d), rw * 0.95, w.roofFace === MAT.thatch ? roof : w.c, w.roofFace)
}

/**
 * 正脊：沿屋脊的一道矮墙似的脊（东亚殿堂），两端各一只高起的吻兽；h 为脊高（米）。屋面塌了腰（sag）时脊跟着弯
 */
export function ridgeBar(w: Writer, f: Frame, r: number, y: number, h: number, col: RGB, sag?: Sag) {
  if (r <= 0.1) return
  w.c = col
  w.face = MAT.plain
  const t = h * 0.42
  if (sag) {
    const V = (s: number, b: number, z: number) => v3(at(f, s, b), z)
    const dips = ridgeDips(f, r, sag)
    for (let i = 0; i + 1 < dips.length; i++) {
      const [p, q] = [dips[i], dips[i + 1]]
      const [p1, q1] = [y + h * 0.75 - p.d, y + h * 0.75 - q.d]
      w.quadOut(V(p.s, -t, p1), V(q.s, -t, q1), V(q.s, t, q1), V(p.s, t, p1), UP)
      for (const e of [-t, t]) w.quadOut(V(p.s, e, p1 - h * 1.65), V(q.s, e, q1 - h * 1.65), V(q.s, e, q1), V(p.s, e, p1), h3(f.v, e))
    }
    for (const e of [-r, r]) wall1(w, at(f, e, -t), at(f, e, t), y - h * 0.9, y + h * 0.75, [f.u[0] * e, f.u[1] * e])
  } else prism(w, [at(f, -r, -t), at(f, r, -t), at(f, r, t), at(f, -r, t)], y - h * 0.9, y + h * 0.75)
  // 吻兽：向内卷起的一块，上小下大
  for (const s of [-1, 1]) {
    const c = at(f, s * (r - h * 0.55), 0)
    const lo = rectOf({ c, u: f.u, v: f.v, a: h * 0.75, b: t * 1.25 })
    const hi = rectOf({ c: at(f, s * (r - h * 0.95), 0), u: f.u, v: f.v, a: h * 0.3, b: t * 0.8 })
    taper(w, lo, hi, y + h * 0.6, y + h * 2.3)
    cap(w, hi, y + h * 2.3)
  }
}

/**
 * 四坡（庑殿 / 寄栋）；屋脊短于 0 时成攒尖。
 * 由檐口一圈逐段收到屋脊：每段四个梯形（两端在屋脊处退化为三角形）；屋面有厚度，檐口一圈封檐板，屋脊加脊瓦
 */
export function hip(w: Writer, f: Frame, y: number, k: number, o: number, roof: RGB, p: Profile = 'straight', opt: RoofOpt = {}) {
  const { ye, yr } = roofLevels(f, y, k, o, p)
  const A = f.a + o
  const B = f.b + o
  const r = Math.max(0, f.a - f.b)
  hipRing(
    w,
    f,
    roof,
    bandsOf(p, f.b),
    (u) => {
      const s = A + (r - A) * u
      const t = B * (1 - u)
      const h = ye + (yr - ye) * lift(p, u)
      return [v3(at(f, -s, -t), h), v3(at(f, s, -t), h), v3(at(f, s, t), h), v3(at(f, -s, t), h)]
    },
    opt,
  )
  if (!opt.ribs) ridgeCap(w, f, r, yr, ((yr - ye) / B) * (p === 'mansard' ? 0.5 : 1), roof)
  return { ye, yr, r }
}

/**
 * 四坡的一圈屋面板：ring(u) 给出第 u 道（0 为檐口）的各个角，逐段连成梯形，檐口一圈封檐板。
 * 有翼角起翘时最下一段沿檐口细分：近角处逐渐抬高、沿屋角线外伸
 */
function hipRing(w: Writer, f: Frame, roof: RGB, bands: number[], ring: (u: number) => V3[], opt: RoofOpt = {}) {
  const th = thOf(w, f)
  const under = underOf(roof)
  const rf = w.roofFace
  const up = opt.upturn ?? 0
  const rings = bands.map(ring)
  const n = rings[0].length
  // 檐口的转角：抬高并沿屋角线外伸
  const eave = rings[0]
  const diag = eave.map((p): V3 => {
    const dx = p[0] - f.c[0]
    const dz = p[2] - f.c[1]
    const l = Math.hypot(dx, dz) || 1
    return [dx / l, 0, dz / l]
  })
  // 近檐处的坡度（椽头按它倾斜）
  const kE = (rings[1][0][1] - eave[0][1]) / Math.max(0.1, Math.hypot(rings[1][0][0] - eave[0][0], rings[1][0][2] - eave[0][2]) * 0.7071)
  const corner = eave.map((p, e): V3 => (up > 0 ? [p[0] + diag[e][0] * up * 0.45, p[1] + up, p[2] + diag[e][2] * up * 0.45] : p))
  w.c = roof
  w.face = rf
  for (let i = 0; i < bands.length - 1; i++) {
    const lo = rings[i]
    const hi = rings[i + 1]
    for (let e = 0; e < n; e++) {
      const m = (e + 1) % n
      if (i > 0 || up <= 0) {
        w.slabQuad(lo[m], lo[e], hi[e], hi[m], th, w.closed && i > 0 ? null : under)
        continue
      }
      // 沿檐口细分：两端各两段起翘，当中平直
      const len = Math.hypot(lo[m][0] - lo[e][0], lo[m][2] - lo[e][2]) || 1
      const zone = Math.min(len * 0.34, Math.max(1.6, up * 5.5))
      const z = zone / len
      const xs = [0, z * 0.38, z, 1 - z, 1 - z * 0.38, 1]
      const pt = (x: number): V3 => {
        if (x <= 0) return corner[e]
        if (x >= 1) return corner[m]
        const d = Math.min(x, 1 - x) * len
        const q = Math.max(0, 1 - d / zone)
        const g = q * q
        const dg = x < 0.5 ? diag[e] : diag[m]
        return [lo[e][0] + (lo[m][0] - lo[e][0]) * x + dg[0] * up * 0.45 * g, lo[e][1] + (lo[m][1] - lo[e][1]) * x + up * g, lo[e][2] + (lo[m][2] - lo[e][2]) * x + dg[2] * up * 0.45 * g]
      }
      const top = (x: number): V3 => [hi[e][0] + (hi[m][0] - hi[e][0]) * x, hi[e][1] + (hi[m][1] - hi[e][1]) * x, hi[e][2] + (hi[m][2] - hi[e][2]) * x]
      const out: V3 = [(lo[e][0] + lo[m][0]) / 2 - f.c[0], 0, (lo[e][2] + lo[m][2]) / 2 - f.c[1]]
      for (let s = 0; s < xs.length - 1; s++) {
        const a = pt(xs[s])
        const b = pt(xs[s + 1])
        w.c = roof
        w.face = rf
        w.slabQuad(b, a, top(xs[s]), top(xs[s + 1]), th, under)
        w.c = under
        w.face = MAT.plain
        w.edgeStrip(a, b, th, out)
        if (w.detail) eaveDetail(w, a, b, out, kE, th, 0.6, under)
      }
      w.c = roof
      w.face = rf
    }
  }
  if (up <= 0) eaveFascia(w, f, eave, th, under, kE)
  // 屋角线上的脊
  if (opt.ribs) {
    const rw = opt.ribs
    w.c = shade(roof, 0.72)
    w.face = MAT.plain
    for (let e = 0; e < n; e++)
      for (let i = 0; i < bands.length - 1; i++) {
        const a = i === 0 ? corner[e] : rings[i][e]
        const b = rings[i + 1][e]
        const dx = b[0] - a[0]
        const dz = b[2] - a[2]
        const L = Math.hypot(dx, dz)
        if (L < 0.05) continue
        const sx = (-dz / L) * rw
        const sz = (dx / L) * rw
        const rh = rw * 1.5
        const at_: V3 = [a[0], a[1] + rh, a[2]]
        const bt: V3 = [b[0], b[1] + rh, b[2]]
        w.quadOut(at_, bt, [b[0] + sx, b[1] - 0.03, b[2] + sz], [a[0] + sx, a[1] - 0.03, a[2] + sz], [sx, 0.5, sz])
        w.quadOut(at_, bt, [b[0] - sx, b[1] - 0.03, b[2] - sz], [a[0] - sx, a[1] - 0.03, a[2] - sz], [-sx, 0.5, -sz])
        if (i === 0) w.triOut(at_, [a[0] + sx, a[1] - 0.03, a[2] + sz], [a[0] - sx, a[1] - 0.03, a[2] - sz], [-dx, 0, -dz])
      }
  }
}

/** 檐口一圈的封檐板（四坡与歇山的下半） */
function eaveFascia(w: Writer, f: Frame, lo: V3[], th: number, col: RGB, k: number) {
  w.c = col
  w.face = MAT.plain
  const n = lo.length
  for (let e = 0; e < n; e++) {
    const a = lo[e]
    const b = lo[(e + 1) % n]
    const out: V3 = [(a[0] + b[0]) / 2 - f.c[0], 0, (a[2] + b[2]) / 2 - f.c[1]]
    w.edgeStrip(a, b, th, out)
    // 朝外的方向取垂直于檐口的（框的中心未必正对这条边）
    if (w.detail && f.b > 1.2) {
      const n: V3 = [-(b[2] - a[2]), 0, b[0] - a[0]]
      eaveDetail(w, a, b, n[0] * out[0] + n[2] * out[2] > 0 ? n : [-n[0], 0, -n[2]], k, th, 0.4, col)
    }
  }
}

/**
 * 两坡（硬山 / 悬山 / 切妻）：屋脊沿 u；山墙在墙线 ±a 处，跟着屋面剖面。
 * 屋面是有厚度的板：两侧檐口的封檐板、山面一侧的博风边、底板；直坡屋顶加脊瓦。
 * side 为山面出际相对出檐的比例。walled：两端另立高出屋面的山墙（gableWall），被它挡住的板边与山墙尖不建。
 * sagging：屋架老了塌腰的程度（0 ~ 1，见 kit.ts 的 sagOf）；返回的 sag 交给落在屋面上的东西（老虎窗、正脊），跟着放低
 */
export function gable(w: Writer, f: Frame, y: number, k: number, o: number, roof: RGB, wall: RGB, p: Profile = 'straight', side = 0.6, walled = false, sagging = 0): Roof & { sag?: Sag } {
  const { ye, yr } = roofLevels(f, y, k, o, p)
  const A = f.a + o * side
  const B = f.b + o
  const bands = bandsOf(p, f.b)
  const th = thOf(w, f)
  const under = underOf(roof)
  const rf = w.roofFace
  const hAt = (u: number) => ye + (yr - ye) * lift(p, u)
  // 底板只在看得见的地方建：檐下的一段，山面出际够宽时才整坡都有
  const soffits = !w.closed || A - f.a > 0.3
  const P = (s: number, t: number, h: number) => v3(at(f, s, t), h)
  // 屋架下垂：正脊中间最低，两端的山墙与檐口撑着不动
  const dip = Math.min(0.5, A * 0.075) * sagging
  const sag: Sag | undefined =
    dip > 0.03
      ? {
          at: (x, z) => {
            const [s, t] = within(f, [x, z])
            return dip * Math.max(0, 1 - (s / A) ** 2) * Math.max(0, 1 - Math.abs(t / B))
          },
          // 垂得少的折成两段就够
          cuts: dip < 0.12 ? 2 : 4,
        }
      : undefined
  for (const s of [-1, 1]) {
    w.c = roof
    w.face = rf
    for (let i = 0; i < bands.length - 1; i++) {
      const t0 = B * (1 - bands[i]) * s
      const t1 = B * (1 - bands[i + 1]) * s
      const h0 = hAt(bands[i])
      const h1 = hAt(bands[i + 1])
      w.slabQuad(P(-A, t0, h0), P(A, t0, h0), P(A, t1, h1), P(-A, t1, h1), th, soffits || (B * (1 - bands[i]) > f.b + 0.01 && o > 0.05) ? under : null, sag)
    }
    // 板边：檐口封檐板、山面的博风边
    w.c = under
    w.face = MAT.plain
    w.edgeStrip(P(-A, B * s, ye), P(A, B * s, ye), th, h3(f.v, s))
    if (w.detail && f.b > 1.2) eaveDetail(w, P(-A, B * s, ye), P(A, B * s, ye), h3(f.v, s), (hAt(bands[1]) - ye) / (B * bands[1]), th, o, under)
    for (let i = 0; i < bands.length - 1 && !walled; i++) {
      const t0 = B * (1 - bands[i]) * s
      const t1 = B * (1 - bands[i + 1]) * s
      for (const e of [-1, 1]) w.edgeStrip(P(A * e, t0, hAt(bands[i])), P(A * e, t1, hAt(bands[i + 1])), th, h3(f.u, e))
    }
  }
  // 脊瓦（曲面屋顶近脊处更陡）
  if (p !== 'barrel') ridgeCap(w, f, A, yr, ((yr - ye) / B) * (p === 'curved' ? 1.55 : p === 'mansard' ? 0.5 : 1), roof, sag)
  if (walled) return { ye, yr, sag }
  // 山墙：以墙线底边中点为心的扇形（屋面自脊向两侧单调下降，扇形总在山墙之内），朝外
  w.c = wall
  const tb = (t: number) => ye + (yr - ye) * lift(p, 1 - Math.abs(t) / B) - th * 0.5
  const cols: number[] = [f.b]
  for (const u of bands) {
    const t = B * (1 - u)
    if (t < f.b) cols.push(t)
  }
  const ts = [...cols.map((t) => -t), ...cols.slice(0, -1).reverse()]
  const style = w.style
  for (const s of [-1, 1]) {
    w.face = w.gableFace
    if (w.gableWin) gableUv(w, f, f.a * s, s, y)
    const o3 = P(f.a * s, 0, y)
    for (let i = 0; i < ts.length - 1; i++) w.triOut(o3, P(f.a * s, ts[i + 1], tb(ts[i + 1])), P(f.a * s, ts[i], tb(ts[i])), h3(f.u, s))
  }
  w.uvOf = null
  w.style = style
  return { ye, yr, sag }
}

/**
 * 半截四坡（德式的 Krüppelwalm）：两坡顶的山尖斜切去一角。cut 为切去的部分占半宽的比例；
 * 山墙到切口为止，上面是一小片三角形的坡面
 */
export function halfHip(w: Writer, f: Frame, y: number, k: number, o: number, roof: RGB, wall: RGB, cut = 0.42) {
  const { ye, yr } = roofLevels(f, y, k, o, 'straight')
  const A = f.a + o * 0.6
  const B = f.b + o
  const th = thOf(w, f)
  const under = underOf(roof)
  const t1 = B * cut
  const y1 = yr - t1 * k
  // 端坡比主坡略陡
  const run = Math.min(t1 * 0.72, A * 0.8)
  const r = A - run
  const P = (s: number, t: number, h: number) => v3(at(f, s, t), h)
  for (const s of [-1, 1]) {
    w.c = roof
    w.face = w.roofFace
    w.slabQuad(P(-A, B * s, ye), P(A, B * s, ye), P(A, t1 * s, y1), P(-A, t1 * s, y1), th, under)
    w.slabQuad(P(-A, t1 * s, y1), P(A, t1 * s, y1), P(r, 0, yr), P(-r, 0, yr), th, w.closed ? null : under)
    w.slabQuad(P(A * s, -t1, y1), P(A * s, t1, y1), P(r * s, 0, yr), P(r * s, 0, yr), th, under)
    w.c = under
    w.face = MAT.plain
    w.edgeStrip(P(-A, B * s, ye), P(A, B * s, ye), th, h3(f.v, s))
    if (w.detail && f.b > 1.2) eaveDetail(w, P(-A, B * s, ye), P(A, B * s, ye), h3(f.v, s), k, th, o, under)
    for (const e of [-1, 1]) w.edgeStrip(P(A * e, B * s, ye), P(A * e, t1 * s, y1), th, h3(f.u, e))
    w.edgeStrip(P(A * s, -t1, y1), P(A * s, t1, y1), th, h3(f.u, s))
  }
  ridgeCap(w, f, r, yr, k, roof)
  // 山墙：底边到切口的六边形
  const yc = Math.min(y1 + ((A - f.a) / run) * t1 * k, yr - 0.05) - th * 0.5
  const tc = Math.max(0.05, (yr - th * 0.5 - yc) / k)
  const yw = yr - f.b * k - th * 0.5
  const style = w.style
  for (const s of [-1, 1]) {
    w.c = wall
    w.face = w.gableFace
    if (w.gableWin) gableUv(w, f, f.a * s, s, y)
    const X = f.a * s
    const out = h3(f.u, s)
    w.quadOut(P(X, -f.b, y), P(X, f.b, y), P(X, f.b, Math.max(y, yw)), P(X, -f.b, Math.max(y, yw)), out)
    w.quadOut(P(X, -f.b, Math.max(y, yw)), P(X, f.b, Math.max(y, yw)), P(X, tc, yc), P(X, -tc, yc), out)
  }
  w.uvOf = null
  w.style = style
  return { ye, yr }
}

/**
 * 高出屋面的山墙（阶梯山墙、涡卷山墙、马头墙、镬耳墙）：立在框的 e 端（±1），剖面 pts 为自外下角到中线顶的
 * (横向半宽, 高度) 折线，左右对称；墙厚 d，外面比墙线凸出 out。水平的台阶上压一道外挑的盖石 / 墙帽（capCol 给出时）。
 * 当前颜色为墙色，材质取 gableFace；gableWin 时按 gableStyle 开窗（窗位自 yWin 起排）
 */
export function gableWall(w: Writer, f: Frame, e: number, pts: readonly (readonly [number, number])[], d: number, out: number, yWin: number, capCol?: RGB, capH = 0.14, capO = 0.1) {
  const wall = w.c
  const X1 = (f.a + out) * e
  const X0 = (f.a + out - d) * e
  const P = (s: number, t: number, h: number) => v3(at(f, s, t), h)
  const style = w.style
  const o1 = h3(f.u, e)
  const o0 = h3(f.u, -e)
  /** 一段盖石：远处只有顶面与外侧的一条边，近处由细节层的整块长方体盖住 */
  const coping = (t: number, half: number, h: number, col: RGB) => {
    const xo = X1 + capO * e
    const xi = X0 - capO * e
    const yb = h + capH
    w.c = col
    w.face = MAT.plain
    w.quadOut(P(xi, t - half, yb), P(xo, t - half, yb), P(xo, t + half, yb), P(xi, t + half, yb), UP)
    w.quadOut(P(xo, t - half, h - 0.02), P(xo, t + half, h - 0.02), P(xo, t + half, yb), P(xo, t - half, yb), o1)
    const m = P((xo + xi) / 2, t, yb - capH / 2 + 0.005)
    w.detail?.add(SHAPE.box, m[0], m[1], m[2], [f.v[0], 0, f.v[1]], UP, half + 0.01, capH / 2 + 0.02, Math.abs(xo - xi) / 2 + 0.01, col, GRAIN.stone, 480, w)
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, h0] = pts[i]
    const [t1, h1] = pts[i + 1]
    w.c = wall
    w.face = w.gableFace
    if (Math.abs(h1 - h0) > 1e-3) {
      if (w.gableWin) gableUv(w, f, X1, e, yWin)
      w.quadOut(P(X1, -t0, h0), P(X1, t0, h0), P(X1, t1, h1), P(X1, -t1, h1), o1)
      w.uvOf = null
      w.style = style
      w.face = w.gableFace
      w.quadOut(P(X0, -t0, h0), P(X0, t0, h0), P(X0, t1, h1), P(X0, -t1, h1), o0)
    }
    const flatTop = Math.abs(h1 - h0) < 1e-3
    if (flatTop && capCol) {
      for (const s of [-1, 1]) {
        const mt = ((t0 + t1) / 2) * s
        const ha = Math.abs(t0 - t1) / 2 + capO
        coping(mt, ha, h0, capCol)
      }
      continue
    }
    // 端面：竖边朝外，斜边、曲边朝上
    w.c = flatTop || !capCol ? wall : capCol
    for (const s of [-1, 1]) {
      const n: V3 = [f.v[0] * s * (h1 - h0 + 0.01), Math.abs(t0 - t1), f.v[1] * s * (h1 - h0 + 0.01)]
      w.quadOut(P(X0, t0 * s, h0), P(X1, t0 * s, h0), P(X1, t1 * s, h1), P(X0, t1 * s, h1), n)
    }
  }
  // 顶上的平台（中线两侧不收到一点时）
  const [tt, ht] = pts[pts.length - 1]
  if (tt > 0.02) {
    if (capCol) coping(0, tt + capO, ht, capCol)
    else {
      w.c = wall
      w.face = w.gableFace
      cap(w, rectOf({ c: at(f, (X0 + X1) / 2, 0), u: f.v, v: f.u, a: tt, b: d / 2 }), ht)
    }
  }
  w.c = wall
}

/**
 * 歇山 / 入母屋：下半是四坡的一圈，上半是两坡（山面竖直，略收进）。
 * d 为山面收进的比例（相对半宽）
 */
export function irimoya(w: Writer, f: Frame, y: number, k: number, o: number, roof: RGB, gableWall: RGB, p: Profile = 'curved', opt: RoofOpt = {}, din = 0.45) {
  const d = f.b * din
  const { ye, yr } = roofLevels(f, y, k, o, p)
  const A = f.a + o
  const B = f.b + o
  // 下半一圈：从檐口收到 u1（对应向内 d）
  const u1 = (o + d) / B
  const ring = (u: number) => {
    const t = B * (1 - u)
    const s = A - (B - t)
    const h = ye + (yr - ye) * lift(p, u)
    return [v3(at(f, -s, -t), h), v3(at(f, s, -t), h), v3(at(f, s, t), h), v3(at(f, -s, t), h)]
  }
  hipRing(w, f, roof, [...bandsOf(p, f.b).filter((u) => u < u1 - 0.02), u1], ring, opt)
  // 上半两坡：接在一圈的内沿上，屋面继续按剖面上升
  const top = ring(u1)
  const tIn = B * (1 - u1)
  const sIn = A - (B - tIn)
  const yIn = top[0][1]
  const inner: Frame = { ...f, a: sIn, b: tIn }
  const gw = w.gableWin
  w.gableWin = false
  gable(w, inner, yIn, (yr - yIn) / Math.max(0.01, tIn), 0, roof, gableWall, 'straight')
  w.gableWin = gw
  return { ye, yr, r: sIn }
}

/**
 * 一圈披檐（重檐的下檐、腰檐、塔的各层出檐）：自檐口（墙线 f 外出檐 o）向里收进 din、升到 yIn；
 * 屋面在墙线处与 yWall 齐平。返回檐口高度
 */
export function skirt(w: Writer, f: Frame, yWall: number, o: number, din: number, yIn: number, roof: RGB, p: Profile = 'curved', opt: RoofOpt = {}) {
  const g = lift(p, o / (o + din))
  const ye = (yWall - yIn * g) / (1 - g)
  hipRing(
    w,
    f,
    roof,
    p === 'curved' ? [0, 0.5, 1] : [0, 1],
    (u) => {
      const s = f.a + o - (o + din) * u
      const t = f.b + o - (o + din) * u
      const h = ye + (yIn - ye) * lift(p, u)
      return [v3(at(f, -s, -t), h), v3(at(f, s, -t), h), v3(at(f, s, t), h), v3(at(f, -s, t), h)]
    },
    opt,
  )
  return ye
}

/**
 * 单坡（披檐、侧廊、庇）：高的一边在 −v 侧（t = −b，贴着主体的墙），低的一边在 +v 侧出檐 o；
 * yHi、yLo 为两侧墙线处的屋面高度。两端出际 side，板有厚度；高的一边不封（贴墙）
 */
export function leanTo(w: Writer, f: Frame, yHi: number, yLo: number, o: number, roof: RGB, side = 0.3) {
  const th = thOf(w, f)
  const under = underOf(roof)
  const A = f.a + side
  const k = (yHi - yLo) / (2 * f.b)
  const ye = yLo - o * k
  const P = (s: number, t: number, h: number) => v3(at(f, s, t), h)
  w.c = roof
  w.face = w.roofFace
  w.slabQuad(P(-A, -f.b, yHi), P(A, -f.b, yHi), P(A, f.b + o, ye), P(-A, f.b + o, ye), th, under)
  w.c = under
  w.face = MAT.plain
  w.edgeStrip(P(-A, f.b + o, ye), P(A, f.b + o, ye), th, h3(f.v, 1))
  if (w.detail) eaveDetail(w, P(-A, f.b + o, ye), P(A, f.b + o, ye), h3(f.v, 1), k, th, o, under)
  for (const e of [-1, 1]) w.edgeStrip(P(A * e, -f.b, yHi), P(A * e, f.b + o, ye), th, h3(f.u, e))
}

/**
 * 单坡屋顶下的两片三角形山墙（墙线 ±a 处，自墙顶 y 到屋面）
 */
export function leanToEnds(w: Writer, f: Frame, y: number, yHi: number, yLo: number, wall: RGB, face: number) {
  w.c = wall
  w.face = face
  const P = (s: number, t: number, h: number) => v3(at(f, s, t), h)
  for (const e of [-1, 1]) {
    w.triOut(P(f.a * e, -f.b, y), P(f.a * e, f.b, y), P(f.a * e, -f.b, yHi), h3(f.u, e))
    if (yLo > y + 0.01) w.triOut(P(f.a * e, f.b, y), P(f.a * e, f.b, yLo), P(f.a * e, -f.b, yHi), h3(f.u, e))
  }
}

/**
 * 正多边形的攒尖 / 一圈披檐：n 边，檐口外接圆半径 r0（高 y0），收到半径 r1（高 y1）；
 * r1 为 0 时成尖顶。phase 为第一个角的方位角。屋面有厚度，可带翼角起翘与屋角的脊
 */
export function tent(w: Writer, c: P, n: number, phase: number, r0: number, y0: number, r1: number, y1: number, roof: RGB, p: Profile = 'straight', opt: RoofOpt = {}) {
  const f: Frame = { c, u: [1, 0], v: [0, 1], a: r0, b: r0 }
  const bands = p === 'curved' ? (r0 - r1 < 2.5 ? [0, 0.55, 1] : [0, 0.4, 0.72, 1]) : [0, 1]
  hipRing(
    w,
    f,
    roof,
    bands,
    (u) => {
      const r = r0 + (r1 - r0) * u
      const h = y0 + (y1 - y0) * lift(p, u)
      // 从上方看逆时针（与 rectOf 的绕向一致）
      return Array.from({ length: n }, (_, i): V3 => [c[0] + Math.cos(phase - (i / n) * Math.PI * 2) * r, h, c[1] + Math.sin(phase - (i / n) * Math.PI * 2) * r])
    },
    opt,
  )
}

/** 平顶加女儿墙（伊斯兰的土坯房、西式城堡与塔的顶） */
export function flat(w: Writer, f: Frame, y: number, roof: RGB, wall: RGB, parapet = 0.7) {
  w.c = roof
  w.face = MAT.flatRoof
  cap(w, rectOf(f), y)
  if (parapet <= 0) return
  w.c = wall
  w.face = w.gableFace
  const t = Math.min(0.35, f.b * 0.2)
  const outer = rectOf(f)
  const inner = rectOf(f, -t)
  walls(w, outer, y, y + parapet)
  // 内侧墙面与墙顶
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    w.quad(v3(inner[i], y), v3(inner[j], y), v3(inner[j], y + parapet), v3(inner[i], y + parapet))
    w.quad(v3(outer[j], y + parapet), v3(outer[i], y + parapet), v3(inner[i], y + parapet), v3(inner[j], y + parapet))
  }
}

/** 任意凸环上的女儿墙：外墙面、内墙面与墙顶（厚 t，高 h） */
export function parapet(w: Writer, ring: P[], y: number, h: number, t: number) {
  const o = upward(ring)
  const i = offsetRing(o, -t)
  walls(w, o, y, y + h)
  for (let k = 0; k < o.length; k++) {
    const l = (k + 1) % o.length
    w.quad(v3(i[l], y), v3(i[k], y), v3(i[k], y + h), v3(i[l], y + h))
    w.quadOut(v3(o[k], y + h), v3(o[l], y + h), v3(i[l], y + h), v3(i[k], y + h), UP)
  }
}

/** 雉堞：沿 a→b 的墙沿每隔 step 米立一个垛，向 inward（单位向量）一侧厚 depth */
export function merlons(w: Writer, a: P, b: P, ya: number, yb: number, inward: P, depth: number, h: number, step = 3) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  const n = Math.floor(L / step)
  if (n < 1) return
  const ux = (b[0] - a[0]) / L
  const uz = (b[1] - a[1]) / L
  const half = step * 0.28
  const ix = inward[0] * depth
  const iz = inward[1] * depth
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * (L / n)
    const cx = a[0] + ux * s
    const cz = a[1] + uz * s
    const y = ya + ((yb - ya) * s) / L
    const ring: P[] = [
      [cx - ux * half, cz - uz * half],
      [cx + ux * half, cz + uz * half],
      [cx + ux * half + ix, cz + uz * half + iz],
      [cx - ux * half + ix, cz - uz * half + iz],
    ]
    prism(w, ring, y - 0.05, y + h)
  }
}

/** 矩形框四边的雉堞（垛立在外沿、向内厚 depth） */
export function crenels(w: Writer, f: Frame, y: number, depth: number, h: number, step: number) {
  const r = rectOf(f)
  for (let i = 0; i < 4; i++) {
    const a = r[i]
    const b = r[(i + 1) % 4]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    // rectOf 的绕向使左手法线朝内
    merlons(w, a, b, y, y, [-(b[1] - a[1]) / L, (b[0] - a[0]) / L], depth, h, step)
  }
}

/**
 * 旋转体：剖面 prof 为自下而上的 (半径, 高度) 折线，绕过 c 的竖轴转一圈（n 段），顶点法线光滑。
 * 相邻两段的折角大于约 50 度时不共用法线（保留棱线）。arc 给出起止方位角时只转一段（半圆后殿的半锥顶）。
 * 用当前颜色与材质
 */
export function lathe(w: Writer, c: P, y: number, prof: readonly (readonly [number, number])[], n: number, arc?: readonly [number, number]) {
  const m = prof.length
  if (m < 2) return
  // 各段在 (r, y) 平面里的外法线
  const sn: [number, number][] = []
  for (let j = 0; j < m - 1; j++) {
    const dr = prof[j + 1][0] - prof[j][0]
    const dy = prof[j + 1][1] - prof[j][1]
    const l = Math.hypot(dr, dy) || 1
    sn.push([dy / l, -dr / l])
  }
  const a0 = arc ? arc[0] : 0
  const a1 = arc ? arc[1] : Math.PI * 2
  const cs: [number, number][] = Array.from({ length: n + 1 }, (_, i) => {
    const b = a0 + ((a1 - a0) * i) / n
    return [Math.cos(b), Math.sin(b)]
  })
  // 立面坐标：(方位角 × 最大半径, −1, 0)。着色器在旋转体上用它当横向坐标（按世界坐标量的横向坐标随法线转动，近顶处出摩尔纹）
  const own = !w.uvOf
  let R = 0
  for (const q of prof) R = Math.max(R, q[0])
  let bm = 0
  const uv: [number, number, number] = [0, -1, 0]
  if (own)
    w.uvOf = (p) => {
      const dx = p[0] - c[0]
      const dz = p[2] - c[1]
      let t = bm
      if (dx * dx + dz * dz > 1e-8) {
        t = Math.atan2(dz, dx) - bm
        t = bm + t - Math.round(t / (Math.PI * 2)) * Math.PI * 2
      }
      uv[0] = t * R
      return uv
    }
  for (let j = 0; j < m - 1; j++) {
    const [r0, h0] = prof[j]
    const [r1, h1] = prof[j + 1]
    const cur = sn[j]
    const prev = j > 0 ? sn[j - 1] : cur
    const next = j < m - 2 ? sn[j + 1] : cur
    const lo: [number, number] = prev[0] * cur[0] + prev[1] * cur[1] > 0.64 ? [prev[0] + cur[0], prev[1] + cur[1]] : cur
    const hi: [number, number] = next[0] * cur[0] + next[1] * cur[1] > 0.64 ? [next[0] + cur[0], next[1] + cur[1]] : cur
    for (let i = 0; i < n; i++) {
      const [c0, s0] = cs[i]
      const [c1, s1] = cs[i + 1]
      bm = a0 + ((a1 - a0) * (i + 0.5)) / n
      const p00: V3 = [c[0] + c0 * r0, y + h0, c[1] + s0 * r0]
      const p01: V3 = [c[0] + c1 * r0, y + h0, c[1] + s1 * r0]
      const p10: V3 = [c[0] + c0 * r1, y + h1, c[1] + s0 * r1]
      const p11: V3 = [c[0] + c1 * r1, y + h1, c[1] + s1 * r1]
      const n00: V3 = [c0 * lo[0], lo[1], s0 * lo[0]]
      const n01: V3 = [c1 * lo[0], lo[1], s1 * lo[0]]
      const n10: V3 = [c0 * hi[0], hi[1], s0 * hi[0]]
      const n11: V3 = [c1 * hi[0], hi[1], s1 * hi[0]]
      if (r0 > 1e-6) w.triN(p00, p01, p11, n00, n01, n11)
      if (r1 > 1e-6) w.triN(p00, p11, p10, n00, n11, n10)
    }
  }
  if (own) w.uvOf = null
}

/** 圆柱（或圆台）：自 y0 到 y1，半径 r0 → r1，光滑法线；top 为真时封顶 */
export function tube(w: Writer, c: P, r0: number, r1: number, y0: number, y1: number, n = 12, top = false) {
  lathe(w, c, y0, top ? [[r0, 0], [r1, y1 - y0], [0, y1 - y0]] : [[r0, 0], [r1, y1 - y0]], n)
}

/** 半球穹顶（光滑法线），k 为竖向拉伸（洋葱顶、尖顶 > 1） */
export function dome(w: Writer, c: P, r: number, y: number, col: RGB, n = 16, rings = 6, k = 1) {
  w.c = col
  w.face = w.face === MAT.metal || w.face === MAT.glaze || w.face === MAT.gilt ? w.face : 0
  const prof: [number, number][] = []
  for (let j = 0; j <= rings; j++) {
    const a = (j / rings) * Math.PI * 0.5
    prof.push([j === rings ? 0 : Math.cos(a) * r, Math.sin(a) * r * k])
  }
  lathe(w, c, y, prof, n)
}

/** 圆锥顶（侧面光滑） */
export function cone(w: Writer, c: P, r: number, y: number, h: number, col: RGB, n = 12) {
  w.c = col
  w.face = w.roofFace
  lathe(w, c, y, [[r, 0], [0, h]], n)
  // 檐口的底面：出檐下朝下的一圈
  w.c = shade(col, 0.5)
  w.face = MAT.plain
  lathe(w, c, y, [[r * 0.72, 0], [r, 0]], n)
}

export const circle = (c: P, r: number, n: number, phase = 0): P[] => Array.from({ length: n }, (_, i) => [c[0] + Math.cos(phase + (i / n) * Math.PI * 2) * r, c[1] + Math.sin(phase + (i / n) * Math.PI * 2) * r] as P)

/** 沿两点拉出一段有厚度的条（城墙、院墙、桥栏）：返回四角（从上方看逆时针，即 cap 的朝上绕向） */
export function strip(a: P, b: P, half: number): P[] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const nx = (-(b[1] - a[1]) / L) * half
  const nz = ((b[0] - a[0]) / L) * half
  return [
    [a[0] + nx, a[1] + nz],
    [b[0] + nx, b[1] + nz],
    [b[0] - nx, b[1] - nz],
    [a[0] - nx, a[1] - nz],
  ]
}

/** 斜板：沿 a→b 的条，两端顶面高 ya、yb，厚 th（桥面、飞扶壁） */
export function slab(w: Writer, a: P, b: P, half: number, ya: number, yb: number, th: number) {
  const r = strip(a, b, half)
  const top = [v3(r[0], ya), v3(r[1], yb), v3(r[2], yb), v3(r[3], ya)]
  const bot = [v3(r[0], ya - th), v3(r[1], yb - th), v3(r[2], yb - th), v3(r[3], ya - th)]
  w.quad(top[0], top[1], top[2], top[3])
  w.quad(bot[0], bot[3], bot[2], bot[1])
  w.quad(bot[0], bot[1], top[1], top[0])
  w.quad(bot[2], bot[3], top[3], top[2])
}
