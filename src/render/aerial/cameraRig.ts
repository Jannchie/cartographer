import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { isTypingTarget, navKey } from '../keys'
import { keyNavStep } from './stage'
import { smoother } from './tour'

/**
 * 沙盘的镜头（世界、聚落共用）：OrbitControls 管拖动（转动、平移、双指），其余在这里：
 *
 * - 滚轮缩放：以光标所指的表面为锚点做相似变换（锚点留在光标下），缩放量按指数滑行，不一格一格地跳；
 *   推近以到锚点的距离为限，不会一头扎进墙里。
 * - 视点落地：每帧把轨道中心移到视线与地面的交点（沿视线移动，画面不变）。
 *   平移越过起伏的地形、缩放到屋顶之后，转动的支点始终是画面中心看到的那块地面。
 * - 避障：镜头不得低于表面高度场的包络（见 heightField.ts）加一段余量，被挡时绕视点抬高俯角。
 *   包络随位置连续变化，镜头贴近建筑时是沿着墙滑上屋顶；近平面按余量取，余量之内没有几何体。
 * - 边界：视点不出沙盘四周一小圈，沙盘拖不出画面。
 * - 键盘：方向键 / WASD 平移，Q / E 转，PageUp / PageDown 俯仰，+ / − 缩放，Home 回到全景，Shift 加速。
 * - 双击：飞到所指的位置并推近。
 * - 界面按钮：home（全景，按画布的宽高比把整个沙盘收进画面）、toggleTop（俯视与斜视互换）、north（转回正北）、zoomBy。
 *   停在全景时画布变了尺寸就重新取景；用户动过镜头之后不再动它。
 */

export interface RigWorld {
  /** 地面（地形与水面）的高度，世界坐标；沙盘范围外返回桌面高度 */
  ground(x: number, z: number): number
  /** 地面之上的东西（建筑、树冠）：某处的包络高度；沿视线求交，没有交点返回负数 */
  field: {
    ceiling(x: number, z: number): number
    raycast(o: THREE.Vector3, d: THREE.Vector3, tMax: number, stride?: number): number
  }
  /** 沙盘的半宽、半深（世界单位），桌面高度与最高处 */
  hx: number
  hz: number
  floor: number
  top: number
  /** 世界单位 / 米 */
  K: number
}

export interface RigView {
  /** 视点（世界坐标，落在地面上）、镜头到视点的距离、方位角与俯角（弧度） */
  x: number
  z: number
  dist: number
  azimuth: number
  pitch: number
}

/** 视点可以超出沙盘边缘的距离（世界单位） */
const PAN_MARGIN = 0.5
/** 镜头到轨道中心的最近距离、滚轮推近时到锚点的最近距离（米） */
const MIN_ORBIT = 10
const MIN_APPROACH = 10
const MAX_DIST = 320
/** 俯角下限对应的极角：接近平视，实际的下限由避障的离地余量决定 */
const MAX_POLAR = Math.PI * 0.492
const MIN_POLAR = 0.02
/** 镜头前方这段距离（米）内的视线不得被挡；画面四角的方向上查得短些 */
const BLOCK_NEAR = 30
const BLOCK_CORNER = 8
/** 全景的俯角（度）；俯视按钮在正俯视与它之间切换。竖屏上沙盘的宽度先顶满，抬高俯角让它在画面里占得高一些 */
const HOME_PITCH = { wide: 45, tall: 62 }
/** 极角小于它算正在俯视 */
const TOP_POLAR = 0.16
/** 全景时沙盘四周留出的画面比例（左右、上、下）：上下有页签与按钮 */
const FIT = { x: 0.89, up: 0.84, down: 0.9 }

/** 60 fps 时松手后的惯性每帧衰减的比例 */
const DAMPING = 0.09

