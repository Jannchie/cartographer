import * as THREE from 'three'
import { GROUND_MAT as M } from '../settlementMap'
import { painted } from './paint'
import { LAND_GLSL, type TownGround } from './ground'

/**
 * 沙盘的近景草层：镜头附近的地面上一丛丛立着的草、野花、庄稼、秧苗。
 *
 * 没有逐株的数据。一小块（PATCH 米见方）草丛的网格重复铺在视野里，顶点着色器读地面自己的材质掩膜与贴图
 * （ground.ts 的 uniform，已经在显存里）定每一丛长不长、长什么、多高、什么颜色：路面、院墙、水面上自然没有草，
 * 田里顺着垄沟成行，草色就是脚下那一处地面的颜色，时间轴改了地面草也跟着改。不占构建时间，内存只有几份网格。
 *
 * - 疏密：每丛有一个名次，离镜头越远只留名次靠前的，留下的叶片相应变宽，盖住的像素大致不变；
 *   将被略去的先缩进地里，不突然消失。到 RANGE 处全部收尽，再远由地面着色器的草皮接着画
 * - 高矮与枯荣：低频噪声成片，几十厘米一簇（簇里的草朝向、高矮相近）
 * - 受光：法线主要取地面的，明暗与地面连成一片，草尖略亮、草根压暗；收影子、不投影子
 */

type Uniforms = Record<string, THREE.IUniform>

/** 一块的边长（米）、块里的丛数、每丛的叶片数（远处的粗网格少两片） */
const PATCH = 8
const TUFTS = 900
const BLADES = 6
/** 画到多远（米，画质与画面放大率的倍数另乘）；多近以内是全密度 */
const RANGE = 170
const FULL = 13

/** 名次在门槛附近的一段正在缩进地里：门槛放宽到这么多倍 */
const EDGE = 1.15
/** 离镜头 d（以倍数归一）处留下几成 */
const density = (d: number) => Math.min(1, Math.pow(FULL / Math.max(d, 1e-3), 1.25))

/** 各级：从多远起用、是否粗网格（每片叶一个三角形，近处三个） */
const LEVELS = [
  { from: 0, coarse: false },
  { from: 20, coarse: false },
  { from: 34, coarse: true },
  { from: 60, coarse: true },
  { from: 105, coarse: true },
]

const VERT_HEAD = /* glsl */ `
  attribute vec2 aPatch;
  attribute vec4 aTuft;
  uniform sampler2D uBase;
  uniform sampler2D uBaseMask;
  uniform sampler2D uLv1;
  uniform sampler2D uLv1Mask;
  uniform sampler2D uLv2;
  uniform sampler2D uLv2Mask;
  uniform vec4 uRect1;
  uniform vec4 uRect2;
  uniform vec2 uSize;
  uniform sampler2D uShore;
  uniform sampler2D uFloor;
  uniform sampler2D uHgt;
  uniform vec3 uHgtGrid;
  uniform vec3 uGrassCam;
  uniform float uGrassK;
  varying vec3 vBlade;
  ${LAND_GLSL}

  bool gIn(vec2 q) { return min(min(q.x, q.y), min(1.0 - q.x, 1.0 - q.y)) > 0.03; }
  /** 此处的材质编号与方向 */
  int landMat(vec2 p, out float ang) {
    vec2 q2 = (p - uRect2.xy) * uRect2.zw, q1 = (p - uRect1.xy) * uRect1.zw;
    vec4 mk;
    if (uRect2.z > 0.0 && gIn(q2)) mk = textureLod(uLv2Mask, vec2(q2.x, 1.0 - q2.y), 0.0);
    else if (uRect1.z > 0.0 && gIn(q1)) mk = textureLod(uLv1Mask, vec2(q1.x, 1.0 - q1.y), 0.0);
    else mk = textureLod(uBaseMask, vec2(p.x / uSize.x, 1.0 - p.y / uSize.y), 0.0);
    return gMatOf(mk, ang);
  }
  vec3 landColor(vec2 p) {
    vec2 q2 = (p - uRect2.xy) * uRect2.zw, q1 = (p - uRect1.xy) * uRect1.zw;
    if (uRect2.z > 0.0 && gIn(q2)) return textureLod(uLv2, vec2(q2.x, 1.0 - q2.y), 1.0).rgb;
    if (uRect1.z > 0.0 && gIn(q1)) return textureLod(uLv1, vec2(q1.x, 1.0 - q1.y), 1.0).rgb;
    return textureLod(uBase, vec2(p.x / uSize.x, 1.0 - p.y / uSize.y), 0.0).rgb;
  }
  /** 地面高程与坡度 (dy/dx, dy/dz)：粗网格的两个三角形（对角线与 relief.ts 一致） */
  vec3 landHeight(vec2 p) {
    vec2 g = clamp(p / uHgtGrid.z, vec2(0.0), uHgtGrid.xy - 1.001);
    ivec2 i = ivec2(g);
    vec2 f = g - vec2(i);
    float a = texelFetch(uHgt, i, 0).r, b = texelFetch(uHgt, i + ivec2(1, 0), 0).r;
    float c = texelFetch(uHgt, i + ivec2(0, 1), 0).r, d = texelFetch(uHgt, i + ivec2(1, 1), 0).r;
    float y = f.x + f.y <= 1.0 ? a + f.x * (b - a) + f.y * (c - a) : d + (1.0 - f.x) * (c - d) + (1.0 - f.y) * (b - d);
    return vec3(y, vec2(mix(b - a, d - c, f.y), mix(c - a, d - b, f.x)) / uHgtGrid.z);
  }
`

