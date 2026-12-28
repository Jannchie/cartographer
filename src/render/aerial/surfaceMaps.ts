import * as THREE from 'three'
import { hash3 } from '../../gen/rng'
import { clamp, smoothstep } from '../../gen/util'
import { extendMaterial } from './materialPatch'

/**
 * 表面的细部贴图：法线、粗糙度与缝隙，一张可平铺的纹理数组，每层一种质地。
 * 建筑、地面、草木、地形、底座共用；坐标取世界坐标三平面投影，模型不需要展 UV。
 * 各材质原有的程序化纹理负责看得出形状的结构（瓦垄、砖缝、门窗），这里补它们之下的微观起伏。
 *
 * 每层的通道：rg 为切线空间法线的 xy，b 为粗糙度的偏移（0.5 为不变），a 为缝隙的明暗。
 * 法线取自高度图，远处由 mipmap 自然收平，不闪。
 */
const N = 256

const wrap = (i: number, p: number) => ((i % p) + p) % p

/** 二维取样函数：u、v 在 0 ~ 1 */
type Field = (u: number, v: number) => number

/** px × py 个格点上的随机数 */
function lattice(px: number, py: number, s: number) {
  const g = new Float64Array(px * py)
  for (let j = 0; j < py; j++) for (let i = 0; i < px; i++) g[j * px + i] = hash3(i, j, s)
  return g
}

/** 可平铺的值噪声，横竖各 px、py 格 */
function noise(px: number, py: number, s: number): Field {
  const grid = lattice(px, py, s)
  return (u, v) => {
    const x = u * px
    const y = v * py
    const i = Math.floor(x)
    const j = Math.floor(y)
    let f = x - i
    let g = y - j
    f = f * f * (3 - 2 * f)
    g = g * g * (3 - 2 * g)
    const i1 = (i + 1) % px
    const r0 = j * px
    const r1 = ((j + 1) % py) * px
    const a = grid[r0 + i] * (1 - f) + grid[r0 + i1] * f
    const b = grid[r1 + i] * (1 - f) + grid[r1 + i1] * f
    return a + (b - a) * g
  }
}

/** 可平铺的胞格噪声，p × p 格：次近与最近特征点的距离之差（缝上为 0） */
function cells(p: number, s: number): Field {
  const ox = lattice(p, p, s)
  const oy = lattice(p, p, s + 1)
  return (u, v) => {
    const x = u * p
    const y = v * p
    const i = Math.floor(x)
    const j = Math.floor(y)
    let d1 = 9
    let d2 = 9
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++) {
        const c = wrap(j + b, p) * p + wrap(i + a, p)
        const dx = i + a + ox[c] - x
        const dy = j + b + oy[c] - y
        const d = dx * dx + dy * dy
        if (d < d1) {
          d2 = d1
          d1 = d
        } else if (d < d2) d2 = d
      }
    return Math.sqrt(d2) - Math.sqrt(d1)
  }
}

function fbm(p: number, s: number): Field {
  const a = noise(p, p, s)
  const b = noise(p * 2, p * 2, s + 1)
  const c = noise(p * 4, p * 4, s + 2)
  return (u, v) => a(u, v) * 0.5 + b(u, v) * 0.28 + c(u, v) * 0.22
}

interface Recipe {
  /** 高度（0 ~ 1） */
  h: Field
  /** 法线的强度 */
  bump: number
  /** 粗糙度随高度的变化（低处更糙为负） */
  rough: number
}

