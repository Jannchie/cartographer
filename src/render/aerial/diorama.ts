import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { COVE_GLSL, NOISE_GLSL } from './glsl'
import { createSky } from './sky'
import { GBUFFER_KEEP, GBUFFER_PARS } from './gbuffer'
import { SURFACE, surfaced } from './surfaceMaps'
import { cjkFont, lang } from '../../i18n'
import { smoothstep } from '../../gen/util'
import type { Daylight } from './daylight'

/**
 * 沙盘作为一件摆在桌上的实物：
 * - 四周剖面：褶皱的沉积岩层（随地表抬升上拱）、表土与草皮、海床沉积、底部结晶基底
 * - 海水剖面：随深度吸收变暗，近水面有焦散光纹与水面亮线
 * - 胡桃木底座（清漆）+ 黄铜包边 + 刻字铭牌
 * - 亚麻桌面（聚光灯一样的光池，向外融进展厅的地面）+ 自下而上打光的弧形背景墙
 */

const srgb = (hex: string) => new THREE.Color(hex)

/** 展厅背景墙的顶部与地面（线性色）：白天是暖灰，入夜是深藏青（终合成会再提亮曝光） */
const WALL_TOP_DAY = new THREE.Color().setRGB(0.02, 0.0195, 0.0195)
const WALL_TOP_NIGHT = new THREE.Color().setRGB(0.0016, 0.0024, 0.0065)
const FLOOR_DAY = new THREE.Color().setRGB(0.03, 0.0265, 0.023)
const WHITE = new THREE.Color(1, 1, 1)
const FLOOR_NIGHT = new THREE.Color().setRGB(0.0022, 0.0028, 0.0055)
/** 背景墙亮带向上衰减的尺度（仰角的正弦） */
const COVE_FALL = 0.22

/** 底座一带的细部贴图：每个世界单位平铺几次 */
const GRAIN = 0.55

/**
 * onBeforeCompile 的公共部分：顶点着色器传出世界坐标 vWp，片元着色器带上噪声函数，
 * 再用 color 替换掉 color_fragment（程序化的反照率）。
 */
function shadeByWorldPos(
  sh: THREE.WebGLProgramParametersWithUniforms,
  o: { vertDecl?: string; vertBody?: string; fragDecl?: string; color: string },
) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vWp;\n${o.vertDecl ?? ''}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;\n${o.vertBody ?? ''}`)
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vWp;\n${o.fragDecl ?? ''}\n${NOISE_GLSL}`)
    .replace('#include <color_fragment>', o.color)
}

