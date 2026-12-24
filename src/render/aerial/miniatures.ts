import * as THREE from 'three'
import { hashString, mulberry32 } from '../../gen/rng'
import { Biome, isSettlement, type Label, type World } from '../../gen/types'
import type { SmoothRiver } from '../rivers'
import { townKits, type MiniKit } from '../town3d/kits'
import { BAKED_GLSL } from './bake'
import type { TerrainUniforms } from './terrainMaterial'

/**
 * 世界沙盘上的微缩模型：森林是一棵棵插在地上的小树，城镇是一簇按文明搭的小房子（都城带城墙）。
 * 尺寸是模型的尺寸，不是真实比例：沙盘宽 100，一棵树高约 0.2。
 *
 * - 所有模型都是实例：位置、三轴尺寸、朝向与两种颜色（墙 / 干、顶 / 冠）写在实例属性里，网格只有几种；
 * - 脚下的高度在顶点着色器里读地形的烘焙纹理（落在视口高清块里时读高清块的），始终贴着看得见的地表；
 * - 树按 TILE 见方分块：块离镜头近时换成细网格，远处用低模；视锥外的块不画；
 * - 河道、道路、陡坡、水面不放东西（Taken）。
 * 摆放由种子决定，同一个世界每次一样。
 */

/** 树分块的边长（世界单位）与换细网格的镜头距离 */
const TILE = 12.5
const NEAR = 12
/** 全图的树的上限：森林面积大时树距随之放宽 */
const MAX_TREES = 95000
/** 每个实例的浮点数：x、z、朝向、离地高；三轴尺寸；两种颜色 */
const STRIDE = 13

const lin = (hex: string) => new THREE.Color(hex)

// —— 网格 ——

/** 小网格的累积器：aPart 为 0 取第一种颜色（墙、树干），1 取第二种（屋顶、树冠）；aAo 为烘焙的明暗 */
class Mini {
  pos: number[] = []
  nor: number[] = []
  part: number[] = []
  ao: number[] = []
  tri(a: number[], b: number[], c: number[], part: number, ao: [number, number, number] = [1, 1, 1], n?: number[][]) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const l = Math.hypot(f[0], f[1], f[2]) || 1
    const face = f.map((x) => x / l)
    ;[a, b, c].forEach((p, i) => {
      this.pos.push(...p)
      this.nor.push(...(n ? n[i] : face))
      this.part.push(part)
      this.ao.push(ao[i])
    })
  }
  quad(a: number[], b: number[], c: number[], d: number[], part: number, ao: [number, number] = [1, 1]) {
    // a、b 在下，c、d 在上
    this.tri(a, b, c, part, [ao[0], ao[0], ao[1]])
    this.tri(a, c, d, part, [ao[0], ao[1], ao[1]])
  }
  /** 四面墙：底埋进地里半个墙高，坡地上不露脚 */
  walls(x: number, z: number, y0: number, y1: number) {
    const p = [[-x, z], [x, z], [x, -z], [-x, -z]]
    for (let i = 0; i < 4; i++) {
      const [ax, az] = p[i]
      const [bx, bz] = p[(i + 1) % 4]
      this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], 0, [0.6, 1])
    }
  }
  /** 回转的一圈面（顶为一点时是锥）：法线按坡度算，平滑着色 */
  ring(n: number, r0: number, y0: number, r1: number, y1: number, part: number, ao: [number, number], turn = 0) {
    const s = Math.atan2(r0 - r1, y1 - y0)
    const at = (k: number, r: number, y: number) => {
      const a = (k / n) * Math.PI * 2 + turn
      return [Math.cos(a) * r, y, Math.sin(a) * r]
    }
    const nm = (k: number) => {
      const a = (k / n) * Math.PI * 2 + turn
      return [Math.cos(a) * Math.cos(s), Math.sin(s), Math.sin(a) * Math.cos(s)]
    }
    for (let k = 0; k < n; k++) {
      const a = at(k, r0, y0)
      const b = at(k + 1, r0, y0)
      const c = at(k + 1, r1, y1)
      const d = at(k, r1, y1)
      this.tri(b, a, d, part, [ao[0], ao[0], ao[1]], [nm(k + 1), nm(k), nm(k)])
      if (r1 > 0) this.tri(b, d, c, part, [ao[0], ao[1], ao[1]], [nm(k + 1), nm(k), nm(k + 1)])
    }
  }
  build() {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1))
    g.setAttribute('aAo', new THREE.Float32BufferAttribute(this.ao, 1))
    return g
  }
}

