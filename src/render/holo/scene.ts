import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { isSettlement, reliefKm, type AdminBorder, type World } from '../../gen/types'
import { hashString } from '../../gen/rng'
import { smoothstep } from '../../gen/util'
import { watchContext } from '../aerial/stage'
import { latitudeOf } from '../../gen/climate'
import { regionProjection } from '../../gen/earth/region'
import { lonScale } from '../atlas/furniture'
import { cjkFont, lang, placeName, worldTitle } from '../../i18n'
import { holoFields, type HoloFields } from './fields'
import { createFloorMaterial, createTerrainMaterial, FinishShader } from './materials'
import { BOOT, BOOT_LEN, bootClock, bootFlicker, bootMaterial, bootTimes, FLOOR_FULL, neonFlicker, perimeterFrac, timesOf } from './boot'
import { canvasTexture, disposeGroup, flatLabel, textMaterial, textTexture, type LabelStyle } from './labels'
import { annotation, groundMark, revealAnnotation, segments } from './annotations'
import { HoloHud } from './hud'
import { holoPalette, type HoloPalette } from './palettes'

/** 路网动画的样式：底层颜色、线宽与不透明度，白热色与冷却时长（年），焊头星芒的颜色与大小（场景单位） */
export interface RoadStyle {
  color: string
  width: number
  opacity: number
  hot: string
  hotWidth: number
  cool: number
  spark: string
  sparkSize: number
  /** 建成路段的微光：加色混合的宽线（线宽为底层的倍数）与它的不透明度，0 为不加 */
  halo: number
  haloWidth: number
}

/**
 * 三维标注（setMarks）：ground 为贴在地形表面的文字（纸面标注）；stand 为直立标注——地面上一个简洁的几何轮廓
 * （shape：square 方形、triangle 三角、circle 圆，大小 shapeSize），一根细竖线升到 height，顶上转向镜头的标题与一行小字
 */
export interface MarkSpec {
  id: string
  kind: 'ground' | 'stand'
  title: string
  sub?: string
  /** 标题与竖线、轮廓的颜色 */
  color: string
  /** 标题的字高（场景单位） */
  size: number
  height?: number
  shape?: 'square' | 'triangle' | 'circle'
  shapeSize?: number
}

/** 路径（setPaths）：地图格坐标的折线；ground 贴着地形，air / naval 拱离地面（拱高为两端距离的 lift 倍） */
export interface PathSpec {
  id: string
  pts: number[]
  color: string
  kind: 'ground' | 'air' | 'naval'
  /** 头部画不画 V 形箭头与亮点（缺省画；部队走过的轨迹不画） */
  head?: boolean
  /** 亮度倍数（缺省 1；轨迹画得淡一些） */
  opacity?: number
}

/**
 * 三维标注的文字贴图：标题（加宽字距的粗体）与下面一行等宽小字，白字带一圈白色光晕（不用深色描边）；
 * 字高按 spec.size 换算成场景单位。贴地标注用细体、半透明，像印在纸面上
 */
function markTexture(spec: MarkSpec) {
  const PX = 160
  const sub = spec.sub ?? ''
  const cv = document.createElement('canvas')
  const g = cv.getContext('2d')!
  const fam = `"Archivo", ${cjkFont(lang, true)}`
  const titleFont = spec.kind === 'ground' ? `300 ${PX}px ${fam}` : `600 ${PX}px ${fam}`
  const subPx = PX * 0.32
  const subFont = `400 ${subPx}px "Berkeley Mono", monospace`
  g.font = titleFont
  g.letterSpacing = `${PX * 0.12}px`
  const tw = g.measureText(spec.title).width
  g.font = subFont
  g.letterSpacing = `${subPx * 0.25}px`
  const sw = g.measureText(sub).width
  const W = Math.ceil(Math.max(tw, sw) + PX * 0.5)
  const H = Math.ceil(PX * 1.3 + (sub ? subPx * 1.6 : 0))
  cv.width = W
  cv.height = H
  g.textBaseline = 'alphabetic'
  g.font = titleFont
  g.letterSpacing = `${PX * 0.12}px`
  g.shadowColor = 'rgba(255, 255, 255, 0.55)'
  g.shadowBlur = PX * 0.18
  g.fillStyle = spec.kind === 'ground' ? 'rgba(236, 242, 250, 0.75)' : '#ffffff'
  g.fillText(spec.title, PX * 0.2, PX * 1.0)
  g.shadowBlur = PX * 0.08
  if (sub) {
    g.font = subFont
    g.letterSpacing = `${subPx * 0.25}px`
    g.fillStyle = spec.kind === 'ground' ? 'rgba(210, 225, 240, 0.5)' : spec.color
    g.fillText(sub, PX * 0.22, PX * 1.25 + subPx * 1.1)
  }
  const k = spec.size / PX
  return { tex: canvasTexture(cv), w: W * k, h: H * k }
}

export interface HoloOptions {
  /** 配色方案（见 palettes.ts） */
  palette: string
  /** 垂直夸张 */
  exaggeration: number
  labels: boolean
  /** 屏幕四周的读数界面 */
  hud: boolean
  /** 线框盒立面的高度（最高峰处，场景单位） */
  sectionHeight: number
}

const SX = 100
/** 陆块整体抬起的高度 */
const LIFT = 0.32
/** 图框离地图边缘的距离 */
const MARGIN = 2.2
/** 线框盒顶面高出立面最高峰的距离 */
const SECTION_PAD = 1.5
/** 开场铺开的时长（秒） */
const REVEAL_S = 1.8
/** 第一次显示世界时，进入动画按几倍速播放（约 2 秒画完）；地板底纹铺满用多久（秒） */
const BOOT_SPEED = 2.4
const FLOOR_S = 1.4
/** 图纸式引线标注的城市数（按重要度）与山峰数（按陆块面积取各自的最高峰） */
const ANNO_CITIES = 8
const ANNO_PEAKS = 3
/** 引线标注按原大显示时的镜头距离（更近时等比缩小） */
const ANNO_DIST = 110
/** 地形网格每行最多的分段：更密看不出差别，只多顶点 */
const MAX_SEG = 768

const linear = (hex: string) => new THREE.Color(hex)
/** 纬度、经度读数：12.3°N */
const fmtDeg = (v: number, digits: number, pos: string, neg: string) => `${Math.abs(v).toFixed(digits)}°${v >= 0 ? pos : neg}`
/**
 * 水平网格（y = 0，x 向右、z 向下，uv 的 v 自上而下从 1 到 0，与转平的 PlaneGeometry 一致）。
 * 直接写类型化数组：PlaneGeometry 加 rotateX 在几十万顶点时要几百毫秒，且地形着色器用不到法线
 */