/** 岩层剖面材质：几何带 aTop（该列地表高度） */
function createStrataMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, side: THREE.DoubleSide })
  const uniforms = {
    uBase: { value: -4 },
    uPal: {
      value: ['#c8b491', '#8f8a82', '#b39a72', '#d6cdb8', '#9a8672', '#a5826c', '#aea593', '#7d756b'].map(srgb),
    },
  }
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    shadeByWorldPos(sh, {
      vertDecl: 'attribute float aTop;\nvarying float vTop;',
      vertBody: 'vTop = aTop;',
      fragDecl: 'varying float vTop;\nuniform float uBase;\nuniform vec3 uPal[8];',
      color: /* glsl */ `
        {
          // 沿剖面方向的坐标（每一面只有 x 或 z 在变）
          float s = vWp.x + vWp.z;
          float below = vTop - vWp.y;
          // 地层随地表抬升上拱（山下是背斜），再叠一点起伏与断续
          float warp = max(vTop, -0.5) * 0.42 + sin(s * 0.11) * 0.18 + (fbm3(vec2(s * 0.15, vWp.y * 0.6)) - 0.5) * 0.35;
          float lc = (vWp.y - warp) * 2.3;
          float id = floor(lc);
          float f = fract(lc);
          // 层厚不一：每层内部再按哈希切成一厚一薄
          float split = 0.35 + 0.4 * hash12(vec2(id, 3.1));
          float sub = f < split ? 0.0 : 1.0;
          vec3 c = uPal[int(mod(floor(hash12(vec2(id, sub + 7.0)) * 8.0), 8.0))];
          // 层内细纹与颗粒
          float grain = vnoise(vec2(s * 9.0, vWp.y * 38.0));
          c *= 0.86 + 0.2 * grain + 0.08 * sin(f * 40.0 + fbm3(vec2(s * 2.0, id)) * 6.0);
          // 层理面：细暗线
          float edge = min(abs(f - split), min(f, 1.0 - f));
          c *= mix(0.62, 1.0, smoothstep(0.0, 0.035, edge));
          // 结晶基底：底部四分之一换成带斑点的深色花岗岩
          float bdepth = vWp.y - uBase;
          float basement = 1.0 - smoothstep(0.55, 0.85, bdepth + (fbm3(vec2(s * 0.4, 1.7)) - 0.5) * 0.6);
          // 晶粒：两种大小、边缘不规则的浅色长石与暗色云母；远看比像素还细时退成平均色
          vec2 gq = vec2(s, vWp.y) * 22.0;
          float gfine = 1.0 - smoothstep(0.35, 1.2, length(fwidth(gq)));
          float feld = smoothstep(0.6, 0.68, vnoise(gq) * 0.65 + vnoise(gq * 2.7 + 9.0) * 0.35);
          float mica = smoothstep(0.62, 0.7, vnoise(gq * 1.6 + 31.0) * 0.6 + vnoise(gq * 4.1 + 5.0) * 0.4);
          vec3 granite = vec3(0.12, 0.115, 0.11) * mix(0.92, 0.82 + 0.6 * feld - 0.35 * mica, gfine);
          c = mix(c, granite, basement);
          // 陆地：草皮 → 腐殖质表土 → 渐变到母岩
          float soil = 0.07 + 0.05 * fbm3(vec2(s * 0.8, 2.3));
          vec3 humus = vec3(0.13, 0.085, 0.05) * (0.8 + 0.4 * grain);
          vec3 land = mix(humus, c, smoothstep(soil * 0.7, soil * 1.4, below));
          float turf = 0.012 + 0.012 * vnoise(vec2(s * 14.0, 0.5));
          land = mix(vec3(0.16, 0.24, 0.07) * (0.8 + 0.4 * grain), land, smoothstep(turf, turf + 0.006, below));
          // 海床：一层灰黄的泥沙，离岸越远积得越厚（贴岸只是薄薄一层）
          float sed = (0.1 + 0.05 * fbm3(vec2(s * 0.6, 4.1))) * mix(0.3, 1.0, smoothstep(0.0, 0.3, -vTop));
          vec3 bed = mix(vec3(0.36, 0.32, 0.24) * (0.85 + 0.3 * grain), c, smoothstep(sed, sed * 1.5, below));
          // 海陆之间按该列地表的高度过渡：一刀切时岸线上是一道竖直的色块边界
          diffuseColor.rgb = mix(bed, land, smoothstep(-0.06, 0.012, vTop));
        }`,
    })
  }
  mat.customProgramCacheKey = () => 'strata-2'
  surfaced(mat, { layer: SURFACE.rock, scale: GRAIN * 1.4, amount: '0.6' })
  return { mat, uniforms }
}