/** 针叶树：层叠的锥 */
function conifer(near: boolean) {
  const m = new Mini()
  if (near) {
    m.ring(5, 0.09, -0.15, 0.07, 0.2, 0, [0.7, 0.8])
    m.ring(9, 0.5, 0.14, 0.12, 0.54, 1, [0.5, 1])
    m.ring(9, 0.39, 0.38, 0.09, 0.76, 1, [0.6, 1.05], 0.3)
    m.ring(9, 0.26, 0.62, 0, 1, 1, [0.7, 1.15], 0.6)
  } else {
    m.ring(6, 0.5, 0.08, 0.12, 0.6, 1, [0.55, 1])
    m.ring(6, 0.32, 0.5, 0, 1, 1, [0.7, 1.1], 0.5)
  }
  return m.build()
}

/** 阔叶树：由几团叶丛拼成的团冠；法线取自各团的球面，明暗是一团团的 */
function broadleaf(near: boolean) {
  const m = new Mini()
  const blob = (cx: number, cy: number, cz: number, r: number, detail: number) => {
    const s = new THREE.IcosahedronGeometry(1, detail)
    const p = s.getAttribute('position')
    const v = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)]
    for (let i = 0; i < p.count; i += 3) {
      const q = [v(i), v(i + 1), v(i + 2)]
      const at = q.map((d) => [cx + d[0] * r, cy + d[1] * r * 0.86, cz + d[2] * r])
      const ao = at.map((a) => 0.5 + 0.6 * Math.min(1, Math.max(0, (a[1] - 0.2) / 0.75))) as [number, number, number]
      m.tri(at[0], at[1], at[2], 1, ao, q)
    }
    s.dispose()
  }
  if (near) {
    m.ring(5, 0.08, -0.15, 0.06, 0.4, 0, [0.7, 0.8])
    blob(0, 0.6, 0, 0.4, 1)
    blob(0.24, 0.5, 0.1, 0.28, 0)
    blob(-0.2, 0.52, 0.17, 0.28, 0)
    blob(-0.04, 0.53, -0.25, 0.27, 0)
  } else blob(0, 0.52, 0, 0.5, 0)
  return m.build()
}

/** 房子：两坡、四坡或平顶（带女儿墙）；墙高占整高的比例随屋顶定。footprint 为 1×1，高 1 */
function house(roof: MiniKit['roof']) {
  const m = new Mini()
  const x = 0.5
  const z = 0.5
  if (roof === 'flat') {
    m.walls(x, z, -0.6, 1)
    m.quad([-x, 0.9, z], [x, 0.9, z], [x, 0.9, -z], [-x, 0.9, -z], 1, [0.9, 0.9])
    return m.build()
  }
  const h = 0.52
  m.walls(x, z, -0.6, h)
  // 出檐
  const ex = x + 0.08
  const ez = z + 0.1
  const y = h - 0.05
  if (roof === 'gable') {
    m.quad([-ex, y, ez], [ex, y, ez], [ex, 1, 0], [-ex, 1, 0], 1, [0.9, 1.05])
    m.quad([ex, y, -ez], [-ex, y, -ez], [-ex, 1, 0], [ex, 1, 0], 1, [0.9, 1.05])
    m.tri([x, h, z], [x, h, -z], [x, 0.96, 0], 0)
    m.tri([-x, h, -z], [-x, h, z], [-x, 0.96, 0], 0)
  } else {
    // 四坡：脊长为面阔的一半；檐口外撇，是东亚屋面的折线
    const rx = 0.24
    const k = 0.74
    const mx = ex * 0.62 + rx * 0.38
    const mz = ez * 0.5
    const tiers: [number, number, number][] = [[ex, y, ez], [mx, y + (1 - y) * (1 - k) * 1.5, mz], [rx, 1, 0]]
    for (let i = 0; i < 2; i++) {
      const [ax, ay, az] = tiers[i]
      const [bx, by, bz] = tiers[i + 1]
      const ao: [number, number] = i ? [1, 1.08] : [0.85, 1]
      m.quad([-ax, ay, az], [ax, ay, az], [bx, by, bz], [-bx, by, bz], 1, ao)
      m.quad([ax, ay, -az], [-ax, ay, -az], [-bx, by, -bz], [bx, by, -bz], 1, ao)
      m.quad([ax, ay, az], [ax, ay, -az], [bx, by, -bz], [bx, by, bz], 1, ao)
      m.quad([-ax, ay, -az], [-ax, ay, az], [-bx, by, bz], [-bx, by, -bz], 1, ao)
    }
  }
  return m.build()
}

/** 尖塔：方塔身、四坡尖顶 */
function spire() {
  const m = new Mini()
  m.walls(0.5, 0.5, -0.2, 0.6)
  m.ring(4, 0.82, 0.58, 0, 1, 1, [0.9, 1.1], Math.PI / 4)
  return m.build()
}