function gridGeometry(w: number, d: number, sx: number, sz: number) {
  const nx = sx + 1
  const nz = sz + 1
  const pos = new Float32Array(nx * nz * 3)
  const uv = new Float32Array(nx * nz * 2)
  for (let j = 0, k = 0; j < nz; j++) {
    const v = j / sz
    const z = (v - 0.5) * d
    for (let i = 0; i < nx; i++, k++) {
      const u = i / sx
      pos[k * 3] = (u - 0.5) * w
      pos[k * 3 + 2] = z
      uv[k * 2] = u
      uv[k * 2 + 1] = 1 - v
    }
  }
  const idx = new Uint32Array(sx * sz * 6)
  for (let j = 0, k = 0; j < sz; j++)
    for (let i = 0; i < sx; i++) {
      const a = j * nx + i
      const b = a + nx
      idx[k++] = a
      idx[k++] = b
      idx[k++] = a + 1
      idx[k++] = b
      idx[k++] = b + 1
      idx[k++] = a + 1
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  return g
}

/** 由字符串得到稳定的十六进制编号 */
const uidOf = (s: string) => `0x${(hashString(s) % 0xfffff).toString(16).padStart(5, '0')}`

/**
 * 全息投影沙盘：深色投影台上发光的地形片，像素块填色、海岸辉光与双线，
 * 平铺在台面上的地名，大城与高峰的图纸式引线标注（引线、折线、尺寸线），外加一圈读数界面。
 * 悬停高亮陆块（连通的陆地），点击锁定为目标。
 * 按需渲染：镜头、悬停、锁定、开场动画或选项变化时才画一帧，静止时不占 GPU。
 */
export class HoloScene {
  readonly renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  /** 固定的像素比（离线录制时超采样用）；null 时取屏幕的像素比 */
  private fixedPr: number | null = null
  private finish: ShaderPass
  private opts: HoloOptions
  private pal: HoloPalette
  private hud: HoloHud

  private terrain = createTerrainMaterial()
  private floor = createFloorMaterial()
  private terrainMesh: THREE.Mesh | null = null
  private skirt: THREE.Mesh
  private frameGroup = new THREE.Group()
  /** 线框盒：四面立面与浮在上方的顶面 */
  private sectionGroup = new THREE.Group()
  private lineGroup = new THREE.Group()
  private labelGroup = new THREE.Group()
  private annoGroup = new THREE.Group()
  /** 三维标注、路径与前线光幕（离线录制的战报类视频用） */
  private markGroup = new THREE.Group()
  private marks = new Map<string, { group: THREE.Group; spec: MarkSpec; pole?: THREE.Object3D; text: THREE.Mesh; head?: THREE.Group; w: number }>()
  private paths = new Map<string, { pts: number[]; color: THREE.Color; head: boolean }>()
  private pathLines: LineSegments2 | null = null
  private curtain: THREE.Mesh | null = null
  /** 海岸线几何与每个端点所属的陆块（锁定时只重新上色） */
  private coastLines: { inner: LineSegments2; outer: LineSegments2; segMass: Int32Array } | null = null
  /** 引线标注里绕竖轴转向镜头的组 */
  private billboards: THREE.Group[] = []
  /** 浮在线框盒上方的标题立牌（属于 frameGroup） */
  private header: THREE.Mesh | null = null
  /** 线的整体不透明度（逐帧模式下由 setIntro 给出），每帧重建的焊接层也用它 */
  private linesAlpha = 1
  /** 调用方提供的立牌画布（null 时画默认的标题与读数） */
  private headerCanvas: HTMLCanvasElement | null = null
  /** 平铺地名与它们所在的格（垂直夸张变化时重算高度） */
  private placed: { obj: THREE.Object3D; cx: number; cy: number; dy: number }[] = []

  private world: World | null = null
  private f: HoloFields | null = null
  private heightTex: THREE.DataTexture | null = null
  private dataTex: THREE.DataTexture | null = null
  /** 每格的陆块编号（海上取最近的陆块，+1 后拆成两个字节；0 为无） */
  private idTex: THREE.DataTexture | null = null
  /** 控制区图层的归属贴图（setTerritory） */
  private ownerTex: THREE.DataTexture | null = null
  private SZ = 62.5
  private selected = -1
  private hovered = -1
  private revealAt = 0
  private labelJob = 0
  private clock = new THREE.Clock()
  private raf = 0
  private unwatch: () => void
  private ro: ResizeObserver
  private down: { x: number; y: number } | null = null
  private pointer: { x: number; y: number } | null = null
  /** 光标移动过、还没重新拾取 */
  private pointerMoved = false
  /** 下一帧需要重画 */
  private dirty = true
  /** 开场动画是否已播完（播完后再画一帧定格） */
  private revealDone = true
  /** 第一次显示世界时进入动画的起点（时钟秒）；null 表示没有在播 */
  private bootAt: number | null = null
  private booted = false
  private pickRay = new THREE.Raycaster()
  active = true

  constructor(
    private container: HTMLElement,
    opts: HoloOptions,
  ) {
    this.opts = { ...opts }
    this.pal = holoPalette(opts.palette)
    this.renderer = new THREE.WebGLRenderer({ antialias: false })
    this.renderer.toneMapping = THREE.NoToneMapping
    this.unwatch = watchContext(this.renderer, () => (this.dirty = true))
    container.appendChild(this.renderer.domElement)

    // 近裁剪面不必太近（镜头最近也离台面 6 个单位），深度精度留给远处
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 3000)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.maxPolarAngle = Math.PI * 0.44
    this.controls.minDistance = 6
    this.controls.maxDistance = 320
    this.controls.screenSpacePanning = false
    this.controls.zoomToCursor = true

    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    this.composer = new EffectComposer(this.renderer, rt)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.12, 0.25, 1.0)
    this.composer.addPass(this.bloom)
    this.finish = new ShaderPass(FinishShader)
    this.composer.addPass(this.finish)
    this.composer.addPass(new OutputPass())

    // 投影台地板与地图下方的台座
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(SX * 8, SX * 8).rotateX(-Math.PI / 2), this.floor.mat)
    floor.position.y = -0.3
    // 台座顶面比海面（y = 0）低 0.12：贴得太近时远处分不清深度，台座会从海面里一块块透出来闪烁
    this.skirt = new THREE.Mesh(new THREE.BoxGeometry(1, 0.18, 1), new THREE.MeshBasicMaterial({ color: 0x000000 }))
    this.skirt.position.y = -0.21
    this.scene.add(floor, this.skirt, this.frameGroup, this.sectionGroup, this.lineGroup, this.labelGroup, this.annoGroup, this.markGroup)

    this.hud = new HoloHud(container)
    this.applyPalette()
    this.hud.visible = this.opts.hud

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(container)
    this.resize()

    const el = this.renderer.domElement
    el.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY }))
    el.addEventListener('pointerup', (e) => {
      const d = this.down
      this.down = null
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || e.button !== 0) return
      const m = this.massAt(e.clientX, e.clientY)
      this.select(m === this.selected ? -1 : m)
    })
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) return
      this.pointer = { x: e.clientX, y: e.clientY }
      this.pointerMoved = true
    })
    el.addEventListener('pointerleave', () => {
      this.pointer = null
      this.hover(-1)
      this.hud.setDestination(null, null)
    })

    // 阻尼中的镜头由 controls.update() 的返回值发现；拖动开始的那一下由 change 事件标脏
    this.controls.addEventListener('change', () => (this.dirty = true))
    const loop = () => {
      this.raf = requestAnimationFrame(loop)
      if (!this.active) return
      this.tick()
    }
    this.raf = requestAnimationFrame(loop)
  }

  // —— 世界 ——
  setWorld(world: World) {
    this.world = world
    const f = holoFields(world)
    this.f = f
    const { W, H } = world
    this.SZ = (SX * (H - 1)) / (W - 1)
    const SZ = this.SZ

    this.heightTex?.dispose()
    this.heightTex = new THREE.DataTexture(f.ground, W, H, THREE.RedFormat, THREE.FloatType)
    this.heightTex.magFilter = this.heightTex.minFilter = THREE.LinearFilter
    this.heightTex.needsUpdate = true
    this.dataTex?.dispose()
    const data = new Uint8Array(W * H)
    for (let i = 0; i < W * H; i++) data[i] = Math.round(f.landBlur[i] * 255)
    this.dataTex = new THREE.DataTexture(data, W, H, THREE.RedFormat)
    this.dataTex.magFilter = this.dataTex.minFilter = THREE.LinearFilter
    this.dataTex.unpackAlignment = 1
    this.dataTex.needsUpdate = true
    // 悬停、锁定只改着色器里的编号，不重传贴图
    this.idTex?.dispose()
    const ids = new Uint8Array(W * H * 2)
    for (let i = 0; i < W * H; i++) {
      // 编号超出两个字节的小岛不参与高亮
      const v = f.near[i] + 1 > 0xffff ? 0 : f.near[i] + 1
      ids[i * 2] = v & 255
      ids[i * 2 + 1] = v >> 8
    }
    this.idTex = new THREE.DataTexture(ids, W, H, THREE.RGFormat)
    this.idTex.magFilter = this.idTex.minFilter = THREE.NearestFilter
    this.idTex.unpackAlignment = 1
    this.idTex.needsUpdate = true

    const u = this.terrain.uniforms
    u.uHeight.value = this.heightTex
    u.uData.value = this.dataTex
    u.uIds.value = this.idTex
    u.uGrid.value.set(W, H)
    u.uSize.value.set(SX, SZ)
    u.uRelief.value = this.relief()
    u.uLift.value = LIFT

    // 网格只取决于尺寸：尺寸不变（同分辨率换种子）时沿用
    const segX = Math.min(W - 1, MAX_SEG)
    const segZ = Math.max(2, Math.round((segX * (H - 1)) / (W - 1)))
    const key = `${segX}x${segZ}:${SZ}`
    if (!this.terrainMesh || this.terrainMesh.userData.key !== key) {
      if (this.terrainMesh) {
        this.terrainMesh.geometry.dispose()
        this.scene.remove(this.terrainMesh)
      }
      this.terrainMesh = new THREE.Mesh(gridGeometry(SX, SZ, segX, segZ), this.terrain.mat)
      this.terrainMesh.userData.key = key
      this.terrainMesh.frustumCulled = false
      this.scene.add(this.terrainMesh)
    }
    this.skirt.scale.set(SX, 1, SZ)
    this.floor.uniforms.uHalf.value.set(SX / 2 + MARGIN, SZ / 2 + MARGIN)

    this.selected = -1
    this.hovered = -1
    this.updateMasks()

    this.buildFrame()
    this.buildSection()
    this.buildLines()
    this.buildLabels()
    this.buildAnnotations()
    this.hud.build(world.params.seed, worldTitle(world).toUpperCase(), world.W * world.kmPerCell)
    this.updateTarget()
    this.resetView()
    this.revealAt = this.clock.getElapsedTime()
    this.revealDone = false
    // 第一次显示世界：图框、刻度与线框盒逐段画出，地板底纹逐块铺开（与录制视频片头同一套进入动画，加速播放）
    if (!this.booted && this.active) {
      this.booted = true
      this.bootAt = this.revealAt
    }
    this.dirty = true
  }

  /** 地面没变、只换了世界对象（例如重新生成时只改了命名）：沿用地形，地名由 refreshLabels 重排 */
  setNames(world: World) {
    this.world = world
  }

  /** 只换了地名：重排注记与界面 */
  refreshLabels() {
    if (!this.world) return
    // 立牌上有世界名
    this.buildHeader()
    this.buildLabels()
    this.buildAnnotations()
    this.hud.build(this.world.params.seed, worldTitle(this.world).toUpperCase(), this.world.W * this.world.kmPerCell)
    this.updateTarget()
    this.dirty = true
  }

  setOptions(patch: Partial<HoloOptions>) {
    const prev = this.opts
    this.opts = { ...prev, ...patch }
    if (patch.palette !== undefined && patch.palette !== prev.palette) {
      this.pal = holoPalette(patch.palette)
      this.applyPalette()
      if (this.world) {
        this.buildFrame()
        this.buildSection()
        this.recolorLines()
        this.buildLabels()
        this.buildAnnotations()
      }
    }
    if (patch.exaggeration !== undefined && patch.exaggeration !== prev.exaggeration && this.world) {
      this.terrain.uniforms.uRelief.value = this.relief()
      this.buildLines()
      this.buildAnnotations()
      for (const p of this.placed) p.obj.position.y = this.heightAt(p.cx, p.cy) + p.dy
    }
    if (patch.sectionHeight !== undefined && patch.sectionHeight !== prev.sectionHeight && this.world) {
      this.buildSection()
      // 标题立牌浮在盒顶上方，跟着升降
      this.placeHeader()
    }
    if (patch.labels !== undefined) this.labelGroup.visible = this.opts.labels
    if (patch.hud !== undefined) this.hud.visible = this.opts.hud
    this.dirty = true
  }

  // —— 路网动画（离线录制视频用） ——
  private roads: {
    /** 各小段的两端（场景坐标），按焊完的时间排序 */
    pos: Float32Array
    /** 各小段开始焊、焊完的时间（年） */
    t0: Float32Array
    t1: Float32Array
    /** 最长一小段的焊接时长：按焊完时间找"正在焊"的小段时往后多看这么久 */
    maxDur: number
    base: LineSegments2
    halo: LineSegments2
    hot: LineSegments2 | null
    style: RoadStyle
  } | null = null

  /**
   * 路网：每条路一串格坐标、开通时间 t 与焊接时长 dur（年）。整条路从第一个点焊到最后一个点：
   * 各小段按在路上的位置分到 [t, t + dur] 里的一段时间。焊完的小段（冷却之后）画在底层，按焊完的时间排序，
   * setRoadTime 只画前若干段（实例数）；正在焊的与冷却中的小段每帧另外画
   */
  setRoadNetwork(roads: { pts: number[]; t: number; dur: number }[], style: RoadStyle) {
    this.clearRoads()
    if (!this.world) return
    const lift = 0.06
    const seg: { t0: number; t1: number; o: number }[] = []
    const raw: number[] = []
    for (const r of roads) {
      const n = r.pts.length / 2
      if (n < 2) continue
      let total = 0
      for (let i = 1; i < n; i++) total += Math.hypot(r.pts[2 * i] - r.pts[2 * i - 2], r.pts[2 * i + 1] - r.pts[2 * i - 1])
      let acc = 0
      for (let i = 1; i < n; i++) {
        const ax = r.pts[2 * i - 2]
        const ay = r.pts[2 * i - 1]
        const bx = r.pts[2 * i]
        const by = r.pts[2 * i + 1]
        const l = Math.hypot(bx - ax, by - ay)
        const f0 = total > 0 ? acc / total : 0
        acc += l
        const f1 = total > 0 ? acc / total : 1
        seg.push({ t0: r.t + r.dur * f0, t1: r.t + r.dur * f1, o: raw.length })
        raw.push(this.toX(ax), this.heightAt(ax, ay) + lift, this.toZ(ay), this.toX(bx), this.heightAt(bx, by) + lift, this.toZ(by))
      }
    }
    seg.sort((p, q) => p.t1 - q.t1)
    const pos = new Float32Array(seg.length * 6)
    const t0 = new Float32Array(seg.length)
    const t1 = new Float32Array(seg.length)
    let maxDur = 0
    seg.forEach((s, k) => {
      for (let j = 0; j < 6; j++) pos[k * 6 + j] = raw[s.o + j]
      t0[k] = s.t0
      t1[k] = s.t1
      maxDur = Math.max(maxDur, s.t1 - s.t0)
    })
    // 底层用普通混合：密集处不会叠加成一片白
    const base = segments(pos, this.lineMat(linear(style.color), style.width, style.opacity, true, false))
    ;(base.geometry as LineSegmentsGeometry).instanceCount = 0
    this.lineGroup.add(base)
    // 微光与底层共用几何：底层画到哪段，微光就跟到哪段
    const halo = new LineSegments2(base.geometry as LineSegmentsGeometry, this.lineMat(linear(style.color), style.width * style.haloWidth, style.halo))
    halo.frustumCulled = false
    this.lineGroup.add(halo)
    this.roads = { pos, t0, t1, maxDur, base, halo, hot: null, style }
    this.dirty = true
  }

  /**
   * 路网显示到 t 年。焊完不到 cool 年的小段从白热冷却到路网的颜色；正在焊的小段只画到焊头，
   * 焊头加一个亮点（十字星芒）
   */
  setRoadTime(t: number) {
    const r = this.roads
    if (!r) return
    const st = r.style
    const upTo = (v: number) => {
      let lo = 0
      let hi = r.t1.length
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (r.t1[m] <= v) lo = m + 1
        else hi = m
      }
      return lo
    }
    const a = upTo(t - st.cool)
    ;(r.base.geometry as LineSegmentsGeometry).instanceCount = a
    if (r.hot) {
      this.lineGroup.remove(r.hot)
      r.hot.geometry.dispose()
      ;(r.hot.material as LineMaterial).dispose()
      r.hot = null
    }
    const b = upTo(t + r.maxDur)
    const pos: number[] = []
    const col: number[] = []
    const base = linear(st.color)
    const hot = linear(st.hot)
    const spark = linear(st.spark)
    const push = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c0: THREE.Color, c1: THREE.Color) => {
      pos.push(x0, y0, z0, x1, y1, z1)
      col.push(c0.r, c0.g, c0.b, c1.r, c1.g, c1.b)
    }
    const tmp = new THREE.Color()
    const P = r.pos
    for (let i = a; i < b; i++) {
      const s0 = r.t0[i]
      const s1 = r.t1[i]
      if (s0 > t) continue
      const o = i * 6
      if (s1 > t) {
        // 正在焊：画到焊头，焊头一个星芒
        const f = (t - s0) / Math.max(1e-6, s1 - s0)
        const hx = P[o] + (P[o + 3] - P[o]) * f
        const hy = P[o + 1] + (P[o + 4] - P[o + 1]) * f
        const hz = P[o + 2] + (P[o + 5] - P[o + 2]) * f
        push(P[o], P[o + 1], P[o + 2], hx, hy, hz, hot, spark)
        const k = st.sparkSize
        push(hx - k, hy, hz, hx + k, hy, hz, spark, spark)
        push(hx, hy, hz - k, hx, hy, hz + k, spark, spark)
        push(hx, hy - k * 0.2, hz, hx, hy + k * 1.2, hz, spark, spark)
        continue
      }
      // 冷却中：白热 → 路网的颜色
      const age = (t - s1) / st.cool
      tmp.copy(hot).lerp(base, Math.min(1, age ** 0.7))
      push(P[o], P[o + 1], P[o + 2], P[o + 3], P[o + 4], P[o + 5], tmp, tmp)
    }
    if (pos.length) {
      // 正在焊与冷却中的小段跟着线的整体不透明度（片头淡入、片尾熄灭）
      r.hot = segments(pos, this.lineMat(null, st.hotWidth, this.linesAlpha, true, true), col)
      this.lineGroup.add(r.hot)
    }
    this.dirty = true
  }

  /**
   * 片头（逐帧模式）：unfold 为展开圆的半径（场景单位，null 表示已展开完），圆心 (cx, cy) 为格坐标；
   * lines 为海岸、界线、路网与地名的不透明度（0~1）；boot 为片头时钟（秒），图框、刻度、立面与辅助线按它逐段画出；
   * floor 为地板底纹铺到的方形距离（以图框为 1，逐块亮出或收回）；neon 为国界的通电进度（0~1，不给时随 lines）；
   * annotate 为引线标注的出现进度（0~1，逐条先升起竖线、再横向刷开文字；不给时随 lines 淡入）
   */
  setIntro(p: { unfold: number | null; cx: number; cy: number; lines: number; boot: number; floor?: number; neon?: number; annotate?: number }) {
    // 地板底纹的进出场：铺到的方形距离（以图框为 1），不给时铺满
    this.floor.uniforms.uReach.value = p.floor ?? 1e6
    const u = this.terrain.uniforms
    u.uUnfold.value = p.unfold ?? 1e6
    u.uCenter.value.set(this.toX(p.cx), this.toZ(p.cy))
    // 台座是地图下方的黑盒：展开完之前不露出来
    this.skirt.visible = p.unfold === null
    const neon = neonFlicker(p.neon ?? p.lines)
    const fade = (g: THREE.Object3D, a: number) =>
      g.traverse((c) => {
        const m = (c as THREE.Mesh).material
        if (m instanceof LineMaterial) m.opacity = (m.userData.neon ? neon : a) * ((m.userData.baseOpacity as number | undefined) ?? 1)
        else if (m instanceof THREE.MeshBasicMaterial && m.map) m.opacity = a
      })
    fade(this.lineGroup, p.lines)
    fade(this.labelGroup, p.lines)
    // 引线标注：给了 annotate 时按它逐条画出（竖线先升起，文字再横向刷开），不随线淡入
    fade(this.annoGroup, p.annotate === undefined ? p.lines : 1)
    const a = p.annotate ?? 1
    const n = this.billboards.length
    this.billboards.forEach((g, i) => revealAnnotation(g, Math.min(1, Math.max(0, (a - (i / Math.max(1, n)) * 0.4) / 0.6))))
    this.applyBoot(p.boot)
    this.linesAlpha = p.lines
    this.annoGroup.visible = (p.annotate ?? p.lines) > 0.01
    this.dirty = true
  }

  /**
   * 控制区图层：owner 是每个地图格的归属（0 无，1、2 为两方，3 为争夺或不确定；与地图格一一对应，行优先），
   * 陆地按归属染色，两方相邻处画一道前线。owner 内容变了之后调 refreshTerritory；传 null 关掉
   */
  setTerritory(owner: Uint8Array | null, style?: { a: string; b: string; front: string; fill?: number; width?: number }) {
    const u = this.terrain.uniforms
    this.ownerTex?.dispose()
    this.ownerTex = null
    u.uOwnerOn.value = 0
    if (owner && this.world) {
      const t = new THREE.DataTexture(owner, this.world.W, this.world.H, THREE.RedFormat)
      t.magFilter = t.minFilter = THREE.NearestFilter
      t.unpackAlignment = 1
      t.needsUpdate = true
      this.ownerTex = t
      u.uOwner.value = t
      u.uOwnerOn.value = 1
    }
    if (style) {
      u.uOwnerA.value.copy(linear(style.a))
      u.uOwnerB.value.copy(linear(style.b))
      u.uFront.value.copy(linear(style.front))
      u.uOwnerFill.value = style.fill ?? 0.5
      u.uFrontW.value = style.width ?? 1.5
    }
    this.dirty = true
  }

  refreshTerritory() {
    if (this.ownerTex) this.ownerTex.needsUpdate = true
    this.dirty = true
  }

  /** 进入动画的时钟（秒）：图框与立面的线按它逐段画出，上面的文字（刻度读数、高程读数、立牌）到点闪烁着亮起 */
  private applyBoot(clock: number) {
    bootClock.value = clock
    for (const g of [this.frameGroup, this.sectionGroup])
      g.traverse((c) => {
        const t = c.userData.boot as number | undefined
        const m = (c as THREE.Mesh).material
        if (t !== undefined && m instanceof THREE.MeshBasicMaterial) m.opacity = bootFlicker(clock, t)
      })
  }

  // —— 战报类视频：三维标注、路径与前线光幕 ——

  /** 建好全部三维标注（之后每帧用 updateMarks 摆放与显现）；传空数组清掉 */
  setMarks(specs: MarkSpec[]) {
    disposeGroup(this.markGroup)
    this.marks.clear()
    this.panels.clear()
    this.pathLines = null
    this.curtain = null
    for (const spec of specs) {
      const group = new THREE.Group()
      const { tex, w, h } = markTexture(spec)
      const geo = new THREE.PlaneGeometry(w, h).translate(w / 2, h / 2, 0)
      const text = new THREE.Mesh(geo, textMaterial(tex, 1, { depthTest: false }))
      text.renderOrder = 30
      if (spec.kind === 'ground') {
        // 纸面标注：平躺在地形上，以标注点为中心
        geo.rotateX(-Math.PI / 2)
        text.position.set(-w / 2, 0, h / 2)
        group.add(text)
        this.marks.set(spec.id, { group, spec, text, w })
      } else {
        const H = spec.height ?? 6
        const color = linear(spec.color)
        const r = spec.shapeSize ?? 0.8
        const outline: number[] = []
        if (spec.shape === 'circle') {
          for (let k = 0; k < 32; k++) {
            const a0 = (k / 32) * Math.PI * 2
            const a1 = ((k + 1) / 32) * Math.PI * 2
            outline.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r)
          }
        } else {
          const n = spec.shape === 'triangle' ? 3 : 4
          const rot = spec.shape === 'triangle' ? -Math.PI / 2 : Math.PI / 4
          for (let k = 0; k < n; k++) {
            const a0 = rot + (k / n) * Math.PI * 2
            const a1 = rot + ((k + 1) / n) * Math.PI * 2
            outline.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r)
          }
        }
        group.add(segments(outline, this.lineMat(color, 1.6)))
        const pole = segments([0, 0, 0, 0, H, 0], this.lineMat(color.clone().lerp(new THREE.Color(1, 1, 1), 0.5), 1.1))
        group.add(pole)
        // 顶部：转向镜头的标题，左下角压在竖线顶端
        const head = new THREE.Group()
        head.position.y = H
        text.position.set(0.25, -h * 0.25, 0)
        head.add(text)
        group.add(head)
        this.marks.set(spec.id, { group, spec, pole, text, head, w })
      }
      group.visible = false
      this.markGroup.add(group)
    }
    this.dirty = true
  }

  /**
   * 摆放与显现三维标注：只列出这一帧要显示的；reveal 0~1——直立标注先升竖线（前 40%）、再横向刷开标题，
   * 纸面标注横向刷开。标注固定在世界空间里（直立标注朝南，即默认镜头的方向），不随镜头转动或缩放。
   * 直立标注的标题在屏幕上互相避让：字越大的越先摆，与已摆好的重叠的只留竖线与地面轮廓
   */
  updateMarks(states: { id: string; cx: number; cy: number; reveal: number }[]) {
    for (const m of this.marks.values()) m.group.visible = false
    for (const st of states) {
      const m = this.marks.get(st.id)
      if (!m || st.reveal <= 0) continue
      const x = this.toX(st.cx)
      const z = this.toZ(st.cy)
      m.group.position.set(x, this.heightAt(st.cx, st.cy) + 0.06, z)
      m.group.visible = true
      const map = (m.text.material as THREE.MeshBasicMaterial).map!
      if (m.spec.kind === 'ground') {
        const wipe = 1 - (1 - Math.min(1, st.reveal)) ** 3
        m.text.scale.x = Math.max(1e-4, wipe)
        map.repeat.x = wipe
        continue
      }
      const up = Math.min(1, st.reveal / 0.4)
      const wipe = 1 - (1 - Math.min(1, Math.max(0, (st.reveal - 0.4) / 0.6))) ** 3
      m.pole!.scale.y = Math.max(1e-4, up)
      const head = m.head!
      head.position.y = (m.spec.height ?? 6) * up
      head.visible = wipe > 0
      m.text.scale.x = Math.max(1e-4, wipe)
      map.repeat.x = wipe
    }
    this.declutterMarks()
    this.dirty = true
  }

  /** 直立标注的标题避让：按字高从大到小，在屏幕上依次摆放标题的外框，与已摆好的重叠的隐去标题 */
  private declutterMarks() {
    const el = this.renderer.domElement
    const W = el.clientWidth
    const H = el.clientHeight
    this.camera.updateMatrixWorld()
    const v = new THREE.Vector3()
    const toScreen = (p: THREE.Vector3) => {
      v.copy(p).project(this.camera)
      return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]
    }
    const placed: [number, number, number, number][] = []
    const stands = [...this.marks.values()].filter((m) => m.group.visible && m.spec.kind === 'stand' && m.head!.visible).sort((a, b) => b.spec.size - a.spec.size)
    for (const m of stands) {
      m.group.updateMatrixWorld(true)
      const geo = m.text.geometry as THREE.PlaneGeometry
      geo.computeBoundingBox()
      const bb = geo.boundingBox!
      const a = toScreen(m.text.localToWorld(new THREE.Vector3(bb.min.x, bb.min.y, 0)))
      const b = toScreen(m.text.localToWorld(new THREE.Vector3(bb.max.x * m.text.scale.x, bb.max.y, 0)))
      const r: [number, number, number, number] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
      if (placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) m.head!.visible = false
      else placed.push(r)
    }
  }

  /** 后方立牌的显隐（镜头压低正对沙盘里的面板时收起，免得压在面板后面） */
  setHeaderVisible(on: boolean) {
    if (this.header) this.header.visible = on
    this.dirty = true
  }

  /** 路径：地图格坐标的折线（之后每帧用 updatePaths 画出其中一段） */
  setPaths(specs: PathSpec[], lift = { air: 0.28, naval: 0.06 }) {
    this.paths.clear()
    for (const sp of specs) {
      // 加密到约 1 个场景单位一点，贴地或拱起
      const raw: [number, number][] = []
      for (let k = 0; k < sp.pts.length; k += 2) raw.push([sp.pts[k], sp.pts[k + 1]])
      const dense: [number, number][] = []
      for (let k = 0; k + 1 < raw.length; k++) {
        const [ax, ay] = raw[k]
        const [bx, by] = raw[k + 1]
        const n = Math.max(1, Math.ceil(Math.hypot(this.toX(bx) - this.toX(ax), this.toZ(by) - this.toZ(ay))))
        for (let i = 0; i < n; i++) dense.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n])
      }
      dense.push(raw[raw.length - 1])
      const span = Math.hypot(this.toX(raw[raw.length - 1][0]) - this.toX(raw[0][0]), this.toZ(raw[raw.length - 1][1]) - this.toZ(raw[0][1]))
      const arch = sp.kind === 'ground' ? 0 : (sp.kind === 'air' ? lift.air : lift.naval) * span
      const pts: number[] = []
      dense.forEach(([cx, cy], i) => {
        const t = i / Math.max(1, dense.length - 1)
        pts.push(this.toX(cx), this.heightAt(cx, cy) + 0.12 + Math.sin(Math.PI * t) * arch, this.toZ(cy))
      })
      this.paths.set(sp.id, { pts, color: linear(sp.color).multiplyScalar(sp.opacity ?? 1), head: sp.head ?? true })
    }
  }

  /**
   * 画出路径：每条只画 [gone, grow] 一段（按长度比例），头部一个 V 形箭头与亮点；等宽的发光细线
   */
  updatePaths(states: { id: string; grow: number; gone: number }[]) {
    if (this.pathLines) {
      this.markGroup.remove(this.pathLines)
      this.pathLines.geometry.dispose()
      ;(this.pathLines.material as LineMaterial).dispose()
      this.pathLines = null
    }
    const pos: number[] = []
    const col: number[] = []
    const white = new THREE.Color(1, 1, 1)
    for (const st of states) {
      const p = this.paths.get(st.id)
      if (!p || st.grow <= 0 || st.gone >= 1) continue
      const n = p.pts.length / 3
      const len = [0]
      for (let k = 1; k < n; k++) len.push(len[k - 1] + Math.hypot(p.pts[k * 3] - p.pts[k * 3 - 3], p.pts[k * 3 + 1] - p.pts[k * 3 - 2], p.pts[k * 3 + 2] - p.pts[k * 3 - 1]))
      const total = len[n - 1]
      const a = total * st.gone
      const b = total * st.grow
      const at = (l: number) => {
        let k = 1
        while (k < n - 1 && len[k] < l) k++
        const f = Math.min(1, Math.max(0, (l - len[k - 1]) / Math.max(1e-6, len[k] - len[k - 1])))
        return [0, 1, 2].map((c) => p.pts[(k - 1) * 3 + c] + (p.pts[k * 3 + c] - p.pts[(k - 1) * 3 + c]) * f)
      }
      let prev = at(a)
      for (let k = 0; k < n; k++) {
        if (len[k] <= a) continue
        const cur = len[k] >= b ? at(b) : [p.pts[k * 3], p.pts[k * 3 + 1], p.pts[k * 3 + 2]]
        pos.push(...prev, ...cur)
        col.push(p.color.r, p.color.g, p.color.b, p.color.r, p.color.g, p.color.b)
        prev = cur
        if (len[k] >= b) break
      }
      if (!p.head) continue
      // 头部：V 形箭头（在水平面上，张角约 60°）与一个白色亮点
      const head = at(b)
      const back = at(Math.max(0, b - 1.2))
      const dx = head[0] - back[0]
      const dz = head[2] - back[2]
      const L = Math.hypot(dx, dz) || 1
      const ux = dx / L
      const uz = dz / L
      const s = 0.9
      for (const sg of [1, -1]) {
        const vx = -ux * 0.87 + sg * -uz * 0.5
        const vz = -uz * 0.87 + sg * ux * 0.5
        pos.push(head[0], head[1], head[2], head[0] + vx * s, head[1], head[2] + vz * s)
        col.push(white.r, white.g, white.b, p.color.r, p.color.g, p.color.b)
      }
      const d = 0.18
      pos.push(head[0] - d, head[1], head[2], head[0] + d, head[1], head[2], head[0], head[1], head[2] - d, head[0], head[1], head[2] + d)
      col.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1)
    }
    if (pos.length) {
      this.pathLines = segments(pos, this.lineMat(null, 1.8, 1, true, true), col)
      this.markGroup.add(this.pathLines)
    }
    this.dirty = true
  }

  /**
   * 前线光幕：沿地图格坐标的线段（每段 4 个数）竖起一道发光的幕，自地面向上渐隐（高 height），加色叠加、双面可见。
   * 每帧可重设；传空数组清掉
   */
  setCurtain(segs: number[], color: string, height = 3) {
    if (this.curtain) {
      this.markGroup.remove(this.curtain)
      this.curtain.geometry.dispose()
    }
    this.curtain = null
    const n = segs.length / 4
    if (!n) return
    const pos = new Float32Array(n * 18)
    const v = new Float32Array(n * 6)
    for (let k = 0; k < n; k++) {
      const [x0, y0, x1, y1] = [segs[k * 4], segs[k * 4 + 1], segs[k * 4 + 2], segs[k * 4 + 3]]
      const ax = this.toX(x0)
      const az = this.toZ(y0)
      const bx = this.toX(x1)
      const bz = this.toZ(y1)
      const ah = this.heightAt(x0, y0) + 0.05
      const bh = this.heightAt(x1, y1) + 0.05
      pos.set([ax, ah, az, bx, bh, bz, bx, bh + height, bz, ax, ah, az, bx, bh + height, bz, ax, ah + height, az], k * 18)
      v.set([0, 0, 1, 0, 1, 1], k * 6)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('v', new THREE.BufferAttribute(v, 1))
    const mat =
      (this.curtainMat ??= new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color() } },
        vertexShader: 'attribute float v; varying float vV; void main() { vV = v; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform vec3 uColor; varying float vV; void main() { float a = pow(clamp(1.0 - vV, 0.0, 1.0), 2.2); gl_FragColor = vec4(uColor * (0.25 + 1.2 * a) * a, 1.0); }',
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }))
    mat.uniforms.uColor.value.copy(linear(color))
    this.curtain = new THREE.Mesh(geo, mat)
    this.curtain.renderOrder = 5
    this.markGroup.add(this.curtain)
    this.dirty = true
  }
  private curtainMat: THREE.ShaderMaterial | null = null

  private panels = new Map<string, { group: THREE.Group; mesh: THREE.Mesh; pole: LineSegments2 | null }>()

  /**
   * 画布面板：把调用方的画布作为一块平面放进沙盘空间——宽 width（场景单位，高按画布比例），
   * 左下角在地图格 (cx, cy) 上方 lift、向东 offset 处，朝南并后仰 lean（弧度；π/2 为平放在地上）。
   * pole 为 true 时从地面点到面板左下角连一根细线。同一个 id 再调用只更新摆放；canvas 传 null 移除。
   * 画布内容变了之后调 refreshPanel
   */
  setPanel(id: string, canvas: HTMLCanvasElement | null, place?: { cx: number; cy: number; lift: number; width: number; offset?: number; lean?: number; pole?: boolean; visible?: boolean }) {
    let p = this.panels.get(id)
    if (!canvas) {
      if (p) {
        disposeGroup(p.group)
        this.markGroup.remove(p.group)
        this.panels.delete(id)
      }
      return
    }
    if (!p) {
      const mat = new THREE.MeshBasicMaterial({ map: canvasTexture(canvas), transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), mat)
      mesh.renderOrder = 40
      const group = new THREE.Group()
      group.add(mesh)
      this.markGroup.add(group)
      p = { group, mesh, pole: null }
      this.panels.set(id, p)
    }
    if (place) {
      const w = place.width
      const h = (w * canvas.height) / canvas.width
      const off = place.offset ?? 0
      p.group.position.set(this.toX(place.cx), this.heightAt(place.cx, place.cy) + 0.06, this.toZ(place.cy))
      p.mesh.scale.set(w, h, 1)
      p.mesh.position.set(off, place.lift, 0)
      p.mesh.rotation.x = -(place.lean ?? 0)
      if (p.pole) {
        p.group.remove(p.pole)
        p.pole.geometry.dispose()
        ;(p.pole.material as LineMaterial).dispose()
        p.pole = null
      }
      if (place.pole) {
        p.pole = segments([0, 0, 0, off, place.lift, 0], this.lineMat(new THREE.Color(1, 1, 1), 1.1))
        p.group.add(p.pole)
      }
      p.group.visible = place.visible ?? true
    }
    this.dirty = true
  }

  refreshPanel(id: string) {
    const p = this.panels.get(id)
    if (p) ((p.mesh.material as THREE.MeshBasicMaterial).map as THREE.Texture).needsUpdate = true
    this.dirty = true
  }

  /** 泛光强度（默认 0.12）与扩散半径（默认 0.25，越小越贴着亮处，画面越干净） */
  setBloom(strength: number, radius?: number) {
    this.bloom.strength = strength
    if (radius !== undefined) this.bloom.radius = radius
    this.dirty = true
  }

  /** 固定像素比（离线录制时设 2：画布按两倍分辨率画，浏览器缩回原尺寸，相当于超采样，海面的点阵不再闪） */
  setPixelRatio(pr: number | null) {
    this.fixedPr = pr
    this.resize()
  }

  private clearRoads() {
    const r = this.roads
    if (!r) return
    this.lineGroup.remove(r.halo)
    ;(r.halo.material as LineMaterial).dispose()
    for (const l of [r.base, r.hot]) {
      if (!l) continue
      this.lineGroup.remove(l)
      l.geometry.dispose()
      ;(l.material as LineMaterial).dispose()
    }
    this.roads = null
  }

  /** 逐帧模式（离线录制）：停掉自动渲染循环，开场动画直接播完；之后由 renderFrame 手动出帧 */
  setManual(on: boolean) {
    this.active = !on
    if (on) {
      // 开场动画交给调用方（setIntro），自带的铺开动画直接算播完，免得第一帧把线的不透明度改回去
      this.controls.enableDamping = false
      this.bootAt = null
      this.booted = true
      this.revealDone = true
      this.terrain.uniforms.uReveal.value = 1
      this.annoGroup.visible = true
    }
  }

  /** 镜头：看向 target（世界坐标），从 position 看 */
  setCamera(position: [number, number, number], target: [number, number, number]) {
    this.camera.position.set(...position)
    this.controls.target.set(...target)
    this.camera.lookAt(this.controls.target)
    this.dirty = true
  }

  /**
   * 立牌改用调用方的画布（离线录制时画随时间变化的图表）；画布内容变了之后调 refreshHeader。null 恢复默认立牌
   */
  setHeaderCanvas(cv: HTMLCanvasElement | null) {
    this.headerCanvas = cv
    if (this.world) this.buildHeader()
    this.dirty = true
  }

  refreshHeader() {
    const map = (this.header?.material as THREE.MeshBasicMaterial | undefined)?.map
    if (map) map.needsUpdate = true
    this.dirty = true
  }

  /** 地图格坐标 → 画布上的像素位置（CSS 像素；镜头背后的点 behind 为 true） */
  cellToScreen(cx: number, cy: number): { x: number; y: number; behind: boolean } {
    this.camera.updateMatrixWorld()
    const v = new THREE.Vector3(...this.cellToScene(cx, cy)).project(this.camera)
    const el = this.renderer.domElement
    return { x: ((v.x + 1) / 2) * el.clientWidth, y: ((1 - v.y) / 2) * el.clientHeight, behind: v.z > 1 }
  }

  /** 地图格坐标 → 场景坐标（落在台面上） */
  cellToScene(cx: number, cy: number): [number, number, number] {
    return [this.toX(cx), this.heightAt(cx, cy), this.toZ(cy)]
  }

  /** 画一帧（逐帧模式用） */
  renderFrame() {
    this.render()
  }

  resetView() {
    this.controls.target.set(0, 0, this.SZ * 0.04)
    this.camera.position.set(0, SX * 0.78, SX * 0.98)
    this.controls.update()
    this.dirty = true
  }

  snapshot(): HTMLCanvasElement {
    this.render()
    return this.renderer.domElement
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.unwatch()
    this.ro.disconnect()
    for (const g of [this.frameGroup, this.sectionGroup, this.lineGroup, this.labelGroup, this.annoGroup, this.markGroup]) disposeGroup(g)
    this.terrainMesh?.geometry.dispose()
    this.heightTex?.dispose()
    this.dataTex?.dispose()
    this.idTex?.dispose()
    this.composer.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.hud.dispose()
  }

  /** 线框盒顶面的高度 */
  private sectionTop() {
    return this.opts.sectionHeight + SECTION_PAD
  }

  // —— 换算 ——
  private relief() {
    const w = this.world
    return w ? (SX / (w.W * reliefKm(w))) * this.opts.exaggeration : 1
  }
  private toX(cx: number) {
    return (cx / (this.world!.W - 1) - 0.5) * SX
  }
  private toZ(cy: number) {
    return (cy / (this.world!.H - 1) - 0.5) * this.SZ
  }
  /** 格坐标处的海拔（双线性，湖泊为浅坑） */
  private groundAt(cx: number, cy: number) {
    const f = this.f!
    const { W, H } = f
    const x = Math.min(W - 1, Math.max(0, cx))
    const y = Math.min(H - 1, Math.max(0, cy))
    const x0 = Math.min(W - 2, Math.floor(x))
    const y0 = Math.min(H - 2, Math.floor(y))
    const tx = x - x0
    const ty = y - y0
    const g = f.ground
    const i = y0 * W + x0
    return (g[i] * (1 - tx) + g[i + 1] * tx) * (1 - ty) + (g[i + W] * (1 - tx) + g[i + W + 1] * tx) * ty
  }
  /** 格坐标处的台面高度（与地形着色器的 groundH 一致） */
  private heightAt(cx: number, cy: number) {
    const e = this.groundAt(cx, cy)
    return smoothstep(-0.004, 0.004, e) * LIFT + Math.max(e, 0) * this.terrain.uniforms.uRelief.value
  }

  // —— 配色 ——
  private applyPalette() {
    const p = this.pal
    const u = this.terrain.uniforms
    u.uLand.value.copy(linear(p.land))
    u.uAccent.value.copy(linear(p.accent))
    u.uSea.value.copy(linear(p.sea))
    u.uLine.value.copy(linear(p.grid))
    u.uFill.value.set(p.fill[0], p.fill[1])
    u.uGlow.value = p.glow
    this.floor.uniforms.uLine.value.copy(linear(p.grid))
    this.floor.uniforms.uBg.value.copy(linear(p.bg))
    ;(this.skirt.material as THREE.MeshBasicMaterial).color.copy(linear(p.sea)).multiplyScalar(0.5)
    this.scene.background = linear(p.bg)
    this.finish.uniforms.uBg.value.copy(linear(p.bg))
    this.hud.setPalette(p)
    this.dirty = true
  }

  // —— 锁定与悬停 ——
  private updateMasks() {
    const u = this.terrain.uniforms
    u.uSel.value = this.selected + 1
    u.uHov.value = this.hovered + 1
    this.dirty = true
  }

  private select(r: number) {
    if (r === this.selected) return
    this.selected = r
    this.updateMasks()
    this.recolorLines()
    this.updateTarget()
  }

  private hover(r: number) {
    if (r === this.hovered) return
    this.hovered = r
    this.updateMasks()
    this.updateTarget()
    this.renderer.domElement.style.cursor = r >= 0 ? 'pointer' : ''
  }

  /** 陆块的名字：落在其中、重要度最高的大陆或岛屿地名 */
  private massName(id: number) {
    const w = this.world!
    const f = this.f!
    let best: World['labels'][number] | null = null
    for (const l of w.labels) {
      if (l.kind !== 'continent' && l.kind !== 'island') continue
      const i = Math.round(l.y) * f.W + Math.round(l.x)
      if (f.near[i] === id && w.elevation[i] > 0 && (!best || l.weight > best.weight)) best = l
    }
    return best ? placeName(best) : `LANDMASS ${String(id + 1).padStart(3, '0')}`
  }

  private updateTarget() {
    const w = this.world
    const f = this.f
    const id = this.hovered >= 0 ? this.hovered : this.selected
    const m = f && id >= 0 ? f.masses[id] : null
    if (!w || !m) return this.hud.setTarget(null)
    const km2 = m.cells * w.kmPerCell * w.kmPerCell
    const c = this.latLon(m.x, m.y)
    const rows: [string, string][] = [
      ['AREA', `${Math.round(km2).toLocaleString('en-US')} KM²`],
      ['PEAK', `${Math.round(m.peak * 1000).toLocaleString('en-US')} M`],
      ['LAT', c.lat.toFixed(2)],
      ['LON', c.lon.toFixed(2)],
      ['STATUS', id === this.selected ? 'TRACKING' : 'SCANNING'],
    ]
    const name = this.massName(id)
    this.hud.setTarget({ name, uid: uidOf(`${w.params.seed}:${id}`), rows, pinned: id === this.selected })
  }

  private latLon(cx: number, cy: number) {
    const w = this.world!
    const proj = regionProjection(w.params)
    if (proj) {
      const [lon, lat] = proj.toLonLat(cx, cy)
      return { lat, lon }
    }
    const lat = latitudeOf(w.params, cy, w.H)
    const lon = (cx - w.W / 2) * lonScale(w)
    return { lat, lon }
  }

  // —— 拾取：沿视线步进求与台面的交点 ——
  private groundPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    if (!this.world) return null
    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.pickRay.setFromCamera(ndc, this.camera)
    const { origin: o, direction: d } = this.pickRay.ray
    if (d.y >= -1e-4) return null
    const top = LIFT + 9 * this.terrain.uniforms.uRelief.value
    const t0 = o.y > top ? (top - o.y) / d.y : 0
    const t1 = (0 - o.y) / d.y
    const p = new THREE.Vector3()
    const hAt = (q: THREE.Vector3) => this.heightAt((q.x / SX + 0.5) * (this.world!.W - 1), (q.z / this.SZ + 0.5) * (this.world!.H - 1))
    const N = 160
    let prev = t0
    for (let k = 1; k <= N; k++) {
      const t = t0 + ((t1 - t0) * k) / N
      p.copy(o).addScaledVector(d, t)
      if (p.y <= hAt(p)) {
        let lo = prev
        let hi = t
        for (let j = 0; j < 8; j++) {
          const m = (lo + hi) / 2
          p.copy(o).addScaledVector(d, m)
          if (p.y <= hAt(p)) hi = m
          else lo = m
        }
        return p.copy(o).addScaledVector(d, hi)
      }
      prev = t
    }
    return p.copy(o).addScaledVector(d, t1)
  }

  /** 屏幕点 → 格 */
  pick(clientX: number, clientY: number): { x: number; y: number } | null {
    const p = this.groundPoint(clientX, clientY)
    const w = this.world
    if (!p || !w) return null
    const x = Math.round((p.x / SX + 0.5) * (w.W - 1))
    const y = Math.round((p.z / this.SZ + 0.5) * (w.H - 1))
    if (x < 0 || y < 0 || x >= w.W || y >= w.H) return null
    return { x, y }
  }

  private massAt(clientX: number, clientY: number) {
    const c = this.pick(clientX, clientY)
    return c ? this.massOfCell(c) : -1
  }
  /** 格所在的陆块（内陆湖算作所在的陆块；海上为 -1） */
  private massOfCell(c: { x: number; y: number }) {
    const f = this.f
    if (!f) return -1
    const i = c.y * f.W + c.x
    return this.world!.elevation[i] > 0 ? f.near[i] : -1
  }

  // —— 构建 ——
  private lineMat(color: THREE.Color | null, width: number, opacity = 1, depthTest = true, additive = true) {
    const m = new LineMaterial({
      vertexColors: !color,
      transparent: true,
      opacity,
      depthTest,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      worldUnits: false,
    })
    if (color) m.color.copy(color)
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2())
    m.resolution.copy(size)
    m.linewidth = width * this.renderer.getPixelRatio()
    m.userData.width = width
    m.userData.baseOpacity = opacity
    return m
  }
  /** 场景里的各线材质（画布尺寸变化时要更新分辨率） */
  private lineMats() {
    const out = new Set<LineMaterial>()
    this.scene.traverse((c) => {
      const m = (c as THREE.Mesh).material
      if (m instanceof LineMaterial) out.add(m)
    })
    return out
  }
  /**
   * 一个矩形的四边：写进 out（不画时传 null），并向两端无限延伸（延长线写进 ext / extC）。
   * extT 收延长线的进入时刻：at 秒起从角上向外射出
   */
  private rect(x: number, z: number, y: number, k: number, out: number[] | null, ext: number[], extC: number[], extT: number[], at: number) {
    const c = [[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z]]
    const grid = linear(this.pal.grid)
    for (let i = 0; i < 4; i++) {
      const a = c[i]
      const b = c[(i + 1) % 4]
      out?.push(a[0], a[1], a[2], b[0], b[1], b[2])
      this.extendEdge(a, b, grid, k, ext, extC, extT, at)
    }
  }

  /**
   * 图框：内外两道框线、角标、刻度尺、竖向投影线与后方的标题立牌。
   * 盒子（图框、地图台座、顶上的投影框）的每条边都沿自身方向向两端无限延伸，渐隐成作图辅助线
   */
  private buildFrame() {
    disposeGroup(this.frameGroup)
    const p = this.pal
    const grid = linear(p.grid)
    const hx = SX / 2 + MARGIN
    const hz = this.SZ / 2 + MARGIN
    const y = 0.01
    // 盒子（图框、地图台座、顶上的投影框）的每条边都向两端延伸
    // 进入动画（片头时钟，秒）：角标先锁定，外框从四角同时描出，刻度随描线依次弹出，
    // 投影线自四角升起、顶上的大框接着描出；每条边画完后，延长线从端点向远处射出
    const ext: number[] = []
    const extC: number[] = []
    const extT: number[] = []
    const bright: number[] = []
    this.rect(hx, hz, y, 1.3, bright, ext, extC, extT, BOOT.frame[1])
    const dim: number[] = []
    this.rect(hx + 1.4, hz + 1.4, y, 0.55, dim, ext, extC, extT, BOOT.outer[1])
    this.rect(SX / 2, this.SZ / 2, y, 0.55, dim, ext, extC, extT, BOOT.inner[1])
    this.rect(SX / 2, this.SZ / 2, -0.29, 0.45, null, ext, extC, extT, BOOT.inner[1] + 0.1)
    // 刻度：每 2 单位一短刻，每 10 单位一长刻
    for (let x = -Math.floor(hx / 2) * 2; x <= hx; x += 2) {
      const L = x % 10 === 0 ? 1.0 : 0.45
      bright.push(x, y, -hz, x, y, -hz - L, x, y, hz, x, y, hz + L)
    }
    for (let z = -Math.floor(hz / 2) * 2; z <= hz; z += 2) {
      const L = z % 10 === 0 ? 1.0 : 0.45
      bright.push(-hx, y, z, -hx - L, y, z, hx, y, z, hx + L, y, z)
    }
    // 角标
    const corner: number[] = []
    const c = 4
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * (hx + 1.4)
        const z = sz * (hz + 1.4)
        corner.push(x, y, z, x - sx * c, y, z, x, y, z, x, y, z - sz * c)
      }
    // 竖向投影线：四角向上张开，顶上一道大框
    const proj: number[] = []
    const Y = 55
    const k = 1.35
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) proj.push(sx * hx, y, sz * hz, sx * hx * k, Y, sz * hz * k)
    proj.push(-hx * 0.5, y, -hz, -hx * 0.5 * k, Y, -hz * k, hx * 0.5, y, -hz, hx * 0.5 * k, Y, -hz * k)
    this.rect(hx * k, hz * k, Y, 0.35, proj, ext, extC, extT, BOOT.crown[1])
    // 台座的四条竖棱与投影线也向两端延伸
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        this.extendEdge([(sx * SX) / 2, -0.29, (sz * this.SZ) / 2], [(sx * SX) / 2, y, (sz * this.SZ) / 2], grid, 0.45, ext, extC, extT, BOOT.inner[1])
        this.extendEdge([sx * hx, y, sz * hz], [sx * hx * k, Y, sz * hz * k], grid, 0.35, ext, extC, extT, BOOT.rise[1])
      }

    // 中线（虚线效果用短线段串）
    const mid: number[] = []
    for (let x = -hx; x < hx; x += 1.2) mid.push(x, y, 0, Math.min(hx, x + 0.5), y, 0)
    for (let z = -hz; z < hz; z += 1.2) mid.push(0, y, z, 0, y, Math.min(hz, z + 0.5))

    const [f0, f1] = BOOT.frame
    const brightT = timesOf(bright, (a, _b, i) => {
      if (i < 4) return [f0, f1]
      // 刻度：描线经过时弹出
      const t = f0 + (f1 - f0) * perimeterFrac(a[0], a[2], hx, hz)
      return [t, t + 0.12]
    })
    const dimT = timesOf(dim, (_a, _b, i) => [...(i < 4 ? BOOT.outer : BOOT.inner)] as [number, number])
    const cornerT = timesOf(corner, (_a, _b, i) => {
      const t = BOOT.corner[0] + Math.floor(i / 2) * 0.07
      return [t, t + BOOT.corner[1] - BOOT.corner[0]]
    })
    const projT = timesOf(proj, (_a, _b, i) => (i < 6 ? [BOOT.rise[0] + i * 0.05, BOOT.rise[1] + i * 0.05] : [...BOOT.crown]))
    // 中线：虚线从中心向两头依次点亮
    const midT = timesOf(mid, (a) => {
      const r = a[2] === 0 ? Math.abs(a[0]) / hx : Math.abs(a[2]) / hz
      const t = BOOT.mid[0] + (BOOT.mid[1] - BOOT.mid[0]) * r
      return [t, t + 0.06]
    })
    this.frameGroup.add(
      bootTimes(segments(bright, bootMaterial(this.lineMat(grid.clone().multiplyScalar(1.3), 1.4))), brightT),
      bootTimes(segments(dim, bootMaterial(this.lineMat(grid.clone().multiplyScalar(0.55), 1), true)), dimT),
      bootTimes(segments(corner, bootMaterial(this.lineMat(linear(p.text).multiplyScalar(1.6), 2.2), true)), cornerT),
      bootTimes(segments(proj, bootMaterial(this.lineMat(grid.clone().multiplyScalar(0.35), 1), true)), projT),
      bootTimes(segments(mid, bootMaterial(this.lineMat(grid.clone().multiplyScalar(0.3), 1, 1, false))), midT),
      bootTimes(segments(ext, bootMaterial(this.lineMat(null, 1), true), extC), extT),
    )
    this.header = null
    if (this.world) {
      this.buildHeader()
      this.rulerLabels(hx, hz)
    }
  }

  /**
   * 线框盒：四角竖棱，顶上浮一面与台面平行的线框面；西面与北面（默认视角下在地图后方，不挡视线）是立面。
   * 立面：每公里一道的高程线、每 5 个单位一道的竖格线，以及地形的侧视轮廓
   * （西面取每一行的最高海拔，北面取每一列的最高海拔，相当于把整块地形投影到侧壁上）。
   * 顶面：外框与每 10 个单位一道的网格，交点处镂空、正中一个小十字。
   * 立面用自己的竖向比例（最高处为 sectionHeight，可调），不跟台面的垂直夸张走；所有外框边向两端无限延伸
   */
  private buildSection() {
    disposeGroup(this.sectionGroup)
    const f = this.f
    if (!f) return
    // 侧视轮廓：每行、每列的最高海拔（随世界算好）
    const { rowMax, colMax, peak } = f
    const p = this.pal
    const grid = linear(p.grid)
    const land = linear(p.land).multiplyScalar(p.glow)
    const X0 = SX / 2 + MARGIN + 1.4
    const Z0 = this.SZ / 2 + MARGIN + 1.4
    const top = this.sectionTop()
    const kmMax = Math.max(2, Math.ceil(peak))
    const kmH = this.opts.sectionHeight / kmMax
    const frame: number[] = []
    const levels: number[] = []
    const outline: number[] = []
    const ext: number[] = []
    const extC: number[] = []
    const extT: number[] = []
    const edge = (a: number[], b: number[], k: number) => {
      frame.push(a[0], a[1], a[2], b[0], b[1], b[2])
      this.extendEdge(a, b, grid, k, ext, extC, extT, BOOT.pillar[1])
    }
    // 盒子四角的竖棱（上下边与台面外框、顶面外框共用）
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) edge([sx * X0, 0, sz * Z0], [sx * X0, top, sz * Z0], 0.4)
    type Side = { pt: (u: number, y: number) => number[]; len: number; prof: Float32Array; toU: (i: number) => number }
    const sides: Side[] = [
      { pt: (u, y) => [-X0, y, u], len: Z0, prof: rowMax, toU: (i) => this.toZ(i) },
      { pt: (u, y) => [u, y, -Z0], len: X0, prof: colMax, toU: (i) => this.toX(i) },
    ]
    for (const { pt, len, prof, toU } of sides) {
      // 高度为 0 时立面压平，高程线都叠在台面上，不画
      if (kmH > 0) for (let km = 1; km <= kmMax; km++) levels.push(...pt(-len, km * kmH), ...pt(len, km * kmH))
      for (let u = Math.ceil(-len / 5) * 5; u < len; u += 5) levels.push(...pt(u, 0), ...pt(u, top))
      for (let i = 0; i + 1 < prof.length; i++) outline.push(...pt(toU(i), prof[i] * kmH + 0.02), ...pt(toU(i + 1), prof[i + 1] * kmH + 0.02))
    }
    // 顶面：外框四边
    this.rect(X0, Z0, top, 0.4, frame, ext, extC, extT, BOOT.lid[1])
    // 顶面网格：每 10 个单位，交点处镂空（空当半宽 GAP），正中小十字（臂长 ARM）
    const GAP = 1.1
    const ARM = 0.5
    const xs: number[] = []
    const zs: number[] = []
    for (let x = Math.ceil(-X0 / 10) * 10; x < X0; x += 10) xs.push(x)
    for (let z = Math.ceil(-Z0 / 10) * 10; z < Z0; z += 10) zs.push(z)
    const roof: number[] = []
    const run = (cuts: number[], lo: number, hi: number, put: (a: number, b: number) => void) => {
      let a = lo
      for (const t of cuts) {
        if (t - GAP > a) put(a, t - GAP)
        a = t + GAP
      }
      if (hi > a) put(a, hi)
    }
    for (const x of xs) run(zs, -Z0, Z0, (a, b) => roof.push(x, top, a, x, top, b))
    for (const z of zs) run(xs, -X0, X0, (a, b) => roof.push(a, top, z, b, top, z))
    for (const x of xs) for (const z of zs) roof.push(x - ARM, top, z, x + ARM, top, z, x, top, z - ARM, x, top, z + ARM)
    // 进入动画：四角竖棱升起，顶面外框描出；立面的竖格线自一端扫过、高程线逐级拉开；
    // 顶面网格从中心向外铺开；最后地形的侧视轮廓沿立面一路描出
    const frameT = timesOf(frame, (_a, _b, i) => (i < 4 ? [BOOT.pillar[0] + i * 0.06, BOOT.pillar[1] + i * 0.06] : [...BOOT.lid]))
    const levelsT = timesOf(levels, (a, b) => {
      if (Math.abs(a[1] - b[1]) < 1e-6) {
        const t = BOOT.levels[0] + (a[1] / Math.max(1e-6, this.opts.sectionHeight)) * 0.5
        return [t, t + 0.7]
      }
      const west = Math.abs(a[0] + X0) < 1e-3
      const r = west ? (a[2] + Z0) / (2 * Z0) : (a[0] + X0) / (2 * X0)
      const t = BOOT.facade[0] + (BOOT.facade[1] - BOOT.facade[0]) * r
      return [t, t + 0.3]
    })
    const R = Math.hypot(X0, Z0)
    const roofT = timesOf(roof, (a, b) => {
      const t = BOOT.roof[0] + (BOOT.roof[1] - BOOT.roof[0]) * (Math.hypot((a[0] + b[0]) / 2, (a[2] + b[2]) / 2) / R)
      return [t, t + 0.25]
    })
    const outlineT = timesOf(outline, (_a, _b, i, n) => {
      const half = Math.max(1, n / 2)
      const d = BOOT.outline[1] - BOOT.outline[0]
      const t = BOOT.outline[0] + d * ((i % half) / half)
      return [t, t + d / half + 0.02]
    })
    this.sectionGroup.add(
      bootTimes(segments(frame, bootMaterial(this.lineMat(grid.clone().multiplyScalar(0.6), 1), true)), frameT),
      bootTimes(segments(levels, bootMaterial(this.lineMat(grid.clone().multiplyScalar(0.18), 1), true)), levelsT),
      bootTimes(segments(roof, bootMaterial(this.lineMat(grid.clone().multiplyScalar(0.3), 1))), roofT),
      bootTimes(segments(outline, bootMaterial(this.lineMat(land.clone().multiplyScalar(0.9), 1.3))), outlineT),
      bootTimes(segments(ext, bootMaterial(this.lineMat(null, 1), true), extC), extT),
    )
    // 高程读数：立在西面立面的北端外侧，正反两面可见；立面矮时隔几公里标一个，免得叠在一起
    const every = kmH > 0 ? Math.ceil(0.5 / kmH) : Infinity
    for (let km = 0; km <= kmMax; km += every) {
      const { tex, aspect, glyphH } = textTexture(`${km} KM`, 'city', p.grid)
      const h = 0.38 / glyphH
      const m = new THREE.Mesh(new THREE.PlaneGeometry(h * aspect, h).translate((-h * aspect) / 2, 0, 0), textMaterial(tex, 0.7, { side: THREE.DoubleSide }))
      m.rotation.y = Math.PI / 2
      m.position.set(-X0, km === 0 ? 0.25 : km * kmH, -Z0 - 0.4)
      m.userData.boot = BOOT.levels[0] + 0.4 + km * 0.08
      this.sectionGroup.add(m)
    }
  }

  /**
   * 一条边向两端的延长线：从端点起先较亮的一段，再淡出到很远处（顶点色线性插值成渐隐）。
   * 边本身不画（由各自的框线画），只写延长部分。进入动画：at 秒起先射出较亮的一段，再一路拖向远处
   */
  private extendEdge(a: number[], b: number[], color: THREE.Color, k: number, out: number[], outC: number[], outT: number[], at: number) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const L = Math.hypot(d[0], d[1], d[2]) || 1
    const u = d.map((v) => v / L)
    const NEAR = 30
    const FAR = 1500
    const seg = (p: number[], s: number, d0: number, d1: number, k0: number, k1: number) => {
      out.push(p[0] + u[0] * s * d0, p[1] + u[1] * s * d0, p[2] + u[2] * s * d0, p[0] + u[0] * s * d1, p[1] + u[1] * s * d1, p[2] + u[2] * s * d1)
      outC.push(color.r * k0, color.g * k0, color.b * k0, color.r * k1, color.g * k1, color.b * k1)
    }
    for (const [p, s] of [[b, 1], [a, -1]] as [number[], number][]) {
      seg(p, s, 0, NEAR, k * 0.7, k * 0.3)
      seg(p, s, NEAR, FAR, k * 0.3, 0)
      outT.push(at, at + 0.3, at + 0.3, at + 1.3)
    }
  }

  /** 刻度尺上的经纬度读数：每道长刻一个，平放在台面上 */
  private rulerLabels(hx: number, hz: number) {
    const w = this.world!
    const color = this.pal.grid
    // 读数在外框描线经过它所在的刻度时亮起
    const [f0, f1] = BOOT.frame
    const put = (text: string, x: number, z: number, fx: number, fz: number) => {
      const { mesh } = flatLabel(text, 'city', color, 0.34)
      mesh.position.set(x, 0.02, z)
      mesh.userData.boot = f0 + (f1 - f0) * perimeterFrac(fx, fz, hx, hz) + 0.08
      this.frameGroup.add(mesh)
    }
    for (let x = -Math.floor(hx / 10) * 10; x <= hx; x += 10) {
      const { lon } = this.latLon((x / SX + 0.5) * (w.W - 1), 0)
      const t = fmtDeg(lon, 0, 'E', 'W')
      put(t, x, hz + 1.9, x, hz)
      put(t, x, -hz - 1.9, x, -hz)
    }
    for (let z = -Math.floor(hz / 10) * 10; z <= hz; z += 10) {
      const { lat } = this.latLon(0, (z / this.SZ + 0.5) * (w.H - 1))
      const t = fmtDeg(lat, 0, 'N', 'S')
      put(t, -hx - 2.4, z, -hx, z)
      put(t, hx + 2.4, z, hx, z)
    }
  }

  /** 地图后缘竖起的立牌：只有文字（标题、世界名，右侧比例与种子），没有底板。换地名时单独重建 */
  private buildHeader() {
    if (this.header) {
      disposeGroup(this.header)
      this.frameGroup.remove(this.header)
    }
    const width = SX + MARGIN * 2
    if (this.headerCanvas) {
      const c = this.headerCanvas
      this.header = new THREE.Mesh(new THREE.PlaneGeometry(width, (width * c.height) / c.width), textMaterial(canvasTexture(c), 0.85, { side: THREE.DoubleSide }))
      this.header.userData.boot = BOOT.header
      this.frameGroup.add(this.header)
      this.placeHeader()
      return
    }
    const w = this.world!
    const p = this.pal
    const CW = 2400
    const CH = 150
    const cv = document.createElement('canvas')
    cv.width = CW
    cv.height = CH
    const g = cv.getContext('2d')!
    g.textBaseline = 'alphabetic'
    g.fillStyle = p.text
    g.font = `700 54px "Archivo", sans-serif`
    g.fontStretch = 'expanded'
    g.fillText('WORLD MAP', 40, 78)
    g.fontStretch = 'normal'
    g.globalAlpha = 0.7
    const name = worldTitle(w)
    g.font = `600 24px "Archivo", ${lang === 'en' ? 'sans-serif' : cjkFont(lang, true)}`
    g.letterSpacing = '4px'
    g.fillText(lang === 'en' ? name.toUpperCase() : name, 42, 116)
    g.letterSpacing = '0px'
    // 右侧两项读数，右对齐
    const label = (x: number, k: string, v: string) => {
      g.textAlign = 'right'
      g.globalAlpha = 0.6
      g.font = `400 20px "Berkeley Mono", monospace`
      g.fillText(k, x, 52)
      g.globalAlpha = 1
      g.font = `400 34px "Berkeley Mono", monospace`
      g.fillText(v, x, 96)
      g.textAlign = 'left'
    }
    label(CW - 40, 'SEED', w.params.seed.toUpperCase())
    label(CW - 420, 'SCALE', `${Math.round(w.W * w.kmPerCell).toLocaleString('en-US')} KM`)
    g.globalAlpha = 1
    this.header = new THREE.Mesh(new THREE.PlaneGeometry(width, (width * CH) / CW), textMaterial(canvasTexture(cv), 0.75, { side: THREE.DoubleSide }))
    this.header.userData.boot = BOOT.header
    this.frameGroup.add(this.header)
    this.placeHeader()
  }
  /** 立牌浮在线框盒北面立面的上方 */
  private placeHeader() {
    const m = this.header
    if (!m) return
    const height = (m.geometry as THREE.PlaneGeometry).parameters.height
    // 调用方的立牌（图表）以底边为轴向后仰 25°，从常用的俯视角度看过去不至于压得太扁
    const lean = this.headerCanvas ? (25 * Math.PI) / 180 : 0
    const y0 = this.sectionTop() + 0.6
    const z0 = -(this.SZ / 2 + MARGIN) - 1.4
    m.rotation.x = -lean
    m.position.set(0, y0 + (height / 2) * Math.cos(lean), z0 - (height / 2) * Math.sin(lean))
  }

  /**
   * 海岸双线。位置只随世界与垂直夸张重建；每个顶点记下所属陆块，
   * 锁定陆块时只重算颜色（recolorLines），不重建几何
   */
  private buildLines() {
    disposeGroup(this.lineGroup)
    this.coastLines = null
    const f = this.f
    if (!f) return
    const { W, H } = f
    const massOf = (cx: number, cy: number) => {
      const x = Math.min(W - 1, Math.max(0, Math.round(cx)))
      const y = Math.min(H - 1, Math.max(0, Math.round(cy)))
      return f.near[y * W + x]
    }
    let nSeg = 0
    for (const ring of f.coast) if (ring.length >= 6) nSeg += ring.length / 2
    const outerP = new Float32Array(nSeg * 6)
    const innerP = new Float32Array(nSeg * 6)
    /** 每段两个端点各自所属的陆块（取内线上的点，落在陆地一侧） */
    const segMass = new Int32Array(nSeg * 2)
    const coastY = LIFT + 0.03
    let k = 0
    for (const ring of f.coast) {
      const n = ring.length / 2
      if (n < 3) continue
      // 内线：沿法线往陆地一侧偏 0.9 格
      const ix = new Float32Array(n)
      const iy = new Float32Array(n)
      const im = new Int32Array(n)
      for (let i = 0; i < n; i++) {
        const a = (i - 1 + n) % n
        const b = (i + 1) % n
        let nx = -(ring[b * 2 + 1] - ring[a * 2 + 1])
        let ny = ring[b * 2] - ring[a * 2]
        const L = Math.hypot(nx, ny) || 1
        nx /= L
        ny /= L
        const x = ring[i * 2]
        const y = ring[i * 2 + 1]
        const sgn = this.groundAt(x + nx, y + ny) > this.groundAt(x - nx, y - ny) ? 0.9 : -0.9
        ix[i] = x + nx * sgn
        iy[i] = y + ny * sgn
        im[i] = massOf(ix[i], iy[i])
      }
      for (let i = 0; i < n; i++, k++) {
        const j = (i + 1) % n
        const o = k * 6
        outerP[o] = this.toX(ring[i * 2])
        outerP[o + 1] = coastY
        outerP[o + 2] = this.toZ(ring[i * 2 + 1])
        outerP[o + 3] = this.toX(ring[j * 2])
        outerP[o + 4] = coastY
        outerP[o + 5] = this.toZ(ring[j * 2 + 1])
        innerP[o] = this.toX(ix[i])
        innerP[o + 1] = this.heightAt(ix[i], iy[i]) + 0.04
        innerP[o + 2] = this.toZ(iy[i])
        innerP[o + 3] = this.toX(ix[j])
        innerP[o + 4] = this.heightAt(ix[j], iy[j]) + 0.04
        innerP[o + 5] = this.toZ(iy[j])
        segMass[k * 2] = im[i]
        segMass[k * 2 + 1] = im[j]
      }
    }
    const inner = segments(innerP, this.lineMat(null, 1, 0.8))
    const outer = segments(outerP, this.lineMat(null, 1.4))
    this.lineGroup.add(inner, outer)
    this.coastLines = { inner, outer, segMass }
    this.recolorLines()
    this.buildBorders()
  }

  /** 行政界线（区域图）：贴着地形画，国界用强调色，省界、地级界依次更暗；海上断续线描出每段的轮廓 */
  private buildBorders() {
    const a = this.world?.admin
    if (!a) return
    const p = this.pal
    const lift = 0.05
    const styles: [AdminBorder['kind'], THREE.Color, number, number][] = [
      ['prefecture', linear(p.land).multiplyScalar(0.45), 0.7, 0.45],
      ['province', linear(p.land).multiplyScalar(0.9), 1.1, 0.8],
      ['national', linear(p.accent).multiplyScalar(1.5), 1.8, 1],
    ]
    const push = (pos: number[], pts: number[], closed: boolean) => {
      const n = pts.length / 2
      for (let i = 0; i + (closed ? 0 : 1) < n; i++) {
        const j = (i + 1) % n
        pos.push(this.toX(pts[2 * i]), this.heightAt(pts[2 * i], pts[2 * i + 1]) + lift, this.toZ(pts[2 * i + 1]))
        pos.push(this.toX(pts[2 * j]), this.heightAt(pts[2 * j], pts[2 * j + 1]) + lift, this.toZ(pts[2 * j + 1]))
      }
    }
    // 国界与断续线标为霓虹：片头片尾按 setIntro 的 neon 进度像灯管通电一样闪着亮起、熄灭
    for (const [kind, color, width, opacity] of styles) {
      const pos: number[] = []
      for (const b of a.borders) if (b.kind === kind) push(pos, b.pts, false)
      if (!pos.length) continue
      const m = this.lineMat(color, width, opacity)
      m.userData.neon = kind === 'national'
      this.lineGroup.add(segments(pos, m))
    }
    const claims: number[] = []
    for (const r of a.claims) push(claims, r, true)
    if (claims.length) {
      const m = this.lineMat(linear(p.accent).multiplyScalar(1.5), 1.6)
      m.userData.neon = true
      this.lineGroup.add(segments(claims, m))
    }
  }

  /** 按锁定的陆块给海岸线上色 */
  private recolorLines() {
    const c = this.coastLines
    if (!c) return
    const p = this.pal
    const land = linear(p.land).multiplyScalar(p.glow)
    const acc = linear(p.accent)
    const sel = this.selected
    // 第一次建颜色缓冲，之后原地改写再标记上传
    const paint = (line: LineSegments2, k: number, kHot: number) => {
      const geo = line.geometry as LineSegmentsGeometry
      const attr = geo.attributes.instanceColorStart as THREE.InterleavedBufferAttribute | undefined
      const mass = c.segMass
      const out = attr ? (attr.data.array as Float32Array) : new Float32Array(mass.length * 3)
      for (let i = 0; i < mass.length; i++) {
        const hot = sel >= 0 && mass[i] === sel
        const col = hot ? acc : land
        const g = hot ? kHot : k
        out[i * 3] = col.r * g
        out[i * 3 + 1] = col.g * g
        out[i * 3 + 2] = col.b * g
      }
      if (attr) attr.data.needsUpdate = true
      else geo.setColors(out)
    }
    paint(c.outer, 0.6, 0.85)
    paint(c.inner, 0.25, 0.4)
    this.dirty = true
  }

  /** 平铺在台面上的地名：大陆与岛屿、海洋、城市；按优先级贪心避让 */
  private buildLabels() {
    const job = ++this.labelJob
    const run = () => {
      if (job !== this.labelJob || !this.world) return
      this.clearLabels()
      const w = this.world
      const cs = SX / (w.W - 1)
      const p = this.pal
      type Cand = { text: string; style: LabelStyle; cx: number; cy: number; size: number; color: string; dot?: boolean }
      const cands: Cand[] = []
      const lands = w.labels.filter((l) => l.kind === 'continent' || l.kind === 'island').sort((a, b) => b.weight - a.weight)
      for (const l of lands.slice(0, 24)) {
        const size = Math.min(2.2, Math.max(0.5, l.span * cs * (l.kind === 'continent' ? 0.07 : 0.1)))
        cands.push({ text: placeName(l), style: l.kind === 'continent' ? 'continent' : 'land', cx: l.x, cy: l.y, size, color: p.text })
      }
      const seas = w.labels.filter((l) => l.kind === 'ocean' || l.kind === 'sea').sort((a, b) => b.weight - a.weight)
      for (const l of seas.slice(0, 10))
        cands.push({ text: placeName(l), style: 'sea', cx: l.x, cy: l.y, size: l.kind === 'ocean' ? 1.1 : 0.7, color: p.grid })
      const annotated = new Set(this.annotatedCities())
      const cities = w.labels.filter((l) => isSettlement(l) && !annotated.has(l)).sort((a, b) => b.weight - a.weight)
      for (const l of cities.slice(0, 32))
        cands.push({ text: placeName(l), style: l.kind === 'capital' ? 'capital' : 'city', cx: l.x, cy: l.y, size: l.kind === 'capital' ? 0.5 : 0.38, color: p.text, dot: true })
      const taken: [number, number, number, number][] = []
      const hit = (b: [number, number, number, number]) => taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])
      const cityDots: number[] = []
      for (const c of cands) {
        const { mesh, w: lw, h: lh } = flatLabel(c.text, c.style, c.color, c.size)
        let x = this.toX(c.cx)
        const z = this.toZ(c.cy)
        // 城市：字在点的右边
        if (c.dot) x += lw / 2 + 0.25
        const box: [number, number, number, number] = [x - lw / 2, z - lh * 0.35, x + lw / 2, z + lh * 0.35]
        if (hit(box)) {
          disposeGroup(mesh)
          continue
        }
        taken.push(box)
        mesh.position.set(x, 0, z)
        const dy = c.style === 'continent' ? 0.25 : 0.12
        mesh.position.y = this.heightAt(c.cx, c.cy) + dy
        this.placed.push({ obj: mesh, cx: c.cx, cy: c.cy, dy })
        this.labelGroup.add(mesh)
        if (c.dot) cityDots.push(c.cx, c.cy)
      }
      // 城市位置：平放的小十字（各自一个对象、共用材质，垂直夸张变化时随地名一起改高度）
      const r = 0.22
      const cross = [-r, 0, 0, r, 0, 0, 0, 0, -r, 0, 0, r]
      const mark = this.lineMat(linear(p.text).multiplyScalar(0.9), 1.2)
      for (let i = 0; i < cityDots.length; i += 2) {
        const m = segments(cross, mark)
        m.position.set(this.toX(cityDots[i]), 0, this.toZ(cityDots[i + 1]))
        m.position.y = this.heightAt(cityDots[i], cityDots[i + 1]) + 0.08
        this.placed.push({ obj: m, cx: cityDots[i], cy: cityDots[i + 1], dy: 0.08 })
        this.labelGroup.add(m)
      }
      this.labelGroup.visible = this.opts.labels
      this.dirty = true
    }
    // 等界面字体（Archivo 加宽）到位再画，否则贴图里是回退字体
    void Promise.all([document.fonts.load('600 64px "Archivo"'), document.fonts.load('500 20px "Berkeley Mono"')]).then(run, run)
  }
  private clearLabels() {
    disposeGroup(this.labelGroup)
    this.placed = []
  }

  /** 引线标注的城市：重要度最高的几座 */
  private annotatedCities() {
    const w = this.world
    if (!w) return []
    const cities = w.labels.filter(isSettlement)
    // 区域图指定了要标的城市（如中国的首都与直辖市）就只标这些
    const chosen = cities.filter((l) => l.anno)
    if (chosen.length) return chosen
    return cities.sort((a, b) => b.weight - a.weight).slice(0, ANNO_CITIES)
  }

  /**
   * 图纸式引线标注：城市是地面十字 + 竖直引线 + 折线 + 文字；
   * 最大几块陆块的最高峰另带一道从海平面量到峰顶的高程尺寸线
   */
  private buildAnnotations() {
    this.billboards = []
    disposeGroup(this.annoGroup)
    const w = this.world
    const f = this.f
    if (!w || !f) return
    const p = this.pal
    const leader = this.lineMat(linear(p.text).multiplyScalar(0.8), 1.2)
    const dim = this.lineMat(linear(p.grid).multiplyScalar(1.1), 1.2)
    const marks = this.lineMat(linear(p.text).multiplyScalar(0.9), 1.2)
    const ground: number[] = []
    const place = (g: THREE.Group, x: number, y: number, z: number) => {
      g.position.set(x, y, z)
      this.billboards.push(g)
      this.annoGroup.add(g)
    }
    const fmtLL = (cx: number, cy: number) => {
      const { lat, lon } = this.latLon(cx, cy)
      return `${fmtDeg(lat, 1, 'N', 'S')} ${fmtDeg(lon, 1, 'E', 'W')}`
    }
    // 引线高度错开三档，减少相邻标注的文字互相压住；指定了城市时（如北京、天津这样挨着的直辖市）错得更开
    const cities = this.annotatedCities()
    const chosen = cities.some((l) => l.anno)
    cities.forEach((l, i) => {
      const x = this.toX(l.x)
      const z = this.toZ(l.y)
      const y = this.heightAt(l.x, l.y) + 0.03
      groundMark(x, y, z, ground)
      const e = w.elevation[Math.round(l.y) * w.W + Math.round(l.x)]
      const sub = `${fmtLL(l.x, l.y)} · ${Math.max(0, Math.round(e * 1000))} M`
      place(annotation({ title: placeName(l), sub, lift: chosen ? 4.5 + (i % 2) * 5 : 4.5 + (i % 3) * 2.6 }, p.text, p.grid, leader), x, y, z)
    })
    const peaks = f.masses
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => m.peak > 0.6)
      .sort((a, b) => b.m.cells - a.m.cells)
      .slice(0, ANNO_PEAKS)
    for (const { m, i } of peaks) {
      // 有实测山峰（区域图）就标这块陆地上最高的实测山峰：名字与实测高程
      const real = this.highestPeak(i)
      const px = real ? real.x : m.peakX
      const py = real ? real.y : m.peakY
      const x = this.toX(px)
      const z = this.toZ(py)
      const top = this.heightAt(px, py)
      const metres = real ? real.elev * 1000 : Math.round(m.peak * 1000)
      const title = `${metres.toLocaleString('en-US', { maximumFractionDigits: 2 })} M`
      const named = real ?? this.nearestLabel(px, py, 'range')
      const sub = `${named ? placeName(named) + ' · ' : ''}${fmtLL(px, py)}`
      place(annotation({ title, sub, lift: 3.5, dimension: top }, p.grid, p.text, dim), x, top, z)
    }
    this.annoGroup.add(segments(ground, marks))
    this.faceCamera()
  }

  /** 某块陆地上最高的实测山峰（没有实测山峰时为 null） */
  private highestPeak(mass: number) {
    const w = this.world!
    const f = this.f!
    let best: NonNullable<World['peaks']>[number] | null = null
    for (const pk of w.peaks ?? []) {
      const i = Math.round(pk.y) * f.W + Math.round(pk.x)
      if (f.near[i] !== mass) continue
      if (!best || pk.elev > best.elev) best = pk
    }
    return best
  }

  /** 离格点最近的某类地名（在一定范围内） */
  private nearestLabel(cx: number, cy: number, kind: World['labels'][number]['kind']) {
    const w = this.world!
    let best: World['labels'][number] | null = null
    let bd = (w.W / 12) ** 2
    for (const l of w.labels) {
      if (l.kind !== kind) continue
      const d = (l.x - cx) ** 2 + (l.y - cy) ** 2
      if (d < bd) (bd = d), (best = l)
    }
    return best
  }

  /**
   * 引线标注绕竖轴转向镜头；文字面片再绕自身底边后仰，正对镜头（引线保持竖直）。
   * 引线与文字按镜头距离缩放：拉近时不至于占满画面，拉远时不至于小到看不清
   */
  private faceCamera() {
    const c = this.camera.position
    for (const g of this.billboards) {
      const dx = c.x - g.position.x
      const dy = c.y - g.position.y
      const dz = c.z - g.position.z
      const flat = Math.hypot(dx, dz)
      g.rotation.y = Math.atan2(dx, dz)
      const text = g.userData.text as THREE.Object3D
      text.rotation.x = -Math.atan2(dy, flat)
      const k = Math.min(1.1, Math.max(0.22, Math.hypot(flat, dy) / ANNO_DIST))
      ;(g.userData.tag as THREE.Object3D).scale.setScalar(k)
    }
  }

  // —— 每帧 ——
  private resize() {
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    if (!w || !h) return
    const pr = this.fixedPr ?? Math.min(window.devicePixelRatio || 1, 2)
    this.renderer.setPixelRatio(pr)
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    this.composer.setPixelRatio(pr)
    this.composer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2())
    for (const m of this.lineMats()) {
      m.resolution.copy(size)
      m.linewidth = (m.userData.width as number) * pr
    }
    this.dirty = true
  }

  /** 每个 rAF：处理悬停与时钟，需要时才画一帧 */
  private tick() {
    if (this.controls.update()) this.dirty = true
    // 拾取只在光标动过之后做一次
    if (this.pointerMoved && this.pointer && this.world) {
      this.pointerMoved = false
      const c = this.pick(this.pointer.x, this.pointer.y)
      if (c) {
        this.hover(this.massOfCell(c))
        const { lat, lon } = this.latLon(c.x, c.y)
        this.hud.setDestination(lat, lon)
      } else this.hover(-1)
    }
    this.hud.tick()
    if (!this.revealDone || this.bootAt !== null) this.dirty = true
    if (this.dirty) {
      this.dirty = false
      this.render()
    }
  }

  private render() {
    if (this.bootAt !== null) {
      const t = this.clock.getElapsedTime() - this.bootAt
      this.applyBoot(t * BOOT_SPEED)
      this.floor.uniforms.uReach.value = smoothstep(0, 1, t / FLOOR_S) * FLOOR_FULL
      if (t * BOOT_SPEED > BOOT_LEN + 0.5 && t > FLOOR_S) {
        this.applyBoot(1e6)
        this.floor.uniforms.uReach.value = 1e6
        this.bootAt = null
      }
    }
    // 开场：地形从后往前铺开，线与地名随后淡入（进入动画在播时，图框与线框盒交给它）
    if (!this.revealDone) {
      const rv = Math.min(1, (this.clock.getElapsedTime() - this.revealAt) / REVEAL_S)
      this.terrain.uniforms.uReveal.value = 1 - Math.pow(1 - rv, 3)
      // 线与文字面片（不论在哪个组里）一起淡入
      const fadeIn = smoothstep(0.55, 1, rv)
      const groups = this.bootAt !== null ? [this.lineGroup, this.labelGroup, this.annoGroup] : [this.scene]
      for (const g of groups)
        g.traverse((c) => {
          const mat = (c as THREE.Mesh).material
          if (mat instanceof LineMaterial) mat.opacity = fadeIn * ((mat.userData.baseOpacity as number | undefined) ?? 1)
          else if (mat instanceof THREE.MeshBasicMaterial && mat.map) mat.opacity = fadeIn
        })
      this.annoGroup.visible = rv >= 1
      if (rv >= 1) this.revealDone = true
    }
    this.faceCamera()
    this.composer.render()
  }
}