/** 海水剖面：几何带 aTop（海床高度，负值） */
function createSeaSectionMaterial() {
  const uniforms = {
    uTime: { value: 0 },
    uLight: { value: 1 },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
  }
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aTop;
      varying float vTop;
      varying vec3 vWp;
      void main() {
        vTop = aTop;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWp = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GBUFFER_PARS}
      uniform float uTime;
      uniform float uLight;
      uniform vec3 uSunColor;
      varying float vTop;
      varying vec3 vWp;
      ${NOISE_GLSL}
      float caustic(vec2 uv, float time) {
        vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
        vec2 i = p;
        float c = 1.0;
        for (int n = 0; n < 4; n++) {
          float t = time * (1.0 - 3.5 / float(n + 1));
          i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
          c += 1.0 / length(vec2(p.x / (sin(i.x + t) / 0.005), p.y / (cos(i.y + t) / 0.005)));
        }
        c /= 4.0;
        c = 1.17 - pow(c, 1.4);
        return pow(abs(c), 8.0);
      }
      void main() {
        float d = max(0.0, -vWp.y);
        float s = vWp.x + vWp.z;
        // 吸收：浅处青绿，深处墨蓝
        vec3 shallow = vec3(0.045, 0.26, 0.3);
        vec3 deep = vec3(0.004, 0.025, 0.07);
        vec3 c = mix(deep, shallow, exp(-d * 1.1));
        // 焦散：迭代扭曲出的网状亮线（越深越淡）
        float caus = caustic(vec2(s, vWp.y * 1.6) * 0.55, uTime * 0.35) * exp(-d * 1.6);
        // 光束：自水面斜射下来的淡淡光柱
        float shaft = pow(vnoise(vec2(s * 0.9 + vWp.y * 0.35 + uTime * 0.03, 0.5)), 3.0) * exp(-d * 0.9) * 0.35;
        c += uSunColor * (caus * 0.28 + shaft * 0.1);
        // 靠海床处浑浊一些
        c = mix(c, vec3(0.1, 0.13, 0.12), (1.0 - smoothstep(0.0, 0.25, vWp.y - vTop)) * 0.5);
        c *= uLight;
        // 水面：一条亮线（弯月面）
        float top = smoothstep(0.03, 0.0, d);
        c = mix(c, vec3(0.75, 0.9, 0.95) * uLight, top * 0.8);
        float a = mix(0.72, 0.93, 1.0 - exp(-d * 1.5));
        gl_FragColor = vec4(c * a, a);
        ${GBUFFER_KEEP}
      }
    `,
    // 预乘：与后期管线一致
    premultipliedAlpha: true,
  })
  return { mat, uniforms }
}

/** 胡桃木：四根木条四角斜接，木纹顺着各边走，清漆面（环境图由 Diorama.envLit 接上）。PW、PD 为底座的长宽 */
function walnutMaterial(PW: number, PD: number) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    // 漆面的高光要收着：太亮时斜照的日光把深色木纹洗成一片灰
    roughness: 0.62,
    specularIntensity: 0.5,
    clearcoat: 0.16,
    clearcoatRoughness: 0.3,
  })
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uPlinth = { value: new THREE.Vector2(PW / 2, PD / 2) }
    shadeByWorldPos(sh, {
      fragDecl: 'uniform vec2 uPlinth;',
      color: /* glsl */ `
        {
          // 离哪条边近就属于哪根木条；短边那两根的木纹转过来沿 z 走（错开一段，免得四根长得一样）
          vec2 toEdge = uPlinth - abs(vWp.xz);
          float miter = toEdge.x - toEdge.y;
          vec3 q = miter < 0.0 ? vec3(vWp.z + 37.0 * sign(vWp.x), vWp.y, vWp.x) : vec3(vWp.x, vWp.y, vWp.z);
          // 年轮：到一条沿木条延伸的"树心"的距离，被低频噪声扭曲
          vec2 r = vec2(q.z, q.y) * 4.5;
          float w = fbm3(vec2(q.x * 0.03, q.z * 0.2)) * 2.2 + fbm3(vec2(q.x * 0.5, q.y * 3.0)) * 0.6;
          float ring = fract(length(r + vec2(0.0, 30.0)) + w);
          float band = smoothstep(0.0, 0.18, ring) * (1.0 - smoothstep(0.55, 1.0, ring));
          // 木射线与导管：细长的亮暗纹
          float pore = vnoise(vec2(q.x * 3.0, (q.z + q.y) * 90.0));
          vec3 dark = vec3(0.022, 0.011, 0.0055);
          vec3 light = vec3(0.07, 0.036, 0.017);
          vec3 c = mix(dark, light, band * 0.75 + 0.25 * fbm3(vec2(q.x * 0.3, q.z * 4.0)));
          c *= 0.85 + 0.25 * pore;
          // 斜接缝
          float aa = fwidth(miter) + 1e-4;
          c *= 1.0 - 0.45 * (1.0 - smoothstep(0.012, 0.012 + aa, abs(miter))) * min(1.0, 0.03 / aa);
          diffuseColor.rgb = c;
        }`,
    })
  }
  mat.customProgramCacheKey = () => 'walnut-3'
  surfaced(mat, { layer: SURFACE.wood, scale: GRAIN, amount: '0.35' })
  return mat
}

/** 弧形背景墙与展厅地面的参数（桌面材质与背景穹顶共用，桌面边缘处两者相接） */
interface CoveUniforms {
  uFloor: { value: THREE.Color }
  uCoveH: { value: THREE.Color }
  uCoveTop: { value: THREE.Color }
  uCoveFall: { value: number }
  /** 墙上太阳方位的那团暖光：方向与颜色 */
  uCoveSun: { value: THREE.Vector3 }
  uCoveSunColor: { value: THREE.Color }
}

/** 桌面：亚麻，光池外融进展厅地面的颜色；掠射角上映出背景墙的亮带（远处与背景接上，没有一道黑边） */
function tableMaterial(radius: number, cove: CoveUniforms) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 })
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uR = { value: radius }
    Object.assign(sh.uniforms, cove)
    shadeByWorldPos(sh, {
      fragDecl: 'uniform float uR;\nuniform vec3 uCoveH;\nuniform vec3 uCoveTop;\nuniform vec3 uFloor;\nuniform float uCoveFall;\nuniform vec3 uCoveSun;\nuniform vec3 uCoveSunColor;\nfloat gFall;' + COVE_GLSL,
      color: /* glsl */ `
        {
          // 亚麻织纹：经纬两向的细密起伏 + 粗细不匀的纱线
          vec2 p = vWp.xz * 7.0;
          float warp = 0.5 + 0.5 * sin(p.x * 6.2832) * (0.7 + 0.3 * vnoise(vec2(p.x * 0.3, p.y * 0.02)));
          float weft = 0.5 + 0.5 * sin(p.y * 6.2832) * (0.7 + 0.3 * vnoise(vec2(p.x * 0.02, p.y * 0.3)));
          float weave = mix(warp, weft, step(0.5, fract((floor(p.x) + floor(p.y)) * 0.5)));
          vec3 c = vec3(0.074, 0.066, 0.057) * (0.92 + 0.12 * weave) * (0.85 + 0.3 * fbm3(vWp.xz * 0.08)) * (0.94 + 0.12 * vnoise(vWp.xz * 3.1));
          // 光池：离沙盘越远越暗（连同高光一起压，掠射角的菲涅耳反光不会把远处桌面照亮）
          float r = length(vWp.xz) / uR;
          gFall = exp(-r * r * 0.9);
          diffuseColor.rgb = c;
        }`,
    })
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `// 展厅的漫射光：沙盘的影子里也留着一点底色，不是一块死黑
      outgoingLight = mix(uFloor, outgoingLight + uFloor * 0.35, gFall);
      // 视线与桌面夹角的正弦；反射方向的仰角与它相同，背景墙在那个仰角上的亮度乘菲涅耳反射率
      float ce = clamp(normalize(cameraPosition - vWp).y, 0.0, 1.0);
      vec3 cv = normalize(vWp - cameraPosition);
      vec3 wall = coveWall(cv, ce, uCoveTop, uCoveH, uCoveFall, uCoveSun, uCoveSunColor);
      outgoingLight += wall * (0.04 + 0.96 * pow(1.0 - ce, 5.0));
      #include <opaque_fragment>`,
    )
  }
  mat.customProgramCacheKey = () => 'table-3'
  surfaced(mat, { layer: SURFACE.plaster, scale: GRAIN, amount: '0.2' })
  return mat
}

