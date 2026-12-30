import * as THREE from 'three'
import { SURFACE, layerTable, surfaced } from '../aerial/surfaceMaps'
import { NOISE_GLSL } from '../aerial/glsl'
import { LIFE_GLSL } from './buildingShader'
import { TILE_GLSL } from './materials'
import { painted } from './paint'
import { WEAR_GLSL, WEAR_VERTEX } from './wear'
import { DET_B, DET_F, DET_Q, GRAIN, HALF_UNIT, type DetailBuild } from './detail'

/** 各种纹样用哪一层细部贴图 */
const GRAIN_LAYERS = layerTable(
  'GRAIN_LAYER',
  GRAIN,
  { clay: SURFACE.ceramic, kawara: SURFACE.ceramic, slate: SURFACE.stone, stone: SURFACE.stone, shingle: SURFACE.wood, wood: SURFACE.wood, louver: SURFACE.wood, leaf: SURFACE.leaf, crop: SURFACE.leaf, straw: SURFACE.fibre },
  SURFACE.plaster,
)

/**
 * 沙盘的近景细节层：瓦垄、脊瓦、椽头、窗台、百叶、线脚等（数据由 detail.ts 在 Worker 中备好）。
 *
 * 实例按 48 米的格子分成静态缓冲，每格每种形状一个网格，由 three.js 按视锥裁剪；格内按可见距离从远到近排好，
 * 逐帧只改"画前多少个"，不重填缓冲。每件在自己的可见距离的末段沿朝外的方向缩进墙面、屋面，露出底下由
 * 建筑着色器画出来的同一件东西。镜头远离城市时整层不画，只有贴近时才多出几十万个三角形。
 * 投影只由长方体（窗台、百叶、线脚）在很近处投，瓦垄不投
 */

type Uniforms = Record<string, THREE.IUniform>

/** 投影的格子离镜头的最远距离（米） */
const SHADOW_DIST = 75

const VERT_HEAD = /* glsl */ `
  ${LIFE_GLSL}
  attribute vec3 iPos;
  attribute vec3 iLife;
  attribute vec4 iQuat;
  attribute vec4 iHalf;
  attribute vec4 iCol;
  attribute float iSeed;
  /** 瓦件所在坡面法线的竖直分量（其余的件为 0）；荒废的房子为 1 */
  attribute vec2 iRoof;
  uniform vec3 uDetCam;
  uniform float uReach;
  vec3 detRot(vec3 v) { vec4 q = iQuat; return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
`
/** 位置：缩放、随距离缩进、旋转、成长升降 */
const VERT_BODY = /* glsl */ `
  float dLife = lifeK(iLife.xy);
  vec3 dHalf = iHalf.xyz / ${HALF_UNIT.toFixed(1)};
  float dR = iHalf.w * uReach;
  float dK = 1.0 - smoothstep(dR * 0.72, dR, distance(iPos, uDetCam));
  vec3 dLocal = position * dHalf * vec3(1.0, dK, 1.0);
  dLocal.y -= (1.0 - dK) * 0.02;
  vec3 transformed = iPos + detRot(dLocal);
  transformed.y = iLife.z + (transformed.y - iLife.z) * dLife;
  if (dK <= 0.0 || dLife <= 0.0) transformed = vec3(0.0);
`

/** 坡面上的瓦：筒瓦、弧瓦的长向顺坡，石板、木瓦的短边（局部 z）顺坡 */
const ROOF_COORD = /* glsl */ `
  vWear = wearOf(iLife.xy, iSeed / 127.0, iRoof.y > 0.5);
  vRoof = vec3(0.0, 0.0, -1.0);
  if (iRoof.x > 0.0) {
    bool rib = vGrain < 2.5;
    vec3 s = detRot(rib ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0));
    vec2 d = normalize(s.xz) * (s.y > 0.0 ? -1.0 : 1.0);
    // 筒瓦横向取件的中线：一条瓦垄整个算一列
    vec2 q = rib ? iPos.xz : transformed.xz;
    vRoof = vec3(dot(q, vec2(-d.y, d.x)), dot(transformed.xz, d) / iRoof.x, max(-d.y, 0.0) * sqrt(1.0 - iRoof.x * iRoof.x));
  }
`