export class CameraRig {
  private lastUpdate = 0
  readonly controls: OrbitControls
  /** 是否响应键盘（舞台可见时） */
  enabled = false
  /** 用户动了镜头（拖动、滚轮、按键、双击）：自动运镜据此让出 */
  onUserInput: (() => void) | null = null
  /** 镜头朝向变了（界面的指北针）：方位角（度，0 为朝北）与是否俯视 */
  onView: ((deg: number, top: boolean) => void) | null = null
  private shownView = ''
  /** 停在全景：画布尺寸变了要重新取景 */
  private atHome = true
  private world: RigWorld | null = null
  /** 待滑行的缩放量（对数，正为拉远）与锚点 */
  private zoom = { log: 0, anchor: null as THREE.Vector3 | null, x: -1, y: -1 }
  private held = new Set<string>()
  private fast = false
  private flight: { t: number; dur: number; t0: THREE.Vector3; t1: THREE.Vector3; s0: THREE.Spherical; s1: THREE.Spherical } | null = null
  private ray = new THREE.Raycaster()
  private ndc = new THREE.Vector2()
  private v = {
    a: new THREE.Vector3(),
    b: new THREE.Vector3(),
    c: new THREE.Vector3(),
    right: new THREE.Vector3(),
    up: new THREE.Vector3(),
    ray: new THREE.Vector3(),
    sph: new THREE.Spherical(),
  }
  private disposers: (() => void)[] = []

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    private dom: HTMLElement,
    private wake: () => void,
  ) {
    // 滚轮先于 OrbitControls 接手（同一元素上按注册顺序触发）：它自带的缩放不平滑，贴近时会穿过光标下的建筑
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1
      // 触控板的捏合（带 ctrl）给的量很小
      const d = Math.max(-240, Math.min(240, e.deltaY * unit)) * (e.ctrlKey ? 4 : 1)
      const z = this.zoom
      if (!z.anchor || Math.hypot(e.clientX - z.x, e.clientY - z.y) > 3) {
        z.anchor = this.anchorAt(e.clientX, e.clientY)
        z.x = e.clientX
        z.y = e.clientY
      }
      z.log += d * 0.0011
      this.flight = null
      this.taken()
      this.wake()
    }
    dom.addEventListener('wheel', onWheel, { passive: false })
    this.controls = new OrbitControls(camera, dom)
    const c = this.controls
    c.enableDamping = true
    c.dampingFactor = DAMPING
    c.maxPolarAngle = MAX_POLAR
    c.minPolarAngle = MIN_POLAR
    c.maxDistance = MAX_DIST
    c.screenSpacePanning = false
    // 双指缩放仍由它处理（向双指中点推近）
    c.zoomToCursor = true
    c.addEventListener('change', this.wake)
    const onStart = () => {
      this.flight = null
      this.zoom.anchor = null
      this.taken()
    }
    c.addEventListener('start', onStart)
    const onDbl = (e: MouseEvent) => {
      const p = this.anchorAt(e.clientX, e.clientY)
      if (!p || !this.world) return
      this.taken()
      this.flyTo(p, this.distance * 0.42)
    }
    dom.addEventListener('dblclick', onDbl)
    const onKey = (e: KeyboardEvent) => {
      this.fast = e.shiftKey
      if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e)) return
      if (e.key === 'Home') {
        e.preventDefault()
        this.home()
        return
      }
      const k = navKey(e)
      if (!k) return
      e.preventDefault()
      this.held.add(k)
      this.flight = null
      this.taken()
      this.wake()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      this.fast = e.shiftKey
      const k = navKey(e)
      if (k) this.held.delete(k)
    }
    const onBlur = () => this.held.clear()
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    this.disposers.push(() => {
      dom.removeEventListener('wheel', onWheel)
      dom.removeEventListener('dblclick', onDbl)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    })
  }

  get target() {
    return this.controls.target
  }

  private get homePitch() {
    const k = Math.min(1, Math.max(0, (1.1 - this.camera.aspect) / 0.4))
    return ((HOME_PITCH.wide + (HOME_PITCH.tall - HOME_PITCH.wide) * k) * Math.PI) / 180
  }

  /** 镜头到轨道中心的距离（世界单位） */
  get distance() {
    return this.camera.position.distanceTo(this.controls.target)
  }

  /** 有按键按着、缩放在滑行或正在飞行 */
  get moving() {
    return this.held.size > 0 || this.zoom.log !== 0 || !!this.flight
  }

  /** 镜头离周围表面的余量（世界单位）：近平面、对焦的下限据此取 */
  get clearance() {
    const w = this.world
    if (!w) return 0.05
    return Math.min(4, Math.max(1.2, (this.distance / w.K) * 0.045)) * w.K
  }

  setWorld(w: RigWorld | null) {
    this.world = w
    // 最近距离由这里自己管（带缓动）；控件里的下限只防止双指缩到零
    if (w) this.controls.minDistance = MIN_ORBIT * w.K * 0.5
    this.zoom.anchor = null
    this.zoom.log = 0
    this.flight = null
    // 沙盘的大小、高矮变了：停在全景的重新取景
    if (w && this.atHome) this.home(false)
  }

  clearKeys() {
    this.held.clear()
  }

  /** 用户动了镜头 */
  private taken() {
    this.atHome = false
    this.onUserInput?.()
  }

  /** 镜头相对视点的球坐标 */
  private pose(out = new THREE.Spherical()) {
    return out.setFromVector3(this.v.a.copy(this.camera.position).sub(this.controls.target))
  }

  /** 从现在的镜头飞到视点 t1、球坐标 s1；角度取近的一侧转 */
  private fly(t1: THREE.Vector3, s1: THREE.Spherical, dur: number) {
    const t0 = this.controls.target.clone()
    const s0 = this.pose()
    const TAU = Math.PI * 2
    s1.theta = s0.theta + ((((s1.theta - s0.theta + Math.PI) % TAU) + TAU) % TAU) - Math.PI
    this.flight = { t: 0, dur, t0, t1, s0, s1 }
    this.zoom.log = 0
    this.held.clear()
    this.wake()
  }

  /** 飞到某处，停在 dist 之外；朝向不变 */
  flyTo(p: THREE.Vector3, dist: number) {
    this.atHome = false
    const s = this.pose()
    s.radius = Math.max(MIN_ORBIT * (this.world?.K ?? 1) * 1.6, dist)
    this.fly(p.clone(), s, 0.8)
  }

  /** 转回正北 */
  north() {
    this.taken()
    const s = this.pose()
    s.theta = 0
    this.fly(this.controls.target.clone(), s, 0.6)
  }

  /** 正俯视与斜视互换：视点与距离不变 */
  toggleTop() {
    this.taken()
    const s = this.pose()
    s.phi = s.phi < TOP_POLAR ? Math.PI / 2 - this.homePitch : MIN_POLAR
    this.fly(this.controls.target.clone(), s, 0.7)
  }

  /** 以画面中心推近（k > 1）或拉远，带滑行 */
  zoomBy(k: number) {
    this.taken()
    this.flight = null
    this.zoom.anchor = null
    this.zoom.x = this.zoom.y = -1
    this.zoom.log -= Math.log(k)
    this.wake()
  }

  /** 回到全景；animate 时飞过去 */
  home(animate = true) {
    this.onUserInput?.()
    this.atHome = true
    const { target, s } = this.overview()
    if (animate && this.world) this.fly(target, s, 0.9)
    else {
      this.flight = null
      this.zoom.log = 0
      this.controls.target.copy(target)
      this.camera.position.setFromSpherical(s).add(target)
      this.camera.lookAt(target)
      this.wake()
    }
  }

  /** 画布的宽高比变了（相机已更新）：停在全景时重新取景 */
  resized() {
    if (this.atHome && !this.flight) this.home(false)
  }

  /** 离开全景（自动运镜接管时）：之后画布变化不再重新取景 */
  release() {
    this.atHome = false
    this.flight = null
    this.zoom.log = 0
  }

  /**
   * 全景的视点与球坐标：朝北、俯角固定，把沙盘的八个角都收进画面的最近距离。
   * 视点给定时，每个角要求的距离有闭式解（深度乘视角的正切不小于横、纵偏移）；视点沿进深方向试一排，取上下匀称的
   */
  private overview() {
    const w = this.world
    const hx = (w?.hx ?? 50) + 1.5
    const hz = (w?.hz ?? 31) + 1.5
    const y0 = w?.floor ?? -4
    const y1 = w?.top ?? 3
    const tan = Math.tan((this.camera.fov * Math.PI) / 360)
    const sin = Math.sin(this.homePitch)
    const cos = Math.cos(this.homePitch)
    let best = Infinity
    let dist = MAX_DIST
    let at = 0
    for (let k = -40; k <= 40; k++) {
      const tz = (k / 40) * hz * 0.8
      let r = 0
      for (const y of [y0, y1])
        for (const z of [-hz - tz, hz - tz]) {
          const depth = y * sin + z * cos
          const up = y * cos - z * sin
          r = Math.max(r, depth + hx / (tan * this.camera.aspect * FIT.x), depth + (up > 0 ? up / FIT.up : -up / FIT.down) / tan)
        }
      // 近的一边宽度顶满时，视点前后挪画面大小相仿：取上下留白相称的那个
      let above = 0
      let below = 0
      for (const y of [y0, y1])
        for (const z of [-hz - tz, hz - tz]) {
          const v = (y * cos - z * sin) / (tan * (r - y * sin - z * cos))
          above = Math.max(above, v / FIT.up)
          below = Math.max(below, -v / FIT.down)
        }
      const cost = Math.abs(above - below)
      if (cost < best) {
        best = cost
        dist = r
        at = tz
      }
    }
    return { target: new THREE.Vector3(0, 0, at), s: new THREE.Spherical(Math.min(MAX_DIST, dist), Math.PI / 2 - this.homePitch, 0) }
  }

  /** 把镜头朝向报给界面（变了才报） */
  report() {
    if (!this.onView) return
    const s = this.pose(this.v.sph)
    const deg = Math.round((s.theta * 180) / Math.PI)
    const top = s.phi < TOP_POLAR
    const key = `${deg}${top}`
    if (key === this.shownView) return
    this.shownView = key
    this.onView(deg, top)
  }

  setView(v: RigView) {
    const w = this.world
    const t = this.controls.target
    t.set(v.x, w ? w.ground(v.x, v.z) : 0, v.z)
    const phi = Math.min(MAX_POLAR, Math.max(MIN_POLAR, Math.PI / 2 - v.pitch))
    const r = Math.min(MAX_DIST, Math.max(w ? MIN_ORBIT * w.K * 0.5 : 0.1, v.dist))
    this.camera.position.setFromSphericalCoords(r, phi, v.azimuth).add(t)
    this.camera.lookAt(t)
    this.release()
    this.zoom.anchor = null
    this.wake()
  }

  /**
   * 推进一帧：按键、飞行、拖动的阻尼、缩放滑行，然后施加约束。返回是否还在动（需要下一帧）
   */
  update(dt: number): boolean {
    // 惯性是每帧衰减一份的：帧率低时按实际过去的时间折算，不然一秒几帧的设备要滑几十秒才停，一直停在运动中的低清画面
    const now = performance.now()
    const frames = Math.min(500, now - this.lastUpdate) / (1000 / 60)
    this.lastUpdate = now
    this.controls.dampingFactor = 1 - (1 - DAMPING) ** Math.max(1, frames)
    let busy = this.keyNav(dt)
    if (this.stepFlight(dt)) busy = true
    else if (this.controls.update()) busy = true
    if (this.stepZoom(dt)) busy = true
    this.constrain(dt)
    this.report()
    return busy
  }

  /** 只施加约束（自动运镜接管时用） */
  constrain(dt: number) {
    const w = this.world
    const cam = this.camera
    const t = this.controls.target
    if (!w) return
    const { a: dir, b: tmp, sph } = this.v
    // 边界
    const mx = w.hx + PAN_MARGIN
    const mz = w.hz + PAN_MARGIN
    const dx = Math.min(mx, Math.max(-mx, t.x)) - t.x
    const dz = Math.min(mz, Math.max(-mz, t.z)) - t.z
    if (dx || dz) {
      t.x += dx
      t.z += dz
      cam.position.x += dx
      cam.position.z += dz
    }
    // 视点落地：轨道中心取视线与地面的交点（沿视线移动，画面不变）
    dir.copy(t).sub(cam.position)
    let r = dir.length()
    dir.divideScalar(r)
    if (dir.y < -0.035) {
      const hit = this.hitGround(cam.position, dir, MAX_DIST)
      if (hit > 0) {
        r = hit
        t.copy(cam.position).addScaledVector(dir, r)
      }
    }
    // 最近距离：缓缓退到位（轨道中心跳到近处的坡上时不至于一下弹开）
    const minR = MIN_ORBIT * w.K
    if (r < minR) {
      // 剩得很少就一步到位，不留长长的尾巴（镜头不停稳，画面就不累积）
      const back = (minR - r) * (dt > 0 && minR - r > minR * 1e-3 ? 1 - Math.exp(-dt * 10) : 1)
      cam.position.addScaledVector(dir, -back)
      r += back
    }
    // 避障：低于包络加余量时，绕视点抬高俯角；连视点正上方都被挡（视点在高塔脚下）就再拉远
    const clear = this.clearance
    const need = (x: number, z: number) => Math.max(w.field.ceiling(x, z), w.ground(x, z)) + clear
    // 镜头前方近处被挡（贴着一棵树冠、一堵墙）：画面被糊满，也算没让开。远处的遮挡是正常的透视，不管。
    // 视线之外，画面四角的方向也各查一小段：林子里视线常常正好穿过树缝，贴着镜头的树冠照样占去画面的一角
    const { c: los, right, up, ray } = this.v
    const tanV = Math.tan((cam.fov * Math.PI) / 360)
    const tanH = tanV * cam.aspect
    const blocked = (q: THREE.Vector3) => {
      los.copy(t).sub(q)
      const L = los.length()
      if (L < 1e-6) return false
      los.divideScalar(L)
      if (w.field.raycast(q, los, Math.min(L * 0.3, BLOCK_NEAR * w.K), 2) > 0) return true
      // 画面的右与上；正俯视时四角都朝下，近处没有东西可挡
      right.set(-los.z, 0, los.x)
      if (right.lengthSq() < 1e-6) return false
      right.normalize()
      up.crossVectors(right, los)
      const near = Math.min(L * 0.15, BLOCK_CORNER * w.K)
      for (let k = 0; k < 4; k++) {
        ray
          .copy(los)
          .addScaledVector(right, k & 1 ? tanH : -tanH)
          .addScaledVector(up, k & 2 ? tanV : -tanV)
          .normalize()
        if (w.field.raycast(q, ray, near, 2) > 0) return true
      }
      return false
    }
    const p = cam.position
    if (p.y < need(p.x, p.z) || blocked(p)) {
      sph.setFromVector3(tmp.copy(p).sub(t))
      const at = (phi: number) => {
        tmp.setFromSphericalCoords(sph.radius, phi, sph.theta).add(t)
        const h = tmp.y - need(tmp.x, tmp.z)
        return h >= 0 && blocked(tmp) ? -1e-3 : h
      }
      let hi = sph.phi
      let lo = hi
      let ok = false
      while (lo > MIN_POLAR) {
        lo = Math.max(MIN_POLAR, lo - 0.012)
        if (at(lo) >= 0) {
          ok = true
          break
        }
        hi = lo
      }
      if (ok) {
        for (let k = 0; k < 10; k++) {
          const m = (lo + hi) / 2
          if (at(m) >= 0) lo = m
          else hi = m
        }
        sph.phi = lo
      } else {
        // 退到视点正上方：镜头底下就是挡着的那个东西（塔顶、树梢），它成了画面的主体，
        // 离它的距离按到轨道中心的最近距离算。只留避障的余量的话，一个树梢就把画面占满
        sph.phi = MIN_POLAR
        sph.radius = Math.max(sph.radius, need(t.x, t.z) - t.y + Math.max(clear, minR - clear))
      }
      p.setFromSphericalCoords(sph.radius, sph.phi, sph.theta).add(t)
    }
    cam.lookAt(t)
    // 近平面：余量之内没有几何体；远看时取大些，深度精度更好
    const near = Math.min(1, Math.max(0.2 * w.K, Math.min(0.3 * clear, 0.02 * r)))
    if (Math.abs(near - cam.near) > cam.near * 0.08) {
      cam.near = near
      cam.updateProjectionMatrix()
    }
  }

  /** 屏幕坐标所指的表面点（世界坐标）：先求与表面高度场的交点，没有就取地面 */
  anchorAt(clientX: number, clientY: number): THREE.Vector3 | null {
    const w = this.world
    if (!w) return null
    const rc = this.dom.getBoundingClientRect()
    this.ndc.set(((clientX - rc.left) / rc.width) * 2 - 1, -((clientY - rc.top) / rc.height) * 2 + 1)
    this.camera.updateMatrixWorld()
    this.ray.setFromCamera(this.ndc, this.camera)
    const { origin, direction } = this.ray.ray
    let t = w.field.raycast(origin, direction, MAX_DIST * 3)
    if (t < 0) t = this.hitGround(origin, direction, MAX_DIST * 3)
    // 指着天：取与轨道中心等距的一点
    if (t < 0) t = this.distance
    return origin.clone().addScaledVector(direction, t)
  }

  /** 视线与地面（地形、水面；沙盘外是桌面）求交：步长随距离放大，再二分 */
  private hitGround(o: THREE.Vector3, d: THREE.Vector3, tMax: number): number {
    const w = this.world!
    const above = (t: number) => o.y + d.y * t - w.ground(o.x + d.x * t, o.z + d.z * t)
    if (above(0) <= 0) return 0
    let prev = 0
    let t = 0
    while (t < tMax) {
      t = Math.min(tMax, t + Math.max(0.05, t * 0.03))
      if (above(t) <= 0) {
        let a = prev
        let b = t
        for (let k = 0; k < 10; k++) {
          const m = (a + b) / 2
          if (above(m) > 0) a = m
          else b = m
        }
        return b
      }
      prev = t
    }
    return -1
  }

  private stepZoom(dt: number): boolean {
    const z = this.zoom
    if (z.log === 0) return false
    const w = this.world
    const cam = this.camera
    const t = this.controls.target
    let step = z.log * (1 - Math.exp(-Math.max(dt, 1 / 240) * 13))
    if (Math.abs(z.log - step) < 2e-4) step = z.log
    z.log -= step
    const P = z.anchor ?? t
    const K = w?.K ?? 1
    let s = Math.exp(step)
    if (s < 1) {
      // 推近：以到锚点的距离为限
      const d = cam.position.distanceTo(P)
      s = Math.max(s, Math.min(1, (MIN_APPROACH * K) / Math.max(d, 1e-6)))
    } else {
      s = Math.min(s, Math.max(1, MAX_DIST / cam.position.distanceTo(t)))
    }
    if (s === 1) {
      z.log = 0
      return false
    }
    cam.position.sub(P).multiplyScalar(s).add(P)
    if (P !== t) t.sub(P).multiplyScalar(s).add(P)
    return true
  }

  private stepFlight(dt: number): boolean {
    const f = this.flight
    if (!f) return false
    f.t = Math.min(1, f.t + dt / f.dur)
    const k = smoother(f.t)
    const t = this.controls.target
    t.lerpVectors(f.t0, f.t1, k)
    // 距离按对数插值（推近、拉远的速度感均匀），方位与俯仰各自插值
    const { s0, s1 } = f
    const mix = (a: number, b: number) => a + (b - a) * k
    this.camera.position.setFromSphericalCoords(s0.radius * Math.pow(s1.radius / s0.radius, k), mix(s0.phi, s1.phi), mix(s0.theta, s1.theta)).add(t)
    this.camera.lookAt(t)
    if (f.t >= 1) this.flight = null
    return true
  }

  /** 键盘导航：返回是否有键按着 */
  private keyNav(dt: number): boolean {
    const held = this.held
    if (!held.size) return false
    if (!dt) return true
    // 平移、旋转、俯仰见 keyNavStep；缩放走滑行
    const zoom = keyNavStep(held, this.camera, this.controls.target, dt, this.fast, [MIN_POLAR, MAX_POLAR])
    if (zoom) {
      this.zoom.anchor = null
      this.zoom.log += zoom * 1.5 * (this.fast ? 3 : 1) * dt
    }
    this.camera.lookAt(this.controls.target)
    return true
  }

  dispose() {
    for (const d of this.disposers) d()
    this.controls.removeEventListener('change', this.wake)
    this.controls.dispose()
  }
}