/** 各层的配方，书写的顺序即层号；格点随调用现算，用完即弃 */
const RECIPES = {
  // 抹灰：抹子压过的缓坡与细砂
  plaster: () => {
    const [a, b] = [fbm(5, 1), noise(96, 96, 4)]
    return { h: (u, v) => a(u, v) * 0.7 + b(u, v) * 0.3, bump: 3.2, rough: -0.3 }
  },
  // 石：麻面与凿坑
  stone: () => {
    const [a, b, pit] = [fbm(12, 11), noise(64, 64, 15), noise(28, 28, 17)]
    return { h: (u, v) => a(u, v) * 0.65 + b(u, v) * 0.35 - (1 - smoothstep(0.18, 0.4, pit(u, v))) * 0.35, bump: 2.6, rough: -0.35 }
  },
  // 木：沿 v 走的纤维与导管
  wood: () => {
    const [a, b] = [noise(48, 3, 21), noise(110, 5, 22)]
    return { h: (u, v) => a(u, v) * 0.55 + b(u, v) * 0.45, bump: 3, rough: -0.4 }
  },
  // 陶、釉：浅浅的窑变麻点
  ceramic: () => {
    const [a, b] = [fbm(9, 31), noise(80, 80, 35)]
    return { h: (u, v) => a(u, v) * 0.8 + b(u, v) * 0.2, bump: 2, rough: 0.5 }
  },
  // 土：团粒与小石子
  soil: () => {
    const [a, c] = [fbm(10, 41), cells(22, 45)]
    return { h: (u, v) => a(u, v) * 0.6 + smoothstep(0.05, 0.5, c(u, v)) * 0.4, bump: 3.5, rough: -0.25 }
  },
  // 叶、草皮：交错的短条
  leaf: () => {
    const [a, b, c] = [noise(70, 14, 51), noise(14, 70, 52), fbm(8, 53)]
    return { h: (u, v) => Math.max(a(u, v), b(u, v)) * 0.7 + c(u, v) * 0.3, bump: 3, rough: 0.3 }
  },
  // 岩：层层剥落的块面与裂缝
  rock: () => {
    const [a, c, b] = [fbm(6, 61), cells(7, 65), noise(72, 72, 67)]
    return { h: (u, v) => a(u, v) * 0.6 + smoothstep(0, 0.16, c(u, v)) * 0.25 + b(u, v) * 0.15, bump: 6, rough: -0.3 }
  },
  // 金属：拉丝与锈斑
  metal: () => {
    const [a, b] = [noise(4, 120, 71), fbm(7, 72)]
    return { h: (u, v) => a(u, v) * 0.4 + b(u, v) * 0.6, bump: 1, rough: 0.6 }
  },
  // 草茎、织物：一根根的茎
  fibre: () => {
    const a = noise(60, 6, 81)
    return { h: (u, v) => (0.5 + 0.5 * Math.sin(u * Math.PI * 80)) * 0.4 + a(u, v) * 0.6, bump: 3, rough: 0.2 }
  },
} satisfies Record<string, () => Recipe>

type Surface = keyof typeof RECIPES
const LAYERS = Object.keys(RECIPES) as Surface[]
/** 各种质地的层号 */
export const SURFACE = Object.fromEntries(LAYERS.map((k, i) => [k, i])) as Readonly<Record<Surface, number>>

/** 贴图只算一遍（第一次画用到它的材质时）、全部场景共用；数据留在内存里，上下文丢失后由 three.js 重新上传 */
const SURF_MAP = {
  tex: null as THREE.DataArrayTexture | null,
  get value() {
    return (this.tex ??= surfaceMaps())
  },
}

function surfaceMaps(): THREE.DataArrayTexture {
  const data = new Uint8Array(N * N * 4 * LAYERS.length)
  const h = new Float32Array(N * N)
  LAYERS.forEach((name, layer) => {
    const r = RECIPES[name]()
    let mean = 0
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const v = r.h((x + 0.5) / N, (y + 0.5) / N)
        h[y * N + x] = v
        mean += v
      }
    mean /= N * N
    const o = layer * N * N * 4
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const dx = (h[y * N + wrap(x - 1, N)] - h[y * N + wrap(x + 1, N)]) * r.bump
        const dy = (h[wrap(y - 1, N) * N + x] - h[wrap(y + 1, N) * N + x]) * r.bump
        const l = 1 / Math.sqrt(dx * dx + dy * dy + 1)
        const d = h[y * N + x] - mean
        const i = o + (y * N + x) * 4
        data[i] = Math.round((dx * l * 0.5 + 0.5) * 255)
        data[i + 1] = Math.round((dy * l * 0.5 + 0.5) * 255)
        data[i + 2] = Math.round(clamp(0.5 + d * r.rough, 0, 1) * 255)
        data[i + 3] = Math.round(clamp(0.8 + d * 0.7, 0, 1) * 255)
      }
  })
  const t = new THREE.DataArrayTexture(data, N, N, LAYERS.length)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