const FRAG_HEAD = /* glsl */ `
  varying vec3 vD;
  varying vec3 vWorldD;
  flat varying float vGrain;
  flat varying float vSeedD;
  flat varying float vWear;
  /** 屋面的（横坡, 顺坡）米数，同 detail.ts 的 roofPlane；第三位为朝北的程度，不在坡面上的件（脊瓦）为 −1 */
  varying vec3 vRoof;
  ${NOISE_GLSL}
  ${WEAR_GLSL}
  float dRough;
`
/** 纹样：vD 为局部坐标（米），与建筑着色器里同一种材料的明暗一致 */
const FRAG_BODY = /* glsl */ `
  dRough = 0.88;
  {
    vec3 col = diffuseColor.rgb;
    float g = floor(vGrain + 0.5);
    float aa = max(length(fwidth(vD)) * 0.7, 1e-4);
    float age = vnoise(vWorldD.xz * 0.45 + vSeedD * 5.0);
    float fine = 1.0 - smoothstep(0.018, 0.05, aa);
    float n = vnoise(vWorldD.xz * 1.7 + vWorldD.y * 1.9);
    if (g > 0.5 && g < 4.5) {
      vec2 tile = g < 1.5 ? TILE_tile : g < 2.5 ? TILE_tileEast : g < 3.5 ? TILE_slate : TILE_shingle;
      float rh = tile.y;
      float k = 1.0 - smoothstep(0.15, 0.4, aa / rh);
      bool slope = vRoof.z > -0.5;
      // 排与底下画出来的那一层对齐
      float u = (slope ? vRoof.y : vD.x) / rh;
      float row = floor(u);
      // 缺了的瓦画成暗洞，不挖穿
      vec2 scar = slope && vWear > 0.0 ? roofScar(floor(vRoof.xy / tile), vSeedD, vWear) : vec2(0.0);
      vec3 fresh = col;
      float id = floor(vWorldD.x * 2.7) + floor(vWorldD.z * 2.7) * 7.0;
      if (g < 1.5) {
        // 弧瓦：一节压一节
        float fr = fract(u);
        float tone = 0.78 + 0.4 * hash12(vec2(row, id * 0.37) + vSeedD);
        col *= mix(0.93, tone * (0.68 + 0.32 * smoothstep(0.0, 0.18, fr)), k);
      } else if (g < 2.5) {
        // 筒瓦：每节一道接缝，釉面的更亮
        float e = abs(fract(u) - 0.5) * rh;
        col *= mix(0.97, (0.9 + 0.2 * hash12(vec2(row, id * 0.37) + vSeedD)) * (1.0 - 0.4 * (1.0 - smoothstep(0.012 - aa, 0.012 + aa, e))), k);
        float sat = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
        dRough = mix(0.8, 0.42, smoothstep(0.06, 0.2, sat));
      } else {
        // 石板瓦、木瓦：每片明暗不一，片间的缝
        float tw = g < 3.5 ? 0.3 : 0.15;
        float su = vD.x / tw + hash12(vec2(floor(vWorldD.y * 5.0), 1.0));
        float j = 1.0 - smoothstep(0.008 - aa, 0.008 + aa, min(fract(su), 1.0 - fract(su)) * tw);
        col *= mix(0.95, (0.8 + 0.36 * hash12(vec2(floor(su), floor(vWorldD.y * 5.0)) + vSeedD)) * (1.0 - 0.4 * j * fine), 1.0 - smoothstep(0.15, 0.4, aa / tw));
        dRough = g < 3.5 ? 0.62 : 0.9;
      }
      if (vWear > 0.0) {
        if (scar.y > 0.0) col = roofPatch(col, fresh, hash12(floor(vRoof.xy / tile) + 3.7), scar.y);
        col *= roofRun(vnoise(vec2(vRoof.x * 1.7 + vSeedD * 3.0, vRoof.y * 0.22)), vWear);
      }
      col *= 0.8 + 0.3 * age;
      if (vWear > 0.0) col = roofCover(col, roofMoss(vWorldD.xz, vSeedD, max(vRoof.z, 0.0), vWear), scar.x);
      if (scar.x > 0.5) dRough = 1.0;
    } else if (g > 4.5 && g < 5.5) {
      // 木料：顺长向的木纹
      col *= 0.82 + 0.36 * vnoise(vec2(vD.x * 1.4, (vD.y + vD.z) * 26.0) + vWorldD.xz * 0.3) * fine + 0.18 * (1.0 - fine);
      col = greyWood(col, 0.55 * vWear);
    } else if (g > 5.5 && g < 6.5) {
      // 百叶：横向的叶片与四边的框
      float sl = abs(fract(vD.z / 0.075) - 0.5) * 0.075;
      float e = 1.0 - smoothstep(0.01 - aa, 0.01 + aa, sl);
      col *= (1.0 - 0.45 * e * fine) * (0.9 + 0.2 * n);
    } else if (g > 6.5 && g < 7.5) {
      col *= (0.86 + 0.24 * n) * (1.0 - 0.35 * vWear * smoothstep(0.35, 0.75, vnoise(vWorldD.xz * 2.3 + vWorldD.y * 1.7)));
    } else if (g > 7.5 && g < 8.5) {
      // 花叶：深浅不一的绿里点着花
      float a = vnoise(vWorldD.xz * 11.0 + vWorldD.y * 13.0);
      float b = vnoise(vWorldD.zx * 17.0 + vWorldD.y * 9.0 + 5.0);
      vec3 fl = vSeedD < 0.35 ? vec3(0.55, 0.05, 0.05) : vSeedD < 0.7 ? vec3(0.6, 0.2, 0.32) : vec3(0.65, 0.5, 0.1);
      col = mix(col * (0.45 + 0.9 * a), fl, smoothstep(0.6, 0.68, b));
    } else if (g > 9.5) {
      // 菜叶、藤叶：成簇的深浅，靠下更暗
      float a = vnoise(vWorldD.xz * 9.0 + vWorldD.y * 11.0);
      float b = vnoise(vWorldD.zx * 23.0 + vWorldD.y * 19.0 + 3.0);
      col *= 0.42 + 0.62 * a + 0.5 * b * fine;
    } else if (g > 8.5) {
      col *= 0.78 + 0.4 * vnoise(vec2(vD.x * 26.0, vD.z * 5.0) + vSeedD);
    } else col *= 0.92 + 0.14 * n;
    diffuseColor.rgb = col;
  }
`