/** 穹顶：鼓座与半球 */
function dome() {
  const m = new Mini()
  m.ring(12, 0.5, -0.1, 0.5, 0.25, 0, [0.8, 1])
  const N = 4
  for (let i = 0; i < N; i++) {
    const a = (i / N) * (Math.PI / 2)
    const b = ((i + 1) / N) * (Math.PI / 2)
    m.ring(12, 0.52 * Math.cos(a), 0.25 + 0.6 * Math.sin(a), i === N - 1 ? 0 : 0.52 * Math.cos(b), 0.25 + 0.6 * Math.sin(b), 1, [0.9 + 0.05 * i, 0.95 + 0.05 * i])
  }
  return m.build()
}

// —— 材质 ——

/** 高清块的烘焙纹理与范围（见 bake.ts），与地形材质共用 */
export interface PatchUniforms {
  uBaked: { value: THREE.Texture | null }
  uGSize: { value: THREE.Vector2 }
  uBMapSize: { value: THREE.Vector2 }
  uBOrigin: { value: THREE.Vector2 }
}

const MINI_VERT = /* glsl */ `
uniform float uVScale;
uniform vec4 uPatch;
uniform sampler2D uPBaked;
uniform vec2 uPGSize;
uniform vec2 uPSize;
uniform vec2 uPOrigin;
${BAKED_GLSL}
attribute vec4 aAt;
attribute vec3 aSize;
attribute vec3 aColA;
attribute vec3 aColB;
attribute float aPart;
attribute float aAo;
varying vec3 vMini;
varying vec3 vMiniAt;
varying float vMiniLit;
float groundAt(vec2 p) {
  if (uPatch.w > 0.5 && all(lessThan(abs(p - uPatch.xy), vec2(uPatch.z * 0.5))))
    return texture2D(uPBaked, (((p - uPOrigin) / uPSize + 0.5) * (uPGSize - 1.0) + 0.5) / uPGSize).x * uVScale;
  return bakedAt(p).x * uVScale;
}
vec3 miniTurn(vec3 v) {
  float c = cos(aAt.z), s = sin(aAt.z);
  return vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x);
}
`