/** 铭牌：黄铜底、刻字 */
function nameplateTexture(title: string, sub: string) {
  const W = 1536
  const H = 176
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const g = cv.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, 0, H)
  grad.addColorStop(0, '#d8b670')
  grad.addColorStop(0.5, '#b8924c')
  grad.addColorStop(1, '#9c783a')
  g.fillStyle = grad
  g.fillRect(0, 0, W, H)
  // 拉丝
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,240,200' : '80,55,20'},${Math.random() * 0.06})`
    g.fillRect(0, Math.random() * H, W, 1)
  }
  // 刻线边框
  g.strokeStyle = 'rgba(60,40,12,0.8)'
  g.lineWidth = 3
  g.strokeRect(14, 14, W - 28, H - 28)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const engrave = (text: string, font: string, y: number, spacing: number) => {
    g.font = font
    ;(g as unknown as { letterSpacing: string }).letterSpacing = `${spacing}px`
    // 刻痕：下沿一道亮边，字本身是暗的
    g.fillStyle = 'rgba(255,236,190,0.55)'
    g.fillText(text, W / 2, y + 2)
    g.fillStyle = '#241503'
    g.fillText(text, W / 2, y)
  }
  engrave(title.toUpperCase(), `700 92px "Cormorant Garamond", ${cjkFont(lang)}`, H / 2 - 18, 22)
  engrave(sub, `600 40px "Cormorant Garamond", ${cjkFont(lang)}`, H / 2 + 52, 7)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return { tex, aspect: W / H }
}