/**
 * position：x 为叶片横向（-1 ~ 1），y 为沿叶高的位置（0 ~ 1），z 为叶片在丛里的编号（归一）；
 * aTuft：丛在块里的位置（以块长计）、名次、随机数
 */
const VERT_BODY = /* glsl */ `
  vec3 transformed = vec3(0.0);
  vec3 grassN = vec3(0.0, 1.0, 0.0);
  vBlade = vec3(0.0);
  {
    // 各块把同一张网格转个方向、翻个面，看不出重复
    vec2 ph = hash22(aPatch + 7.0);
    vec2 u = aTuft.xy - 0.5;
    if (ph.x > 0.5) u = u.yx;
    if (fract(ph.x * 7.0) > 0.5) u.x = -u.x;
    if (ph.y > 0.5) u.y = -u.y;
    vec2 gp = (aPatch + 0.5 + u) * ${PATCH.toFixed(1)};
    vec2 rnd = hash22(gp * 13.7);
    float dCam = distance(vec3(gp.x, landHeight(gp).x, gp.y), uGrassCam) / uGrassK;
    float keep = min(1.0, pow(${FULL.toFixed(1)} / max(dCam, 1e-3), 1.25));
    // 名次在门槛附近的正在缩进地里；整层到尽头收尽
    float grow = clamp((keep * ${EDGE} - aTuft.z) / (keep * ${(EDGE - 1).toFixed(3)}), 0.0, 1.0) * (1.0 - smoothstep(${(RANGE * 0.6).toFixed(1)}, ${RANGE.toFixed(1)}, dCam));
    float ang;
    int cls = 0;
    if (grow > 0.0 && gp.x > 0.4 && gp.y > 0.4 && gp.x < uSize.x - 0.4 && gp.y < uSize.y - 0.4) cls = landMat(gp, ang);
    if (cls > 0 && cls != ${M.street} && cls != ${M.road} && cls != ${M.lane} && cls != ${M.path} && cls < ${M.plaza}) {
      vec2 big = gBig(gp), mid = gMid(gp);
      vec3 col = landColor(gp);
      // 一簇：三四十厘米一格，簇里的草朝向与高矮相近
      vec2 clump = hash22(floor(gp / 0.9 + (mid - 0.5) * 3.0) + 31.0);
      float tall = 0.0, wide = 0.012, splay = 0.55, tint = 1.0;
      vec3 tip = vec3(-1.0);
      float head = 0.0;
      float patchy = vnoise(gp * 0.13 + 41.0) * 0.65 + vnoise(gp * 0.5 + 5.0) * 0.35;
      vec2 du = vec2(cos(ang), sin(ang)), dn = vec2(-du.y, du.x);
      float ta = dot(gp, du), tn = dot(gp, dn);
      if (cls == ${M.wild}) {
        tall = mix(0.2, 0.74, smoothstep(0.34, 0.68, patchy)) * (0.7 + 0.6 * clump.x);
        col = gWildTone(col, big, mid);
        // 枯茎
        if (rnd.x > 0.8) { tip = mix(col, vec3(0.5, 0.4, 0.2), 0.6); tall *= 1.25; }
        // 挨着别的地类的边上（路边、田埂）草没人割，长得高
        float a2;
        int other = landMat(clamp(gp + (rnd - 0.5) * 3.0, vec2(0.5), uSize - 0.5), a2);
        if (other != cls) tall = max(tall, 0.34 + 0.3 * clump.y);
      } else if (cls == ${M.meadow}) {
        tall = (0.32 + 0.3 * patchy) * (0.75 + 0.5 * clump.x);
      } else if (cls == ${M.pasture}) {
        // 牧草啃得短，牲口不吃的草丛留着
        float left = smoothstep(0.62, 0.9, clump.y + (patchy - 0.5) * 0.9);
        tall = 0.13 + 0.12 * clump.x * patchy + 0.36 * left;
        tint = 1.0 - 0.18 * left;
      } else if (cls == ${M.orchard}) {
        tall = 0.16 + 0.2 * patchy * clump.x;
      } else if (cls == ${M.lawn}) {
        tall = 0.1;
        splay = 0.8;
      } else if (cls == ${M.cemetery}) {
        tall = 0.13 + 0.16 * clump.x * patchy;
      } else if (cls == ${M.yard}) {
        // 院地：与着色器里长草的角落同一片
        float g = smoothstep(0.4, 0.62, mid.y * 0.7 + vnoise2(gp * 1.1 + 5.0).y * 0.3);
        if (rnd.y < g * 0.8) tall = 0.1 + 0.32 * clump.x * clump.x;
        col *= vec3(0.66, 0.9, 0.56);
      } else if (cls == ${M.crop}) {
        // 大田：按底色认出翻耕过的（不长）、茬地（短茬）、青苗与将熟的
        float k = col.r / max(col.g, 1e-3);
        bool stub = k > 1.1 && col.b > col.r * 0.33;
        if (k < 1.42) {
          tall = stub ? 0.13 : k < 1.0 ? 0.36 : 0.62;
          splay = stub ? 0.12 : 0.24;
          tint = 1.12;
          if (!stub && k > 1.0) { head = 1.0; tip = col * vec3(1.35, 1.2, 0.95); }
          float t = tn / 1.15 + (vnoise(vec2(ta * 0.06, tn * 0.25)) - 0.5) * 0.7;
          // 行间留出沟：落在沟里的挪到行上
          float o = fract(t + 0.5) - 0.5;
          gp -= dn * (o * 0.72) * 1.15;
          tall *= 0.85 + 0.3 * vnoise(vec2(tn / 6.5, ta * 0.05));
        }
      } else if (cls == ${M.garden}) {
        // 菜畦：一棵棵宽叶的菜
        float t = tn / 1.5, o = fract(t) - 0.5;
        if (abs(o) > 0.12) {
          tall = 0.2 + 0.16 * hash12(vec2(floor(t), 3.0));
          vec2 c = vec2(floor(ta / 0.5) + 0.5, 0.0) * 0.5;
          gp += du * (c.x - ta) * 0.8;
          wide = 0.045;
          splay = 1.0;
          col = mix(vec3(0.1, 0.2, 0.05), vec3(0.2, 0.3, 0.08), hash12(vec2(floor(t), 9.0)));
        }
      } else if (cls == ${M.vineyard}) {
        if (rnd.y < 0.35) tall = 0.07 + 0.1 * clump.x;
        col = mix(col, vec3(0.16, 0.22, 0.08), 0.7);
      } else if (cls == ${M.paddy}) {
        // 秧苗：与着色器画的那一格格对齐（见 gSprig）
        vec2 c = floor(vec2(ta / 0.42, tn / 0.5));
        vec2 s = (c + 0.5 + (hash22(c) - 0.5) * 0.45) * vec2(0.42, 0.5);
        gp = du * s.x + dn * s.y;
        // 挪到格心后可能越过田埂
        float a2;
        tall = landMat(gp, a2) == cls ? 0.34 + 0.08 * clump.x : 0.0;
        splay = 0.42;
        col = mix(vec3(0.1, 0.23, 0.055), vec3(0.18, 0.32, 0.085), rnd.x);
      }
      bool grassy = cls == ${M.wild} || cls == ${M.meadow} || cls == ${M.pasture} || cls == ${M.orchard} || cls == ${M.lawn} || cls == ${M.cemetery};
      float under = textureLod(uFloor, gp / uSize, 0.0).r;
      if (grassy) {
        col *= gGrassTint(mid.x);
        // 林下照不到光：稀，近树脚处留几丛高的
        if (rnd.y < under * 0.6) tall *= 0.0;
        else tall *= 1.0 + 0.5 * smoothstep(0.6, 0.95, under);
        col = gFloorTone(col, under * 0.35);
        // 野花：一片片的，一片以一种颜色为主
        float bloom = smoothstep(0.56, 0.72, vnoise(gp * 0.075 + 77.0)) * (cls == ${M.meadow} ? 0.45 : cls == ${M.lawn} ? 0.05 : 0.16) + (cls == ${M.meadow} ? 0.06 : 0.006);
        if (fract(rnd.x * 17.3) < bloom * (1.0 - under)) {
          float kind = fract(vnoise(gp * 0.05 + 13.0) * 3.0 + rnd.y * 0.35);
          tip = kind < 0.35 ? vec3(0.78, 0.76, 0.68) : kind < 0.62 ? vec3(0.8, 0.58, 0.07) : kind < 0.8 ? vec3(0.45, 0.24, 0.55) : vec3(0.62, 0.1, 0.07);
          head = 2.0;
          tall = max(tall * 1.15, 0.2);
        }
      }
      col *= (0.88 + 0.24 * big.x) * tint;
      float shoreD = gShoreDist(textureLod(uShore, gp / uSize, 0.0).r);
      vec3 hs = landHeight(gp);
      float slope = length(hs.yz);
      // 岸线上、陡坡露岩处不长
      if (shoreD < 1.3 || slope > 0.75) tall = 0.0;
      // 远处的草矮得只剩一两个像素：稍稍拔高，草地仍有绒面
      tall *= 1.0 + 0.7 * smoothstep(20.0, 90.0, dCam);
      if (tall > 0.0) {
        // 一朵花占两片：一片是花头，一片是同一个方向的茎；穗只是梢上宽一点、换了颜色的叶
        float b = position.z;
        bool flower = head > 1.5 && b < 0.01, stem = head > 1.5 && b > 0.01 && b < 0.34;
        if (stem) b = 0.0;
        vec2 bh = hash22(vec2(b * 61.0, aTuft.w * 97.0) + rnd * 9.0);
        // 叶片：绕丛心一圈散开，稍偏向整簇倒伏的方向
        float a = (b + aTuft.w) * 6.2831853 + bh.x * 1.2;
        vec2 dir = normalize(vec2(cos(a), sin(a)) + (vec2(cos(clump.y * 6.28), sin(clump.y * 6.28))) * 0.45);
        float h = tall * (0.65 + 0.55 * bh.y) * grow;
        float t = position.y;
        bool mids = t > 0.4 && t < 0.9;
        bool crown = flower || stem || (head > 0.5 && head < 1.5 && b < 0.67);
        if (crown) {
          h *= 1.2;
          if (flower) t = mids ? 0.9 : 0.78 + 0.22 * t;
          else if (stem) t *= 0.86;
          else if (mids) t = 0.66;
        }
        float lean = splay * (crown ? 0.4 : 1.0);
        vec3 p = vec3(dir.x, 0.0, dir.y) * h * lean * (0.25 * t + 0.75 * t * t) + vec3(0.0, h * t * (1.0 - 0.22 * lean * t), 0.0);
        // 从丛心让开一点
        p.xz += dir * (0.02 + 0.05 * bh.x) * (splay + 0.2);
        // 宽：远处留下的少，相应变宽；再窄也不小于大半个像素
        float w = wide * (0.7 + 0.6 * bh.x) * (0.6 + tall) / sqrt(max(keep, 1e-3));
        w = min(max(w, dCam * 0.00055), crown ? 0.016 + 0.00025 * dCam : 0.16);
        vec3 view = normalize(uGrassCam - vec3(gp.x, hs.x, gp.y));
        // 叶面朝向镜头转过一半：侧对着看不至于只剩一条线
        vec2 side = normalize(mix(vec2(-dir.y, dir.x), vec2(-view.z, view.x) * (dot(vec2(-dir.y, dir.x), vec2(-view.z, view.x)) < 0.0 ? -1.0 : 1.0), 0.6) + 1e-4);
        float prof = crown ? (stem ? 0.35 : mids ? (flower ? 2.4 : 1.5) : 0.5) : 1.0;
        p.xz += side * position.x * w * prof;
        transformed = vec3(gp.x, hs.x - 0.03, gp.y) + p;
        grassN = normalize(vec3(-hs.y, 1.0, -hs.z) + vec3(dir.x, 0.0, dir.y) * 0.22 * t);
        // 草根压暗、草尖略亮；越远明暗差越小（与地面的平均色接上）
        float ao = mix(mix(0.55, 1.22, t), 1.0, smoothstep(40.0, 150.0, dCam) * 0.7);
        vec3 c = col * (0.86 + 0.28 * bh.x);
        if (tip.x >= 0.0 && !stem && (crown || head < 0.5)) c = mix(c, tip, flower ? 1.0 : t);
        vBlade = c * ao;
      }
    }
  }
`

