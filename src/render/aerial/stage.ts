import * as THREE from 'three'
import { GpuTimer } from './gpuTimer'

/**
 * 三维视图（世界沙盘、聚落沙盘）共用的画布底座：渲染器的配置、画布随容器调整、
 * 移动中渲染缩放的自适应、性能读数浮层。两个场景的渲染循环不同（持续出帧、按需出帧），各自调用这些部件。
 */

/**
 * 建渲染器并挂进容器。抗锯齿在后期管线的 MSAA 场景目标与时间累积里做，色调映射与调色在终合成里做，画布本身都不需要；
 * 保留绘制缓冲：按需渲染停下后画面留在画布上，导出图片直接读。阴影贴图只在太阳或场景变化时重画（由场景置 needsUpdate）
 */
export function createCanvasRenderer(container: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true })
  // 取着色器的编译日志会等编译做完、卡住主线程：只在开发时查
  renderer.debug.checkShaderErrors = import.meta.env.DEV
  renderer.toneMapping = THREE.NoToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.setClearColor(0x000000, 0)
  const timer = new GpuTimer(renderer.getContext() as WebGL2RenderingContext)
  container.appendChild(renderer.domElement)
  return { renderer, timer }
}

/**
 * 上下文丢失后的恢复（显卡驱动重置、标签页太多被回收、从往返缓存回来）。贴图与缓冲由 three.js 在恢复后重新上传，
 * "画出来的"东西（阴影贴图、烘焙的渲染目标、环境图）内容全没了，要各场景在 restore 里重画；
 * 这里做各场景共同的部分：拦下丢失事件的默认行为（否则不会有恢复事件）、重置 GPU 计时；
 * 页面卸下（刷新、离开）时主动交还上下文——浏览器回收旧页面的有延迟，新页面紧接着再建几个大画布会因显存不足、
 * 或累积到上限而丢失上下文——从往返缓存回来时再要回来。
 * three.js 自己的恢复处理先注册、先执行，轮到 restore 时渲染器已经可用。返回解除监听的函数
 */
export function watchContext(renderer: THREE.WebGLRenderer, restore: () => void, timer?: GpuTimer): () => void {
  const el = renderer.domElement
  const onLost = (e: Event) => e.preventDefault()
  const onRestored = () => {
    timer?.reset()
    restore()
  }
  el.addEventListener('webglcontextlost', onLost)
  el.addEventListener('webglcontextrestored', onRestored)
  const onHide = () => renderer.forceContextLoss()
  const onShow = (e: PageTransitionEvent) => {
    if (e.persisted) renderer.forceContextRestore()
  }
  window.addEventListener('pagehide', onHide)
  window.addEventListener('pageshow', onShow)
  return () => {
    el.removeEventListener('webglcontextlost', onLost)
    el.removeEventListener('webglcontextrestored', onRestored)
    window.removeEventListener('pagehide', onHide)
    window.removeEventListener('pageshow', onShow)
  }
}

/**
 * 画布按容器尺寸调整，相机跟着换宽高比。像素比取设备的，不超过 maxRatio；画面小于约 90 万 CSS 像素时（手机、小窗）
 * 上限按面积放宽、总像素数不变：小屏的像素密，按大屏的上限渲染会发糊。返回渲染目标的物理像素尺寸与像素比；
 * 容器隐藏（v-show 时报 0×0）时什么也不做、返回 null：保留现有渲染目标，切回来不必整套重建
 */
export function fitCanvas(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, container: HTMLElement, maxRatio: number): { w: number; h: number; pr: number } | null {
  const w = container.clientWidth
  const h = container.clientHeight
  if (w === 0 || h === 0) return null
  const pr = Math.min(window.devicePixelRatio, maxRatio * Math.max(1, Math.sqrt(9e5 / (w * h))))
  renderer.setPixelRatio(pr)
  renderer.setSize(w, h, false)
  renderer.domElement.style.width = w + 'px'
  renderer.domElement.style.height = h + 'px'
  camera.aspect = w / Math.max(1, h)
  camera.updateProjectionMatrix()
  return { w: Math.round(w * pr), h: Math.round(h * pr), pr }
}

/**
 * 移动中的渲染缩放：按一帧的实测耗时 ms（那一帧用的缩放是 scale）向目标帧时 targetMs 靠拢，留 12% 余量。
 * 像素数与缩放的平方成正比；超时就快降、有余量时慢升，避免来回抖。结果在 [minScale, 1] 之间
 */
function adaptMotionScale(current: number, ms: number, scale: number, targetMs: number, minScale: number): number {
  const want = scale * Math.sqrt((targetMs * 0.88) / Math.max(ms, 0.1))
  const k = want < current ? 0.5 : 0.15
  return Math.min(1, Math.max(minScale, current + (want - current) * k))
}

/**
 * 没有 GPU 计时扩展时（Safari、Firefox、多数手机）把帧间隔换算成 adaptMotionScale 用的耗时。
 * 帧间隔受垂直同步限制，准时出帧也等于一整个刷新间隔，直接拿来用会被当成偏慢、一路缩到最小：
 * 准时的按略有余量算（缩放慢慢升回去），迟到的按实际间隔算（封顶，免得一次卡顿就缩掉一大截）
 */
function intervalCost(interval: number, targetMs: number): number {
  return interval <= targetMs * 1.2 ? (targetMs * 0.88) / 1.02 ** 2 : Math.min(interval, targetMs * 1.6)
}

/** 帧间隔超过这么多毫秒的算停顿（切走页签、长任务） */
const STALL = 400