export interface DioramaOptions {
  SX: number
  SZ: number
  title: string
  subtitle: string
}

/**
 * 底座 + 包边 + 铭牌 + 桌面 + 背景，以及四周剖面的材质。
 * build() 随世界重建；垂直夸张只改变岩层底面高度，setBase() 整体平移即可。
 */
export class Diorama {
  readonly group = new THREE.Group()
  /** 展台（桌面、接触阴影、背景）：关掉时沙盘浮在页面上 */
  readonly stage = new THREE.Group()
  readonly strata = createStrataMaterial()
  readonly seaSection = createSeaSectionMaterial()
  /** 随世界重建的部分（原点在岩层底面） */
  private content = new THREE.Group()
  private stageContent = new THREE.Group()
  /** 展厅的环境图（渲染目标）：底座的清漆、黄铜包边与铭牌映着它 */
  private env: THREE.WebGLRenderTarget
  private pmrem: THREE.PMREMGenerator
  /** 映着环境图的材质与各自白天的反射强度 */
  private lit: { mat: THREE.MeshPhysicalMaterial; k: number }[] = []
  /** 展厅的亮度（正午为 1）：环境反射跟着它走，入夜后底座不会还像白天一样亮 */
  private room = 1
  private sky = createSky()
  private cove: CoveUniforms = {
    uFloor: { value: FLOOR_DAY.clone() },
    uCoveH: { value: new THREE.Color(0, 0, 0) },
    uCoveTop: { value: WALL_TOP_DAY.clone() },
    uCoveFall: { value: COVE_FALL },
    uCoveSun: { value: new THREE.Vector3(0, 1, 0) },
    uCoveSunColor: { value: new THREE.Color(0, 0, 0) },
  }