/** 一块草丛的网格：各丛按名次排，只画前几成就是截短下标 */
function patchGeometry(coarse: boolean) {
  let s = 20231
  const rnd = () => ((s = (s * 16807) % 2147483647) & 0xfffff) / 1048576
  const V = coarse ? 3 : 5
  const BL = coarse ? BLADES - 2 : BLADES
  const pos = new Float32Array(TUFTS * BL * V * 3)
  const tuft = new Float32Array(TUFTS * BL * V * 4)
  const idx = new Uint32Array(TUFTS * BL * (coarse ? 3 : 9))
  const shape = coarse ? [[-1, 0], [1, 0], [0, 1]] : [[-1, 0], [1, 0], [-0.8, 0.55], [0.8, 0.55], [0, 1]]
  const tris = coarse ? [0, 1, 2] : [0, 1, 2, 2, 1, 3, 2, 3, 4]
  let v = 0
  let n = 0
  // 位置取低差异序列（R2）：任取前若干丛都铺得匀，再抖动一点
  for (let k = 0; k < TUFTS; k++) {
    const x = (0.5 + (k + 1) * 0.7548776662466927 + rnd() * 0.02) % 1
    const z = (0.5 + (k + 1) * 0.5698402909980532 + rnd() * 0.02) % 1
    const w = rnd()
    for (let b = 0; b < BL; b++) {
      const at = v
      for (const [sx, sy] of shape) {
        pos.set([sx, sy, b / BL], v * 3)
        tuft.set([x, z, (k + 0.5) / TUFTS, w], v * 4)
        v++
      }
      for (const t of tris) idx[n++] = at + t
    }
  }
  return { pos: new THREE.BufferAttribute(pos, 3), tuft: new THREE.BufferAttribute(tuft, 4), idx: new THREE.BufferAttribute(idx, 1), per: n / TUFTS }
}