function boxGeometry() {
  const pos: number[] = []
  const nrm: number[] = []
  const idx: number[] = []
  const face = (n: [number, number, number], u: [number, number, number], v: [number, number, number]) => {
    const b = pos.length / 3
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      for (let k = 0; k < 3; k++) pos.push(n[k] + u[k] * s + v[k] * t)
      nrm.push(...n)
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3)
  }
  // 每面 u × v = n；朝里（−y）的一面不画
  face([0, 1, 0], [0, 0, 1], [1, 0, 0])
  face([1, 0, 0], [0, 1, 0], [0, 0, 1])
  face([-1, 0, 0], [0, 0, 1], [0, 1, 0])
  face([0, 0, 1], [1, 0, 0], [0, 1, 0])
  face([0, 0, -1], [0, 1, 0], [1, 0, 0])
  return { pos, nrm, idx }
}
/** 半圆筒：沿 x，四段弧，两端各一片半圆 */
function rollGeometry() {
  const S = 4
  const pos: number[] = []
  const nrm: number[] = []
  const idx: number[] = []
  for (let i = 0; i <= S; i++) {
    const a = (i / S) * Math.PI
    for (const x of [-1, 1]) {
      pos.push(x, Math.sin(a), Math.cos(a))
      nrm.push(0, Math.sin(a), Math.cos(a))
    }
  }
  for (let i = 0; i < S; i++) {
    const b = i * 2
    idx.push(b, b + 1, b + 3, b, b + 3, b + 2)
  }
  for (const x of [-1, 1]) {
    const b = pos.length / 3
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * Math.PI
      pos.push(x, Math.sin(a), Math.cos(a))
      nrm.push(x, 0, 0)
    }
    for (let i = 1; i < S; i++) idx.push(...(x > 0 ? [b, b + i + 1, b + i] : [b, b + i, b + i + 1]))
  }
  return { pos, nrm, idx }
}