  constructor(renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer)
    this.env = this.pmrem.fromScene(new RoomEnvironment(), 0.04)
    // 背景穹顶与桌面共用同一组颜色
    const u = this.sky.mat.uniforms
    u.uHorizon = this.cove.uCoveH
    u.uTop = this.cove.uCoveTop
    u.uCove = this.cove.uCoveFall
    u.uFloor = this.cove.uFloor
    u.uSun = this.cove.uCoveSun
    u.uSunColor = this.cove.uCoveSunColor
    this.stage.add(this.sky.mesh, this.stageContent)
    this.group.add(this.content, this.stage)
  }

  /**
   * 按时刻铺开展台的光照：海水剖面（自发光的着色器）跟着太阳变；背景是一面自下而上打光的弧形墙——
   * 贴地一条亮带（取天色，去掉大半饱和度），向上暗下去；桌面在掠射角上映出这条亮带。
   * 日出日落时太阳方位上一团暖光，入夜变成深藏青的星空（带月亮）。任何机位的背景都有明暗，不会是一片死黑。
   * backdrop：白天的背景改用室外的天空（'sky'，与照亮场景的环境图同色），或这种纸色（手绘的画风）；日出日落随天色变暖，入夜仍是夜空
   */
  setDaylight(dl: Daylight, backdrop?: THREE.Color | 'sky') {
    this.seaSection.uniforms.uLight.value = dl.light
    this.seaSection.uniforms.uSunColor.value.copy(dl.keyColor).multiplyScalar(dl.moonKey ? 0.25 * dl.moonUp : dl.sunFade)
    const u = this.sky.mat.uniforms
    const h = this.cove.uCoveH.value.copy(dl.skyHorizon)
    const l = 0.2126 * h.r + 0.7152 * h.g + 0.0722 * h.b
    // 去饱和后略偏暖：展厅的墙，不是天空
    h.lerp(this.tmp.setRGB(l * 1.05, l, l * 0.94), 0.72).multiplyScalar(0.26)
    h.setRGB(Math.max(h.r, 0.0032), Math.max(h.g, 0.0042), Math.max(h.b, 0.0095))
    this.cove.uCoveTop.value.copy(WALL_TOP_DAY).lerp(WALL_TOP_NIGHT, dl.night)
    this.cove.uFloor.value.copy(FLOOR_DAY).lerp(FLOOR_NIGHT, dl.night)
    const day = (1 - dl.night) ** 2
    if (backdrop === 'sky') {
      // 天空的亮度随照度收，再除掉终合成的曝光补偿；地面往地平线的雾色里隐去，沙盘边上没有一道硬边
      const k = (1.15 * dl.light) / dl.exposure
      h.lerp(this.tmp.copy(dl.skyHorizon).multiplyScalar(k), day)
      this.cove.uCoveTop.value.lerp(this.tmp.copy(dl.skyTop).multiplyScalar(k * 1.3), day)
      this.cove.uFloor.value.lerp(this.tmp.copy(dl.skyHorizon).lerp(WHITE, 0.25).multiplyScalar(k * 0.55), day)
    } else if (backdrop) {
      const low = 1 - smoothstep(2, 24, dl.sunEl)
      const m = Math.max(dl.skyHorizon.r, dl.skyHorizon.g, dl.skyHorizon.b)
      // 纸色乘上天色的色相；按亮度收，再除掉终合成的曝光补偿
      const p = this.tmp.copy(dl.skyHorizon).multiplyScalar(1 / m).lerp(WHITE, 1 - 0.7 * low).multiply(backdrop).multiplyScalar(dl.light / dl.exposure)
      h.lerp(p, day)
      // 天顶比地平线暗，桌面在天顶之上再暗一层
      this.cove.uCoveTop.value.lerp(p.multiplyScalar(0.82), day)
      this.cove.uFloor.value.lerp(p.multiplyScalar(0.72), day)
    }
    u.uSun.value.copy(dl.sunDir)
    u.uSunColor.value.copy(dl.keyColor).multiplyScalar(dl.moonKey ? 0 : dl.sunFade * (1 - Math.min(1, Math.max(0, dl.sunEl / 20))) * 0.22)
    u.uStars.value = dl.stars
    u.uMoon.value.copy(dl.moonDir)
    u.uMoonK.value = dl.moonUp * dl.night
    // 环境图是恒定的白天展厅：反射强度按展厅此刻的亮度收，再除掉终合成的曝光补偿（夜里提亮的是画面，不是这间屋子）
    this.room = dl.light / dl.exposure
    for (const l of this.lit) l.mat.envMapIntensity = l.k * this.room
  }

  /**
   * 上下文恢复之后：环境图是画出来的，内容没了，重新生成并换给用到它的材质。
   * 旧的那张不必 dispose：显存里的对象已经随旧上下文一起没了，再去删只会让浏览器报"对象不属于这个上下文"
   */
  restore() {
    this.env = this.pmrem.fromScene(new RoomEnvironment(), 0.04)
    for (const l of this.lit) l.mat.envMap = this.env.texture
  }
  private tmp = new THREE.Color()

  set time(t: number) {
    this.seaSection.uniforms.uTime.value = t
    this.sky.mat.uniforms.uTime.value = t
  }

  /** 桌面的高度（世界坐标；底座高 2.4、包边 0.14，见 build） */
  get tableY() {
    return this.content.position.y - 2.54
  }

  /** 岩层剖面底面高度（随垂直夸张变化） */
  setBase(base: number) {
    this.strata.uniforms.uBase.value = base
    this.content.position.y = base
    this.stageContent.position.y = base
  }

  private clearContent() {
    for (const g of [this.content, this.stageContent]) {
      g.traverse((c) => {
        const m = c as THREE.Mesh
        if (!m.isMesh) return
        m.geometry.dispose()
        const mat = m.material as THREE.MeshStandardMaterial
        mat.map?.dispose()
        mat.alphaMap?.dispose()
        mat.dispose()
      })
      g.clear()
    }
    this.lit.length = 0
  }

  /** 登记一块映着环境图的材质：k 是它白天的反射强度 */
  private envLit<T extends THREE.MeshPhysicalMaterial>(mat: T, k: number): T {
    mat.envMap = this.env.texture
    mat.envMapIntensity = k * this.room
    this.lit.push({ mat, k })
    return mat
  }

  build(o: DioramaOptions) {
    this.clearContent()
    const { SX, SZ } = o
    const m = 1.3
    const hP = 2.4
    const trim = 0.14
    const PW = SX + m * 2
    const PD = SZ + m * 2

    // 胡桃木底座：顶面略低于岩层底，露出一圈木沿
    const plinth = new THREE.Mesh(new RoundedBoxGeometry(PW, hP, PD, 4, 0.22), this.envLit(walnutMaterial(PW, PD), 0.25))
    plinth.position.y = -trim - hP / 2
    // 黄铜包边：夹在岩层与木座之间
    const band = new THREE.Mesh(
      new RoundedBoxGeometry(SX + 0.36, trim, SZ + 0.36, 2, 0.05),
      this.envLit(surfaced(new THREE.MeshPhysicalMaterial({ color: '#c9a25a', metalness: 1, roughness: 0.28 }), { layer: SURFACE.metal, scale: GRAIN * 2, amount: '0.5' }), 1.1),
    )
    band.position.y = -trim / 2
    for (const x of [plinth, band]) x.castShadow = x.receiveShadow = true

    // 铭牌：钉在朝向默认镜头的一面
    const { tex, aspect } = nameplateTexture(o.title, o.subtitle)
    const ph = hP * 0.5
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(ph * aspect, ph),
      this.envLit(surfaced(new THREE.MeshPhysicalMaterial({ map: tex, metalness: 0.5, roughness: 0.42 }), { layer: SURFACE.metal, scale: GRAIN * 2, amount: '0.4' }), 0.6),
    )
    plate.position.set(0, plinth.position.y, PD / 2 + 0.012)
    plate.receiveShadow = true
    this.content.add(plinth, band, plate)

    // 桌面与接触阴影：桌面只铺到光池暗透的地方，再往外是展厅背景
    const tableY = -trim - hP
    const R = Math.max(PW, PD) * 1.05
    const table = new THREE.Mesh(new THREE.PlaneGeometry(R * 8, R * 8).rotateX(-Math.PI / 2), tableMaterial(R, this.cove))
    table.position.y = tableY
    table.receiveShadow = true
    const ao = new THREE.Mesh(
      new THREE.PlaneGeometry(PW + 8, PD + 8).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, alphaMap: contactTexture(PW, PD) }),
    )
    ao.position.y = tableY + 0.01
    ao.renderOrder = 1
    this.stageContent.add(table, ao)
  }

  dispose() {
    this.clearContent()
    this.strata.mat.dispose()
    this.seaSection.mat.dispose()
    this.sky.mat.dispose()
    this.sky.mesh.geometry.dispose()
    this.env.dispose()
    this.pmrem.dispose()
  }
}

/** 底座下的接触阴影：圆角矩形的柔和暗影 */
function contactTexture(PW: number, PD: number) {
  const S = 256
  const cv = document.createElement('canvas')
  cv.width = S
  cv.height = S
  const g = cv.getContext('2d')!
  const img = g.createImageData(S, S)
  const hx = PW / 2
  const hz = PD / 2
  const ex = hx + 4
  const ez = hz + 4
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const px = ((x + 0.5) / S - 0.5) * 2 * ex
      const pz = ((y + 0.5) / S - 0.5) * 2 * ez
      // 到底座矩形的距离（内部为负）
      const dx = Math.abs(px) - hx
      const dz = Math.abs(pz) - hz
      const out = Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0)
      const a = out < 0 ? 0.85 : 0.85 * Math.exp(-out * 1.1)
      const i = (y * S + x) * 4
      const v = Math.round(a * 255)
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v
      img.data[i + 3] = 255
    }
  }
  g.putImageData(img, 0, 0)
  return new THREE.CanvasTexture(cv)
}