interface Level {
  mesh: THREE.Mesh
  geo: THREE.InstancedBufferGeometry
  at: THREE.InstancedBufferAttribute
  n: number
}

export class GrassLayer {
  /** 挂进城市组（聚落米坐标） */
  readonly group = new THREE.Group()
  private mat: THREE.MeshStandardMaterial
  private levels: Level[]
  private own: Uniforms = { uGrassCam: { value: new THREE.Vector3(0, 1e6, 0) }, uGrassK: { value: 1 } }
  private H: (x: number, z: number) => number = () => 0
  private size = [0, 0]
  private tmp = { inv: new THREE.Matrix4(), m: new THREE.Matrix4(), cam: new THREE.Vector3(), frustum: new THREE.Frustum(), sphere: new THREE.Sphere() }

  constructor(private ground: TownGround) {
    const u: Uniforms = { ...ground.uniforms, ...this.own }
    this.mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, side: THREE.DoubleSide })
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u)
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
        .replace('#include <beginnormal_vertex>', `${VERT_BODY}\nvec3 objectNormal = grassN;`)
        .replace('#include <begin_vertex>', '')
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBlade;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vBlade;')
        // 法线取自地面：叶片的正反两面一样受光
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
    }
    this.mat.customProgramCacheKey = () => 'town-grass-1'
    painted(this.mat, ground.uniforms.uPaint)
    const fine = patchGeometry(false)
    const coarse = patchGeometry(true)
    this.levels = LEVELS.map((l) => {
      const base = l.coarse ? coarse : fine
      const geo = new THREE.InstancedBufferGeometry()
      geo.setAttribute('position', base.pos)
      // 法线由着色器给出；带上这个属性只为不被当成平面着色（那样没有 vNormal）
      geo.setAttribute('normal', base.pos)
      geo.setAttribute('aTuft', base.tuft)
      geo.setIndex(base.idx)
      // 门槛 × EDGE 以内的都可能露头（见着色器的 grow）
      geo.setDrawRange(0, Math.ceil(TUFTS * Math.min(1, density(l.from) * EDGE)) * base.per)
      const at = new THREE.InstancedBufferAttribute(new Float32Array(1024 * 2), 2)
      at.setUsage(THREE.DynamicDrawUsage)
      geo.setAttribute('aPatch', at)
      geo.instanceCount = 0
      const mesh = new THREE.Mesh(geo, this.mat)
      // 位置由着色器给出、块又是按视锥收集的
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      this.group.add(mesh)
      return { mesh, geo, at, n: 0 }
    })
  }

  /** 换一座城：图幅（米）与地面高程 */
  setTown(width: number, height: number, H: (x: number, z: number) => number) {
    this.size = [width, height]
    this.H = H
  }

  /** 每帧渲染前调用：收集视野里的块。px 为画面高度（像素），amount 为画质给的倍数（0 不画） */
  update(camera: THREE.PerspectiveCamera, px: number, amount: number) {
    const { inv, m, cam, frustum, sphere } = this.tmp
    camera.updateMatrixWorld()
    this.group.updateWorldMatrix(true, false)
    inv.copy(this.group.matrixWorld).invert()
    cam.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv)
    const focal = (px / 2) * camera.projectionMatrix.elements[5]
    const k = Math.min(1.6, Math.max(0.6, focal / 1600)) * Math.sqrt(amount)
    const R = RANGE * k
    const [W, D] = this.size
    const x = Math.min(W, Math.max(0, cam.x))
    const z = Math.min(D, Math.max(0, cam.z))
    const on = this.ground.real && k > 0 && W > 0 && Math.hypot(cam.x - x, cam.z - z) < R && cam.y - this.H(x, z) < R * 1.3
    this.group.visible = on
    // 地面着色器据此压暗草根（见 ground.ts）
    this.ground.uniforms.uGrassR.value = on ? R : 0
    if (!on) return
    ;(this.own.uGrassCam.value as THREE.Vector3).copy(cam)
    this.own.uGrassK.value = k
    m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.group.matrixWorld)
    frustum.setFromProjectionMatrix(m)
    for (const l of this.levels) l.n = 0
    const i0 = Math.max(0, Math.floor((cam.x - R) / PATCH))
    const i1 = Math.min(Math.ceil(W / PATCH) - 1, Math.floor((cam.x + R) / PATCH))
    const j0 = Math.max(0, Math.floor((cam.z - R) / PATCH))
    const j1 = Math.min(Math.ceil(D / PATCH) - 1, Math.floor((cam.z + R) / PATCH))
    sphere.radius = PATCH * 0.71 + 2
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const px = (i + 0.5) * PATCH
        const pz = (j + 0.5) * PATCH
        const dx = px - cam.x
        const dz = pz - cam.z
        if (dx * dx + dz * dz > R * R) continue
        sphere.center.set(px, this.H(px, pz), pz)
        const d = Math.max(0, sphere.center.distanceTo(cam) - sphere.radius) / k
        if (d > RANGE || !frustum.intersectsSphere(sphere)) continue
        let q = LEVELS.length - 1
        while (q && d < LEVELS[q].from) q--
        const l = this.levels[q]
        if (l.n >= l.at.count) this.widen(l)
        l.at.setXY(l.n++, i, j)
      }
    for (const l of this.levels) {
      l.geo.instanceCount = l.n
      l.mesh.visible = l.n > 0
      if (!l.n) continue
      l.at.clearUpdateRanges()
      l.at.addUpdateRange(0, l.n * 2)
      l.at.needsUpdate = true
    }
  }

  /** 块数超过缓冲：加倍（换新的属性，旧的随几何释放） */
  private widen(l: Level) {
    const at = new THREE.InstancedBufferAttribute(new Float32Array(l.at.array.length * 2), 2)
    at.setUsage(THREE.DynamicDrawUsage)
    ;(at.array as Float32Array).set(l.at.array as Float32Array)
    l.geo.dispose()
    l.geo.setAttribute('aPatch', at)
    l.at = at
  }

  dispose() {
    for (const l of this.levels) l.geo.dispose()
    this.mat.dispose()
    this.group.clear()
  }
}