/** 移动中的渲染缩放（value），连同"缩到底仍然卡"的判断。两座沙盘各有一个 */
export class MotionScaler {
  value = 1
  private slow = 0

  /**
   * 记一帧移动中的耗时：ms 是那一帧的 GPU 耗时（interval 时是帧间隔），scale 是它用的缩放。
   * 返回 true 时该降画质了
   */
  feed(ms: number, scale: number, o: { target: number; min: number; interval?: boolean }): boolean {
    // 停顿不拿来调缩放；但接连都这么长就是跑不动，照样记账
    const stalled = !!o.interval && ms > STALL
    if (!stalled) this.value = adaptMotionScale(this.value, o.interval ? intervalCost(ms, o.target) : ms, scale, o.target, o.min)
    return this.tooSlow(ms, stalled || scale <= o.min + 0.03)
  }

  /**
   * 缩放降到底（atMin）仍明显卡（一帧超过 30 毫秒）时累计，持续一阵才算真的跑不动；偶尔的卡顿会消掉。
   * 按耗时计：三十毫秒一帧的要五十帧（一秒半），越慢的帧占得越多，但单独一帧最多占五分之一（一次停顿不算数）
   */
  private tooSlow(ms: number, atMin: boolean): boolean {
    this.slow = ms > 30 && atMin ? this.slow + Math.min(10, ms / 30) : Math.max(Math.min(0, this.slow), this.slow - 2)
    if (this.slow < 50) return false
    // 换档后要重编着色器，先放过几帧
    this.slow = -20
    return true
  }
}

/** 性能读数浮层（P 键开关）：每半秒刷新一次帧率、画布尺寸与各 pass 的 GPU 耗时 */
export class PerfOverlay {
  private el: HTMLDivElement | null = null
  private frames = 0
  private t0 = 0

  constructor(
    private container: HTMLElement,
    private timer: GpuTimer,
  ) {}

  /** 移走浮层（场景释放时） */
  dispose() {
    this.el?.remove()
    this.el = null
  }

  /** 打开或关上；打开时 GPU 计时改为逐 pass */
  toggle() {
    if (this.el) {
      this.el.remove()
      this.el = null
      this.timer.detail = false
      return
    }
    const el = document.createElement('div')
    el.className = 'perf'
    el.textContent = '…'
    this.container.appendChild(el)
    this.el = el
    this.timer.detail = true
    this.timer.ms.clear()
    this.frames = 0
    this.t0 = performance.now()
  }

  /** 每出一帧调用一次。head：第一行在帧率与画布尺寸之后的说明；extra：GPU 读数之前另加的行 */
  tick(canvas: HTMLCanvasElement, head: () => string, extra: () => string[] = () => []) {
    if (!this.el) return
    this.frames++
    const now = performance.now()
    if (now - this.t0 < 500) return
    const tm = this.timer
    const rows = [...tm.ms].filter(([, v]) => v >= 0.05).map(([k, v]) => `${k.padEnd(8, '　')} ${v.toFixed(2).padStart(6)} ms`)
    this.el.textContent = [
      `${((this.frames * 1000) / (now - this.t0)).toFixed(0)} fps · ${canvas.width}×${canvas.height}${head()}`,
      ...extra(),
      ...(tm.supported ? [`GPU ${tm.total.toFixed(1)} ms`, ...rows] : ['GPU n/a']),
    ].join('\n')
    this.frames = 0
    this.t0 = now
  }
}

const navTmp = { offset: new THREE.Vector3(), fwd: new THREE.Vector3(), move: new THREE.Vector3(), sph: new THREE.Spherical() }

/**
 * 键盘导航的一步（按键由 render/keys.ts 的 navKey 映射成动作，held 是按住的那些）：
 * 前后左右沿镜头朝向在地面上的投影平移视点与镜头，速度与视距成正比；左转右转、俯仰在视点周围的球坐标里改，
 * 俯角限制在 polar 之间。fast（按住 Shift）时三倍速。推拉不在这里做（两个场景的缩放方式不同）：
 * 返回推拉的方向，+1 拉远、-1 推近、0 不动。不调 lookAt
 */
export function keyNavStep(held: ReadonlySet<string>, cam: THREE.Camera, target: THREE.Vector3, dt: number, fast: boolean, polar: readonly [number, number]): number {
  const { offset, fwd, move, sph } = navTmp
  offset.copy(cam.position).sub(target)
  const k = fast ? 3 : 1
  fwd.set(-offset.x, 0, -offset.z).normalize()
  move.set(0, 0, 0)
  if (held.has('forward')) move.add(fwd)
  if (held.has('back')) move.sub(fwd)
  const side = +held.has('right') - +held.has('left')
  move.x -= fwd.z * side
  move.z += fwd.x * side
  if (move.lengthSq()) {
    move.normalize().multiplyScalar(offset.length() * 0.9 * k * dt)
    target.add(move)
    cam.position.add(move)
  }
  const turn = (+held.has('turnLeft') - +held.has('turnRight')) * 1.2 * k * dt
  const tilt = (+held.has('tiltDown') - +held.has('tiltUp')) * 0.8 * k * dt
  if (turn || tilt) {
    sph.setFromVector3(offset)
    sph.theta += turn
    sph.phi = Math.min(polar[1], Math.max(polar[0], sph.phi + tilt))
    cam.position.setFromSpherical(sph).add(target)
  }
  return +held.has('zoomOut') - +held.has('zoomIn')
}