interface Cell {
  mesh: THREE.Mesh
  geo: THREE.InstancedBufferGeometry
  box: THREE.Box3
  shape: number
  first: number
  count: number
}

export class DetailLayer {
  /** 挂进城市组（聚落米坐标） */
  readonly group = new THREE.Group()
  private cells: Cell[] = []
  private mat: THREE.MeshStandardMaterial
  private depth: THREE.MeshDepthMaterial
  private own: Uniforms = { uDetCam: { value: new THREE.Vector3(0, 1e6, 0) }, uReach: { value: 1 } }
  private tmp = { inv: new THREE.Matrix4(), cam: new THREE.Vector3() }

  /** life：成长的共享 uniform（见 buildingShader.ts 的 LIFE_GLSL） */
  constructor(
    private data: DetailBuild,
    life: Uniforms,
  ) {
    const u: Uniforms = { uPop: life.uPop, uPrev: life.uPrev, uT: life.uT, uWear: life.uWear, ...this.own }
    this.mat = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0 })
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u)
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_HEAD}${WEAR_VERTEX}\nflat varying float vWear;\nvarying vec3 vRoof;\nvarying vec3 vD;\nvarying vec3 vWorldD;\nflat varying float vGrain;\nflat varying float vSeedD;\nvarying vec3 vTint;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = detRot(normalize(normal / max(iHalf.xyz, vec3(1.0))));')
        .replace('#include <begin_vertex>', `${VERT_BODY}\nvD = dLocal; vWorldD = transformed; vGrain = iCol.a * 255.0; vSeedD = iSeed / 127.0; vTint = pow(iCol.rgb, vec3(2.2));${ROOF_COORD}`)
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${TILE_GLSL}${GRAIN_LAYERS}${FRAG_HEAD}\nvarying vec3 vTint;`)
        .replace('#include <color_fragment>', `diffuseColor.rgb *= vTint;\n${FRAG_BODY}`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = dRough;')
    }
    this.mat.customProgramCacheKey = () => 'town-detail-3'
    surfaced(this.mat, { layer: 'GRAIN_LAYER[int(vGrain + 0.5)]', scale: life.uSurfTile, amount: '0.6' })
    painted(this.mat, life.uPaint)
    this.depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
    this.depth.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u)
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <begin_vertex>', VERT_BODY)
    }
    this.depth.customProgramCacheKey = () => 'town-detail-depth-1'

    const bases = [boxGeometry(), rollGeometry()].map((g) => ({
      position: new THREE.BufferAttribute(new Float32Array(g.pos), 3),
      normal: new THREE.BufferAttribute(new Float32Array(g.nrm), 3),
      index: new THREE.BufferAttribute(new Uint16Array(g.idx), 1),
    }))
    for (const c of data.cells) {
      const g = new THREE.InstancedBufferGeometry()
      const base = bases[c.shape]
      g.setAttribute('position', base.position)
      g.setAttribute('normal', base.normal)
      g.setIndex(base.index)
      const cut = <T extends Float32Array | Int16Array | Uint8Array>(a: T, k: number) => new THREE.InstancedInterleavedBuffer(a.subarray(c.first * k, (c.first + c.count) * k) as T, k)
      const f = cut(data.f, DET_F)
      const q = cut(data.q, DET_Q)
      const b = cut(data.b, DET_B)
      g.setAttribute('iPos', new THREE.InterleavedBufferAttribute(f, 3, 0))
      g.setAttribute('iLife', new THREE.InterleavedBufferAttribute(f, 3, 3))
      g.setAttribute('iQuat', new THREE.InterleavedBufferAttribute(q, 4, 0, true))
      g.setAttribute('iHalf', new THREE.InterleavedBufferAttribute(q, 4, 4))
      g.setAttribute('iCol', new THREE.InterleavedBufferAttribute(b, 4, 0, true))
      g.setAttribute('iSeed', new THREE.InterleavedBufferAttribute(b, 1, 4))
      g.setAttribute('iRoof', new THREE.InterleavedBufferAttribute(b, 2, 5, true))
      g.instanceCount = 0
      const box = new THREE.Box3(new THREE.Vector3(c.box[0], c.box[1], c.box[2]), new THREE.Vector3(c.box[3], c.box[4], c.box[5]))
      g.boundingBox = box
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
      const mesh = new THREE.Mesh(g, this.mat)
      mesh.customDepthMaterial = this.depth
      mesh.receiveShadow = true
      this.cells.push({ mesh, geo: g, box, shape: c.shape, first: c.first, count: c.count })
    }
    // 先挂一格（画 0 个），场景预热时材质随之编译，首次推近不卡
    if (this.cells.length) this.group.add(this.cells[0].mesh)
  }

  /**
   * 每帧渲染前调用：按镜头定每格画多少。px 为画面高度（像素），
   * amount 为画质给的倍数（0 不画）
   */
  update(camera: THREE.PerspectiveCamera, px: number, amount: number) {
    const { inv, cam } = this.tmp
    camera.updateMatrixWorld()
    this.group.updateWorldMatrix(true, false)
    inv.copy(this.group.matrixWorld).invert()
    cam.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv)
    // 可见距离按画面的放大率：同一件东西缩到同样多的像素时收掉
    const focal = (px / 2) * camera.projectionMatrix.elements[5]
    const reach = Math.min(2.4, Math.max(0.5, focal / 1250)) * amount
    const seen = this.own.uDetCam.value as THREE.Vector3
    // 镜头与可见距离都没变：上一帧挑的格子照用
    if (reach === this.own.uReach.value && seen.equals(cam)) return
    seen.copy(cam)
    this.own.uReach.value = reach
    // 只把要画的格子挂在组里：大城有几千格，全挂着时每一遍绘制都要走一遍矩阵更新与裁剪
    const on = this.group.children
    on.length = 0
    for (const c of this.cells) {
      const d = c.box.distanceToPoint(cam) / Math.max(reach, 1e-3)
      let n = 0
      if (this.data.q[c.first * DET_Q + 7] > d) {
        // 格内按可见距离递减：二分找到还看得见的一截
        let lo = 0
        let hi = c.count
        while (lo < hi) {
          const m = (lo + hi) >> 1
          if (this.data.q[(c.first + m) * DET_Q + 7] > d) lo = m + 1
          else hi = m
        }
        n = lo
      }
      if (!n) continue
      c.mesh.parent = this.group
      on.push(c.mesh)
      c.geo.instanceCount = n
      c.mesh.castShadow = c.shape === 0 && d * reach < SHADOW_DIST
    }
  }

  dispose() {
    for (const c of this.cells) c.geo.dispose()
    this.mat.dispose()
    this.depth.dispose()
    this.group.clear()
    this.cells = []
  }
}