const PARS = /* glsl */ `
uniform mediump sampler2DArray uSurf;
uniform float uSurfScale;
/** 三平面投影取一层细部；n 为世界空间法线，返回扰动后的法线，misc 为（粗糙度, 明暗） */
vec3 surfaceAt(vec3 p, vec3 n, float layer, float amt, out vec2 misc) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= w.x + w.y + w.z;
  // 导数在分支外取：分支里的隐式导数没有定义
  vec3 px = dFdx(p), py = dFdy(p);
  misc = vec2(0.0);
  if (amt <= 0.0) return n;
  vec3 dn = vec3(0.0);
  if (w.x > 0.02) {
    vec4 t = textureGrad(uSurf, vec3(p.zy, layer), px.zy, py.zy);
    dn += vec3(0.0, t.y * 2.0 - 1.0, t.x * 2.0 - 1.0) * w.x;
    misc += t.zw * w.x;
  }
  if (w.y > 0.02) {
    vec4 t = textureGrad(uSurf, vec3(p.xz, layer), px.xz, py.xz);
    dn += vec3(t.x * 2.0 - 1.0, 0.0, t.y * 2.0 - 1.0) * w.y;
    misc += t.zw * w.y;
  }
  if (w.z > 0.02) {
    vec4 t = textureGrad(uSurf, vec3(p.xy, layer), px.xy, py.xy);
    dn += vec3(t.xy * 2.0 - 1.0, 0.0) * w.z;
    misc += t.zw * w.z;
  }
  misc /= dot(w, vec3(greaterThan(w, vec3(0.02))));
  return normalize(n + dn * amt);
}
`

/**
 * 编号 → 层的查找表（着色器里的常量数组 name，以编号为下标）：ids 为一族材质的编号，layers 给出各用哪一层，没给的用 rest
 */
export function layerTable<K extends string>(name: string, ids: Readonly<Record<K, number>>, layers: Partial<Record<K, number>>, rest: number): string {
  const keys = Object.keys(ids) as K[]
  const table: number[] = Array(Math.max(...keys.map((k) => ids[k])) + 1).fill(rest)
  for (const k of keys) table[ids[k]] = layers[k] ?? rest
  return `const float ${name}[${table.length}] = float[${table.length}](${table.map((l) => l.toFixed(1)).join(', ')});\n`
}

export interface SurfaceOptions {
  /** 用哪一层：编号，或着色器里的表达式 */
  layer: number | string
  /** 每个世界单位平铺几次：数值，或共享的 uniform */
  scale: number | THREE.IUniform<number>
  /** 强度（着色器里的表达式），缺省 1 */
  amount?: string
}

/**
 * 给一种标准材质加上细部贴图（调用次序见 extendMaterial）。接在材质自己的法线扰动之后，
 * 世界坐标与法线由视空间的量换回来，顶点着色器不必配合
 */
export function surfaced<T extends THREE.MeshStandardMaterial>(mat: T, o: SurfaceOptions): T {
  const layer = typeof o.layer === 'number' ? o.layer.toFixed(1) : o.layer
  const amount = o.amount ?? '1.0'
  return extendMaterial(mat, {
    key: `surf:${layer}:${amount}`,
    uniforms: { uSurf: SURF_MAP, uSurfScale: typeof o.scale === 'number' ? { value: o.scale } : o.scale },
    pars: PARS,
    before: 'clearcoat_normal_fragment_begin',
    code: /* glsl */ `
      {
        float sAmt = ${amount};
        vec3 sP = (cameraPosition - vViewPosition * mat3(viewMatrix)) * uSurfScale;
        vec2 sMisc;
        vec3 sN = surfaceAt(sP, inverseTransformDirection(normal, viewMatrix), ${layer}, sAmt, sMisc);
        normal = normalize((viewMatrix * vec4(sN, 0.0)).xyz);
        roughnessFactor = clamp(roughnessFactor + (sMisc.x - 0.5) * sAmt, 0.05, 1.0);
        diffuseColor.rgb *= mix(1.0, sMisc.y / 0.8, 0.6 * min(sAmt, 1.0));
      }`,
  })
}