function patchVertex(sh: THREE.WebGLProgramParametersWithUniforms) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>\n${MINI_VERT}`)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(miniTurn(normal / max(aSize, vec3(1e-4))));')
    .replace(
      '#include <begin_vertex>',
      /* glsl */ `vec3 transformed = miniTurn(position * aSize) + vec3(aAt.x, groundAt(aAt.xy) + aAt.w, aAt.y);
      // 城墙与城楼没有窗：墙色的红分量记成负数（见 windowless）
      vMini = mix(vec3(abs(aColA.r), aColA.gb), aColB, aPart) * aAo;
      vMiniAt = transformed;
      vMiniLit = aColA.r < 0.0 ? 0.0 : 1.0 - aPart;`,
    )
}

function materials(terrain: TerrainUniforms, patch: PatchUniforms, lit: boolean) {
  const uniforms = {
    ...(terrain as unknown as Record<string, THREE.IUniform>),
    uPBaked: patch.uBaked,
    uPGSize: patch.uGSize,
    uPSize: patch.uBMapSize,
    uPOrigin: patch.uBOrigin,
  }
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0 })
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    patchVertex(sh)
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vMini;
varying vec3 vMiniAt;
varying float vMiniLit;
uniform sampler2D uCloud;
uniform vec4 uCloudRect;
uniform float uCloudY;
uniform float uCloudOn;
uniform vec3 uSun;
uniform float uNightGlow;`,
      )
      // 夹住：多重采样会把插值外推到顶点的取值之外
      .replace('#include <color_fragment>', 'diffuseColor.rgb = clamp(vMini, 0.0, 1.0);')
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        // 云影：与地形同一个式子
        if (uCloudOn > 0.5) {
          vec3 L = normalize(uSun);
          vec2 cp = vMiniAt.xz + L.xz / max(L.y, 0.08) * (uCloudY - vMiniAt.y);
          float cs = 1.0 - 0.72 * smoothstep(0.05, 0.6, texture2D(uCloud, (cp - uCloudRect.xy) / uCloudRect.zw).r);
          reflectedLight.directDiffuse *= cs;
          reflectedLight.directSpecular *= cs;
        }
        ${
          lit
            ? `if (uNightGlow > 0.0) {
          // 墙上的窗：竖直方向分层、水平方向分间，每格随机亮灭；远到分不清时只剩均匀的微光
          vec2 wq = vec2(vMiniAt.x + vMiniAt.z, vMiniAt.y) / vec2(0.02, 0.026);
          vec2 wc = floor(wq);
          float on = step(0.52, fract(sin(dot(wc, vec2(127.1, 311.7))) * 43758.5453));
          vec2 wf = abs(fract(wq) - 0.5);
          float fine = 1.0 - smoothstep(0.25, 0.8, fwidth(wq.x) + fwidth(wq.y));
          float win = mix(0.12, on * step(wf.x, 0.22) * step(wf.y, 0.28), fine);
          totalEmissiveRadiance += vec3(1.0, 0.5, 0.18) * saturate(vMiniLit) * uNightGlow * (0.018 + 0.5 * win);
        }`
            : `// 夜里的树冠靠整片夜空透过叶层照亮，半球天光低估了它：不补的话整片林子只剩纯黑的剪影
        reflectedLight.indirectDiffuse *= 1.0 + 1.3 * uNightGlow;`
        }`,
      )
  }
  mat.customProgramCacheKey = () => (lit ? 'mini-house' : 'mini-tree')
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    patchVertex(sh)
  }
  depth.customProgramCacheKey = () => 'mini-depth'
  return { mat, depth }
}

/** 夜里不亮窗的墙色（城墙、城楼）：红分量取负作记号，着色器里还原 */
const windowless = (c: THREE.Color) => new THREE.Color().setRGB(-c.r, c.g, c.b)

/** 实例的累积器 */
class Batch {
  data: number[] = []
  add(x: number, z: number, turn: number, lift: number, sx: number, sy: number, sz: number, a: THREE.Color, b: THREE.Color, shade = 1) {
    this.data.push(x, z, turn, lift, sx, sy, sz, a.r * shade, a.g * shade, a.b * shade, b.r * shade, b.g * shade, b.b * shade)
  }
  get count() {
    return this.data.length / STRIDE
  }
}

function attach(g: THREE.InstancedBufferGeometry, buf: THREE.InstancedInterleavedBuffer, count: number) {
  g.setAttribute('aAt', new THREE.InterleavedBufferAttribute(buf, 4, 0))
  g.setAttribute('aSize', new THREE.InterleavedBufferAttribute(buf, 3, 4))
  g.setAttribute('aColA', new THREE.InterleavedBufferAttribute(buf, 3, 7))
  g.setAttribute('aColB', new THREE.InterleavedBufferAttribute(buf, 3, 10))
  g.instanceCount = count
  return g
}

/** 与 base 共用网格属性、各带自己的实例 */
function share(base: THREE.InstancedBufferGeometry) {
  const g = new THREE.InstancedBufferGeometry()
  for (const k of ['position', 'normal', 'aPart', 'aAo']) g.setAttribute(k, base.getAttribute(k))
  return g
}

// —— 占地 ——

/** 全图的占地格：河道、道路、已放的城镇 */
class Taken {
  private n: number
  private m: number
  private d: Uint8Array
  constructor(
    private SX: number,
    private SZ: number,
    private cell = 0.05,
  ) {
    this.n = Math.ceil(SX / cell)
    this.m = Math.ceil(SZ / cell)
    this.d = new Uint8Array(this.n * this.m)
  }
  at(x: number, z: number) {
    const i = Math.floor((x + this.SX / 2) / this.cell)
    const j = Math.floor((z + this.SZ / 2) / this.cell)
    return i < 0 || j < 0 || i >= this.n || j >= this.m || this.d[j * this.n + i] > 0
  }
  disc(x: number, z: number, r: number) {
    const c = this.cell
    const i0 = Math.max(0, Math.floor((x - r + this.SX / 2) / c))
    const i1 = Math.min(this.n - 1, Math.floor((x + r + this.SX / 2) / c))
    const j0 = Math.max(0, Math.floor((z - r + this.SZ / 2) / c))
    const j1 = Math.min(this.m - 1, Math.floor((z + r + this.SZ / 2) / c))
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dx = (i + 0.5) * c - this.SX / 2 - x
        const dz = (j + 0.5) * c - this.SZ / 2 - z
        if (dx * dx + dz * dz <= r * r) this.d[j * this.n + i] = 1
      }
  }
  line(ax: number, az: number, bx: number, bz: number, r: number) {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (this.cell * 0.9)))
    for (let k = 0; k <= n; k++) this.disc(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, r)
  }
}

// —— 树色（按群系） ——

interface Stand {
  /** 针叶树的比例 */
  conifer: number
  /** 覆盖度的倍数、树高 */
  density: number
  size: number
  leaf: THREE.Color[]
}
const stand = (conifer: number, density: number, size: number, ...leaf: string[]): Stand => ({ conifer, density, size, leaf: leaf.map(lin) })
const NEEDLE = ['#3d5c3a', '#34533a', '#486542'].map(lin)
const STANDS: Record<number, Stand> = {
  [Biome.Taiga]: stand(0.93, 1, 0.155, '#6f8240', '#7f8a48'),
  [Biome.TemperateForest]: stand(0.2, 1, 0.148, '#6a8a3e', '#5c7d3a', '#7f9446', '#87853f'),
  [Biome.TemperateRainforest]: stand(0.55, 1, 0.178, '#4f7538', '#5d8040'),
  [Biome.TropicalRainforest]: stand(0, 1, 0.17, '#3f7035', '#4c7d38', '#5f8a3c'),
  [Biome.TropicalSeasonalForest]: stand(0, 0.85, 0.148, '#6b8a3c', '#7d9142', '#5b8038'),
  [Biome.Savanna]: stand(0, 0.5, 0.126, '#8a9148', '#7d8a42'),
  [Biome.Shrubland]: stand(0.15, 0.35, 0.089, '#7f8a4c', '#8c8f55'),
  [Biome.Wetland]: stand(0.1, 0.7, 0.118, '#6a8645', '#5f7d42'),
  [Biome.Grassland]: stand(0.1, 1, 0.118, '#6f8c40', '#7f9446'),
  [Biome.Tundra]: stand(1, 0.25, 0.081, '#5f7048'),
  [Biome.Alpine]: stand(1, 0.3, 0.096, '#5f7048'),
}
const TRUNK = lin('#5d4632')

/** 城镇所属文明的 id：取所在县的文化，没有政区层时取世界的默认 */
function cultureOf(w: World, l: Label) {
  const p = w.political
  const c = p ? p.county[Math.min(w.H - 1, Math.max(0, Math.round(l.y))) * w.W + Math.min(w.W - 1, Math.max(0, Math.round(l.x)))] : -1
  return p && c >= 0 ? p.cultures[p.counties[c].culture].town : w.townCulture
}

const PLAIN: MiniKit = { roof: 'gable', plan: 'organic', walls: ['#d8cbb0'], roofs: ['#a5553c'], landmark: 'spire', rampart: '#9c948a', size: [0.062, 0.05, 0.06] }

export interface MiniatureScene {
  SX: number
  SZ: number
  vs: number
  /** 森林遮罩（buildMaterialMask 的结果，R 为覆盖度） */
  mask: Uint8Array
  rivers: SmoothRiver[]
  /** 渲染地表的真实高度（世界单位） */
  height: (x: number, z: number) => number
  terrain: TerrainUniforms
  patch: PatchUniforms
}

export class Miniatures {
  readonly group = new THREE.Group()
  private tiles: { mesh: THREE.Mesh; near: THREE.InstancedBufferGeometry; far: THREE.InstancedBufferGeometry; count: number; x: number; z: number; y: number }[] = []
  private houses = new THREE.Group()
  private bases: THREE.InstancedBufferGeometry[] = []
  private mats: THREE.Material[] = []
  private share = 1

  /** 树的数量比例（按画质档位） */
  setDensity(k: number) {
    this.share = k
    for (const t of this.tiles) t.near.instanceCount = t.far.instanceCount = Math.round(t.count * k)
  }

  /** 按镜头距离给每块树换粗细网格 */
  update(cam: THREE.Vector3) {
    for (const t of this.tiles) {
      const dx = Math.max(0, Math.abs(cam.x - t.x) - TILE / 2)
      const dz = Math.max(0, Math.abs(cam.z - t.z) - TILE / 2)
      const g = Math.hypot(dx, dz, cam.y - t.y) < NEAR ? t.near : t.far
      if (t.mesh.geometry !== g) t.mesh.geometry = g
    }
  }

  /** 按世界重新摆放（换世界、改垂直夸张、改地点之后） */
  build(w: World, o: MiniatureScene) {
    this.clear()
    const taken = new Taken(o.SX, o.SZ)
    const toX = (gx: number) => (gx / (w.W - 1) - 0.5) * o.SX
    const toZ = (gy: number) => (gy / (w.H - 1) - 0.5) * o.SZ
    for (const r of o.rivers) for (let k = 0; k + 1 < r.xs.length; k++) taken.line(toX(r.xs[k] - 0.5), toZ(r.ys[k] - 0.5), toX(r.xs[k + 1] - 0.5), toZ(r.ys[k + 1] - 0.5), 0.05)
    for (const r of w.roads ?? []) {
      if (r.kind === 'sea') continue
      for (let k = 0; k + 3 < r.pts.length; k += 2) taken.line(toX(r.pts[k]), toZ(r.pts[k + 1]), toX(r.pts[k + 2]), toZ(r.pts[k + 3]), r.kind === 'major' ? 0.05 : 0.04)
    }
    this.buildTowns(w, o, taken, toX, toZ)
    this.buildTrees(w, o, taken)
    this.setDensity(this.share)
  }

  private mesh(g: THREE.BufferGeometry, m: { mat: THREE.Material; depth: THREE.Material }) {
    const mesh = new THREE.Mesh(g, m.mat)
    mesh.customDepthMaterial = m.depth
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }

  private buildTowns(w: World, o: MiniatureScene, taken: Taken, toX: (x: number) => number, toZ: (y: number) => number) {
    const rand = mulberry32(hashString(`${w.params.seed}:mini-town`))
    const kinds = ['gable', 'hip', 'flat', 'spire', 'dome'] as const
    const out = Object.fromEntries(kinds.map((k) => [k, new Batch()])) as Record<(typeof kinds)[number], Batch>
    const wet = (x: number, z: number) => {
      const i = Math.round((z / o.SZ + 0.5) * (w.H - 1)) * w.W + Math.round((x / o.SX + 0.5) * (w.W - 1))
      return !(w.elevation[i] > 0.002) || !Number.isNaN(w.water[i])
    }
    const steep = (x: number, z: number) => Math.hypot(o.height(x + 0.06, z) - o.height(x - 0.06, z), o.height(x, z + 0.06) - o.height(x, z - 0.06)) > 0.085
    for (const l of w.labels.filter(isSettlement)) {
      const cx = toX(l.x)
      const cz = toZ(l.y)
      if (wet(cx, cz)) continue
      const id = cultureOf(w, l)
      const kit = (townKits.has(id) ? townKits.get(id).mini : undefined) ?? PLAIN
      const wall = kit.walls.map(lin)
      const roof = kit.roofs.map(lin)
      const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)]
      const cap = l.kind === 'capital'
      // 城区半径略大于夜里灯火的密集区（见 cityLights.ts）
      const R = cap ? 0.58 : 0.3 + Math.min(0.14, Math.max(0, l.weight - 3000) / 3500)
      const [hw, hd, hh] = kit.size
      const grid = kit.plan === 'grid'
      const face = grid ? 0 : rand() * Math.PI
      // 城心的地标占一块地
      const core = cap ? 0.14 : 0.085
      if (!steep(cx, cz)) this.landmark(kit, out, cx, cz, face, cap ? 1.45 : 0.95, pick(wall), pick(roof))
      const step = grid ? hw * 1.45 : hw * 1.22
      const reach = Math.ceil(R / step)
      const put = (x: number, z: number, turn: number) => {
        const d = Math.hypot(x - cx, z - cz)
        if (wet(x, z) || taken.at(x, z) || steep(x, z)) return
        // 越往外越疏、越矮
        const e = d / R
        if (rand() < e * e * (cap ? 0.35 : 0.6)) return
        const s = 0.85 + rand() * 0.35
        const tall = (1.25 - 0.4 * e) * (0.85 + rand() * 0.4)
        out[kit.roof].add(x, z, turn, 0, hw * s, hh * tall, hd * s, pick(wall), pick(roof), 0.92 + rand() * 0.16)
      }
      if (grid) {
        for (let j = -reach; j <= reach; j++)
          for (let i = -reach; i <= reach; i++) {
            const x = i * step
            const z = j * step * 0.92
            // 坊间的街：每三排空一道
            if (Math.max(Math.abs(x), Math.abs(z)) > R * 0.92 || (Math.abs(x) < core && Math.abs(z) < core) || i === 0) continue
            put(cx + x, cz + z, 0)
          }
      } else {
        // 向心的几圈街屋，屋脊沿着圈
        for (let r = core + hd; r < R; r += hd * 1.75) {
          const n = Math.floor((Math.PI * 2 * r) / (hw * 1.3))
          const a0 = rand() * Math.PI * 2
          for (let k = 0; k < n; k++) {
            const a = a0 + (k / n) * Math.PI * 2 + (rand() - 0.5) * 0.12
            const rr = r + (rand() - 0.5) * hd * 0.5
            put(cx + Math.cos(a) * rr, cz + Math.sin(a) * rr, Math.PI / 2 - a + (rand() - 0.5) * 0.25)
          }
        }
      }
      if (cap) this.rampart(kit, out, cx, cz, R * (grid ? 1.02 : 1.08), grid, (x, z) => wet(x, z) || steep(x, z), taken)
      taken.disc(cx, cz, R * (cap ? 1.25 : 1.1))
    }
    const m = materials(o.terrain, o.patch, true)
    this.mats.push(m.mat, m.depth)
    for (const k of kinds) {
      const b = out[k]
      if (!b.count) continue
      const base = k === 'spire' ? spire() : k === 'dome' ? dome() : house(k)
      this.bases.push(base)
      const mesh = this.mesh(attach(base, new THREE.InstancedInterleavedBuffer(new Float32Array(b.data), STRIDE), b.count), m)
      mesh.frustumCulled = false
      this.houses.add(mesh)
    }
    this.group.add(this.houses)
  }

  /** 城心的地标：教堂（长殿加尖塔）、层塔、天守、大清真寺（方殿、穹顶、宣礼塔） */
  private landmark(kit: MiniKit, out: Record<'gable' | 'hip' | 'flat' | 'spire' | 'dome', Batch>, x: number, z: number, face: number, k: number, wall: THREE.Color, roof: THREE.Color) {
    const c = Math.cos(face)
    const s = Math.sin(face)
    const at = (u: number, v: number): [number, number] => [x + (c * u + s * v) * k, z + (c * v - s * u) * k]
    const special = kit.landmarkRoof ? lin(kit.landmarkRoof) : roof
    if (kit.landmark === 'spire') {
      out.gable.add(...at(0.02, 0), face, 0, 0.15 * k, 0.12 * k, 0.07 * k, wall, special)
      out.gable.add(...at(0.045, 0), face + Math.PI / 2, 0, 0.13 * k, 0.11 * k, 0.05 * k, wall, special)
      out.spire.add(...at(-0.075, 0), face, 0, 0.05 * k, 0.29 * k, 0.05 * k, wall, special)
    } else if (kit.landmark === 'dome') {
      out.flat.add(...at(0, 0), face, 0, 0.15 * k, 0.07 * k, 0.15 * k, wall, wall)
      out.dome.add(...at(0, 0), face, 0.065 * k, 0.11 * k, 0.1 * k, 0.11 * k, wall, special)
      out.spire.add(...at(-0.085, -0.085), face, 0, 0.026 * k, 0.26 * k, 0.026 * k, wall, special)
    } else {
      // 层塔（逐层收分、层层出檐）；天守底下垫一座石台、收分少些
      const keep = kit.landmark === 'keep'
      const lift = keep ? 0.045 * k : 0
      if (keep) out.flat.add(...at(0, 0), face, 0, 0.17 * k, lift, 0.15 * k, windowless(lin(kit.rampart)), lin(kit.rampart))
      const n = keep ? 3 : 5
      const h = keep ? 0.066 * k : 0.052 * k
      for (let i = 0; i < n; i++) {
        const w = (keep ? 0.13 - 0.028 * i : 0.092 - 0.011 * i) * k
        out.hip.add(...at(0, 0), face, lift + i * h * 0.78, w, h * (i === n - 1 ? 1.25 : 1), w * (keep ? 0.86 : 1), wall, special)
      }
    }
  }

  /** 都城的城墙：沿圆或方环一段段接起来，转角与四门立塔；水面与陡坡处断开，道路穿过处留门 */
  private rampart(kit: MiniKit, out: Record<'gable' | 'hip' | 'flat' | 'spire' | 'dome', Batch>, cx: number, cz: number, R: number, square: boolean, bad: (x: number, z: number) => boolean, taken: Taken) {
    const stone = lin(kit.rampart)
    const wall = windowless(stone)
    const cap = kit.landmarkRoof ? lin(kit.landmarkRoof) : lin(kit.roofs[0])
    const pts: [number, number][] = []
    if (square) {
      const n = 6
      for (let s = 0; s < 4; s++)
        for (let i = 0; i < n; i++) {
          const t = (i / n) * 2 - 1
          pts.push(s === 0 ? [t, -1] : s === 1 ? [1, t] : s === 2 ? [-t, 1] : [-1, -t])
        }
    } else for (let i = 0; i < 20; i++) pts.push([Math.cos((i / 20) * Math.PI * 2), Math.sin((i / 20) * Math.PI * 2)])
    const n = pts.length
    const towers = square ? 3 : 4
    for (let i = 0; i < n; i++) {
      const [ax, az] = [cx + pts[i][0] * R, cz + pts[i][1] * R]
      const [bx, bz] = [cx + pts[(i + 1) % n][0] * R, cz + pts[(i + 1) % n][1] * R]
      const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2]
      const L = Math.hypot(bx - ax, bz - az)
      if (!bad(ax, az) && i % towers === 0) out[kit.roof === 'flat' ? 'flat' : square ? 'hip' : 'spire'].add(ax, az, Math.atan2(-(bz - az), bx - ax), 0, 0.04, kit.roof === 'flat' ? 0.075 : 0.105, 0.04, wall, kit.roof === 'flat' ? stone : cap)
      if (bad(ax, az) || bad(bx, bz) || taken.at(mx, mz)) continue
      // 长段再切短：坡地上墙顶跟着地形走
      const m = Math.max(1, Math.round(L / 0.06))
      for (let k = 0; k < m; k++) {
        const t = (k + 0.5) / m
        out.flat.add(ax + (bx - ax) * t, az + (bz - az) * t, Math.atan2(-(bz - az), bx - ax), 0, L / m + 0.004, 0.05, 0.02, wall, stone)
      }
    }
  }

  private buildTrees(w: World, o: MiniatureScene, taken: Taken) {
    const { W, H, elevation: e, biome, temperature: T } = w
    const rand = mulberry32(hashString(`${w.params.seed}:mini-tree`))
    // 森林的总面积定树距
    let area = 0
    for (let i = 0; i < W * H; i++) if (e[i] > 0.004) area += (o.mask[i * 4] / 255) ** 1.4
    area *= (o.SX * o.SZ) / (W * H)
    const gap = Math.max(0.088, Math.sqrt(area / MAX_TREES))
    const grow = Math.min(1.5, Math.max(1, gap / 0.1))
    const n = Math.floor(o.SX / gap)
    const m = Math.floor(o.SZ / gap)
    const cols = Math.ceil(o.SX / TILE)
    const rows = Math.ceil(o.SZ / TILE)
    const tiles = Array.from({ length: cols * rows }, () => [new Batch(), new Batch()] as const)
    const kx = ((W - 1) * 0.5) / o.SX
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++) {
        const x = (i + 0.15 + rand() * 0.7) * gap - o.SX / 2
        const z = (j + 0.15 + rand() * 0.7) * gap - o.SZ / 2
        // 冠不伸出沙盘的边
        if (Math.max(Math.abs(x) - o.SX / 2, Math.abs(z) - o.SZ / 2) > -0.12) continue
        const r0 = rand()
        const gx = Math.min(W - 2, Math.max(1, Math.round((x / o.SX + 0.5) * (W - 1))))
        const gy = Math.min(H - 2, Math.max(1, Math.round((z / o.SZ + 0.5) * (H - 1))))
        const c = gy * W + gx
        const f = o.mask[c * 4] / 255
        if (f < 0.04 || e[c] < 0.006 || !Number.isNaN(w.water[c])) continue
        const st = STANDS[biome[c]] ?? STANDS[Biome.Grassland]
        // 覆盖度低的地方树成丛：低频的疏密
        const clump = 0.5 + 0.5 * Math.sin(x * 2.1 + Math.sin(z * 1.7) * 2) * Math.sin(z * 2.3 + Math.sin(x * 1.3) * 2)
        if (r0 > f ** 1.4 * st.density * (f > 0.6 ? 0.85 + 0.3 * clump : 2 * clump)) continue
        const slope = Math.hypot(e[c + 1] - e[c - 1], e[c + W] - e[c - W]) * o.vs * kx
        if (slope > 0.95 || (slope > 0.55 && rand() < (slope - 0.55) * 2.2)) continue
        // 贴着水边的格留出沙滩
        if (e[c - 1] <= 0 || e[c + 1] <= 0 || e[c - W] <= 0 || e[c + W] <= 0) if (rand() < 0.7) continue
        if (taken.at(x, z)) continue
        const pine = rand() < Math.min(1, st.conifer + (slope > 0.4 ? 0.25 : 0) + (T[c] < 4 ? 0.3 : 0))
        const s = st.size * grow * (0.72 + rand() * 0.5)
        const tile = tiles[Math.min(rows - 1, Math.floor((z + o.SZ / 2) / TILE)) * cols + Math.min(cols - 1, Math.floor((x + o.SX / 2) / TILE))]
        const shade = 0.82 + rand() * 0.34
        if (pine) tile[0].add(x, z, rand() * 6.28, 0, s * 0.62, s * 1.2, s * 0.62, TRUNK, NEEDLE[Math.floor(rand() * NEEDLE.length)], shade)
        else {
          // 稀树草原的伞冠
          const flat = biome[c] === Biome.Savanna ? 0.62 : 1
          const k = 0.85 + rand() * 0.3
          tile[1].add(x, z, rand() * 6.28, 0, s * k, s * flat, s * k, TRUNK, st.leaf[Math.floor(rand() * st.leaf.length)], shade)
        }
      }
    const mat = materials(o.terrain, o.patch, false)
    this.mats.push(mat.mat, mat.depth)
    const nets = [conifer, broadleaf].map((f) => ({ near: f(true), far: f(false) }))
    for (const q of nets) this.bases.push(q.near, q.far)
    tiles.forEach((pair, q) =>
      pair.forEach((b, kind) => {
        if (!b.count) return
        const x = ((q % cols) + 0.5) * TILE - o.SX / 2
        const z = (Math.floor(q / cols) + 0.5) * TILE - o.SZ / 2
        const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(shuffled(b.data, rand)), STRIDE)
        const near = attach(share(nets[kind].near), buf, b.count)
        const far = attach(share(nets[kind].far), buf, b.count)
        const y = o.height(x, z)
        // 高度起伏不会超出这个球：最高的山约 9 公里
        near.boundingSphere = far.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, Math.max(0, y), z), TILE * 0.75 + 6 * o.vs)
        const mesh = this.mesh(far, mat)
        this.group.add(mesh)
        this.tiles.push({ mesh, near, far, count: b.count, x, z, y: Math.max(0, y) })
      }),
    )
  }

  clear() {
    for (const t of this.tiles) {
      t.near.dispose()
      t.far.dispose()
    }
    this.tiles = []
    for (const b of this.bases) b.dispose()
    for (const m of this.mats) m.dispose()
    this.bases = []
    this.mats = []
    this.houses.clear()
    this.group.clear()
  }
}

/** 按实例打乱：降低画质时只画前面一部分，疏密仍然均匀 */
function shuffled(d: number[], rand: () => number) {
  const n = d.length / STRIDE
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    for (let k = 0; k < STRIDE; k++) {
      const t = d[i * STRIDE + k]
      d[i * STRIDE + k] = d[j * STRIDE + k]
      d[j * STRIDE + k] = t
    }
  }
  return d
}
