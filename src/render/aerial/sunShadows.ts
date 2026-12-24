import * as THREE from 'three'
import { installCascades } from './softShadow'

/**
 * 主光与三级阴影（聚落沙盘与世界沙盘共用）。
 *
 * 一张随镜头收缩的阴影贴图顾不了两头：贴近一栋房子平视时，脚下要厘米级的纹素，远处的城区又不能没有影子；
 * 一张固定盖住整个沙盘的贴图则相反，纹素比世界沙盘上一棵微缩的树还大，拉近后树和房子都没有影子。
 * 这里用三张贴图：
 * - 全图一级：覆盖整个沙盘，只在太阳、场景内容变化时重画，镜头怎么动都不必重画；
 * - 近、中两级：以视点为中心的方框，边长随镜头距离（中级约为近级的五倍），只在视点移出一段、
 *   缩放明显时重画；绕视点转动不重画。方框的中心对齐到纹素格点，重画前后影子的边缘不会抖。
 * 片元落在哪一级的方框里就用哪一级，靠近方框边缘时向外一级渐变。
 *
 * 半影宽度按世界尺寸给（不随贴图的纹素大小变）：缩放时影子的软硬不变，级与级之间也看不出接缝。
 * 取样是 8 点的圆盘，每个像素转一个角度、每个累积帧再转一次，镜头静止时由时间累积收敛成平滑的半影。
 *
 * 实现：three.js 的平行光每盏一张阴影贴图、各算各的光照，没有"一盏灯多张贴图"的入口。
 * 这里放三盏平行光，第一盏是真正的主光，后两盏强度为零、只携带阴影贴图；
 * 并在全局的着色器片段 lights_fragment_begin 里加一个分支：场景里恰好是三盏带阴影的平行光时，
 * 只算第一盏的光照，阴影在三张贴图间按上面的规则选取。别的场景（平行光不是这个数目的）走原来的分支，输出不变；
 * 沙盘里的材质不需要任何配合，只要投影用的深度材质与画出来的表面是同一份几何（见世界沙盘的地形高清块）。
 */

/** 主光离方框中心的距离（世界单位）：只决定阴影相机的位置，取大于沙盘对角线即可 */
const SUN_DIST = 400

interface Box {
  x: number
  z: number
  /** 半边长（世界单位）；0 表示还没拟合过 */
  r: number
  on: boolean
}

export class SunShadows {
  /** [近, 中, 全图]；第一盏是主光 */
  readonly lights: THREE.DirectionalLight[]
  private boxes: Box[] = [
    { x: 0, z: 0, r: 0, on: false },
    { x: 0, z: 0, r: 0, on: false },
  ]
  private dirty = [true, true, true]
  /** 分帧重画时下一个轮到的级；urgent：下一次 flush 不分帧（贴图内容没了） */
  private turn = 0
  private urgent = true
  /** 阴影贴图对应的主光方向 */
  readonly dir = new THREE.Vector3(0.4, 0.8, 0.4).normalize()
  /** 主光此刻的照射方向（见 aim）；为空时就是 dir */
  private aimed: THREE.Vector3 | null = null
  private right = new THREE.Vector3(1, 0, 0)
  private up = new THREE.Vector3(0, 0, -1)
  /** 沙盘范围：半宽、半深、高度区间，与近级方框的最小半边长（都是世界单位） */
  private ext = { hx: 50, hz: 31, y0: -6, y1: 6, nearMin: 0.8 }
  /** 全图一级的半边长（取两个方向里大的），近、中两级据此决定开关 */
  private farR = 70
  /** 半影宽度（世界单位） */
  private penumbra = 0.01
  private v = new THREE.Vector3()

  constructor(scene: THREE.Scene) {
    installCascades()
    this.lights = [0, 1, 2].map((i) => {
      const l = new THREE.DirectionalLight(0xffffff, i === 0 ? 1 : 0)
      l.castShadow = true
      l.shadow.autoUpdate = false
      scene.add(l, l.target)
      return l
    })
  }

  /** 主光（颜色、强度由调用方设置） */
  get sun() {
    return this.lights[0]
  }

  /** 贴图尺寸：全图一级用 size，近、中两级用一半（方框小，纹素已经够细） */
  setSize(size: number) {
    const sizes = [Math.max(1024, size / 2), Math.max(1024, size / 2), size]
    this.lights.forEach((l, i) => {
      if (l.shadow.mapSize.x === sizes[i]) return
      l.shadow.mapSize.set(sizes[i], sizes[i])
      l.shadow.map?.dispose()
      l.shadow.map = null
      this.dirty[i] = true
    })
    this.boxes[0].r = this.boxes[1].r = 0
    this.placeFar()
  }

  /** 半影宽度（世界单位） */
  setPenumbra(p: number) {
    if (p === this.penumbra) return
    this.penumbra = p
    this.lights.forEach((_, i) => this.applyBias(i))
  }

  /** 主光方向（指向光源的单位向量） */
  setDirection(d: THREE.Vector3) {
    if (this.dir.distanceToSquared(d) < 1e-12 && !this.aimed) return
    this.dir.copy(d).normalize()
    this.aimed = null
    // 阴影相机的朝向（与 three.js 的 lookAt 一致）：右 = 上 × 光向，上 = 光向 × 右
    this.right.set(0, 1, 0).cross(this.dir)
    if (this.right.lengthSq() < 1e-8) this.right.set(1, 0, 0)
    this.right.normalize()
    this.up.copy(this.dir).cross(this.right).normalize()
    this.boxes[0].r = this.boxes[1].r = 0
    this.placeFar()
  }

  /**
   * 只转主光的照射方向（着色用），阴影相机与贴图不动：昼夜循环逐帧推进时光照每帧跟上，
   * 阴影转过一小段角度才随 setDirection 重画（见世界沙盘）。两者差的角度很小，影子与光向的出入看不出来
   */
  aim(d: THREE.Vector3) {
    this.aimed = (this.aimed ?? new THREE.Vector3()).copy(d).normalize()
    const l = this.lights[0]
    l.position.copy(l.target.position).addScaledVector(this.aimed, SUN_DIST)
  }

  /** 沙盘范围变了（换城、换世界）。nearMin：近级方框的最小半边长（世界单位），镜头贴得再近方框也不小于它 */
  setExtent(hx: number, hz: number, y0: number, y1: number, nearMin: number) {
    this.ext = { hx, hz, y0, y1, nearMin }
    this.boxes[0].r = this.boxes[1].r = 0
    this.placeFar()
  }

  /** 场景内容变了（人口、成长过渡、地形与地点重建）：三级都重画 */
  invalidate() {
    this.dirty[0] = this.boxes[0].on || this.dirty[0]
    this.dirty[1] = this.boxes[1].on || this.dirty[1]
    this.dirty[2] = true
  }

  /** 上下文恢复之后：三张贴图的内容都没了，全部重画（关着的两级也画一次，取样器得绑着一张深度贴图） */
  restore() {
    this.dirty.fill(true)
    this.urgent = true
  }

  /** 累积帧序号：每帧把圆盘取样转一个角度 */
  setFrame(n: number) {
    this.lights[2].shadow.intensity = (n * 0.61803398875) % 1
  }

  /**
   * 按视点与镜头距离拟合近、中两级：方框大小与位置变化不大时沿用上一次的贴图。
   * force：不管变化多小都按当前镜头重新拟合（测帧耗时用）
   */
  fit(target: THREE.Vector3, dist: number, force = false) {
    const wantNear = Math.max(this.ext.nearMin, dist)
    const wants = [wantNear, wantNear * 5]
    // 方框大到接近全图一级的纹素密度时关掉这一级
    const limit = [0.5, 0.8]
    for (let i = 0; i < 2; i++) {
      const b = this.boxes[i]
      const on = wants[i] * 1.25 < this.farR * limit[i]
      if (!on) {
        if (b.on || !b.r) {
          b.on = false
          b.r = b.r || 1
          this.lights[i].shadow.intensity = 0
          // 从未画过的贴图也要画一次：着色器里的取样器得绑着一张深度贴图
          if (!this.lights[i].shadow.map) this.place(i, target.x, target.z, 1)
        }
        continue
      }
      const moved = Math.hypot(target.x - b.x, target.z - b.z)
      if (!force && b.on && Math.abs(Math.log((wants[i] * 1.25) / b.r)) < 0.2 && moved < b.r * 0.2) continue
      b.on = true
      this.lights[i].shadow.intensity = 1
      this.place(i, target.x, target.z, wants[i] * 1.25)
    }
  }

  /**
   * 把要重画的级交给渲染器；返回这一帧有没有重画阴影。
   * limit：这一帧最多重画几级，余下的留给后面的帧（轮着来）。没轮到的那一级，贴图与取样用的矩阵都还是上一次的
   * （three.js 只在重画时更新阴影矩阵），自身是一致的，只是晚一两帧跟上。世界沙盘的地形每画一级就是上百万个三角形，
   * 镜头移动、昼夜循环时一帧只画一级；要求这一帧就准确的场合（静止累积、离线截图）用默认值，一次画完
   */
  flush(renderer: THREE.WebGLRenderer, limit = 3): boolean {
    let left = this.urgent ? 3 : limit
    this.urgent = false
    let last = -1
    for (let k = 0; k < 3; k++) {
      const i = (this.turn + k) % 3
      const sh = this.lights[i].shadow
      // 还没有贴图的级不能拖：着色器里的取样器得绑着一张深度贴图
      const draw = this.dirty[i] && (left > 0 || !sh.map)
      sh.needsUpdate = draw
      if (!draw) continue
      this.dirty[i] = false
      left--
      last = i
    }
    if (last < 0) return false
    this.turn = (last + 1) % 3
    renderer.shadowMap.needsUpdate = true
    return true
  }

  /** 全图一级：方框取沙盘（含底座四周一圈桌面）在光的方向上的投影 */
  private placeFar() {
    const { hx, hz, y0, y1 } = this.ext
    const m = 4
    let rx = 0
    let ry = 0
    for (let k = 0; k < 8; k++) {
      this.v.set((k & 1 ? 1 : -1) * (hx + m), k & 2 ? y1 : y0, (k & 4 ? 1 : -1) * (hz + m))
      rx = Math.max(rx, Math.abs(this.v.dot(this.right)))
      ry = Math.max(ry, Math.abs(this.v.dot(this.up) - ((y0 + y1) / 2) * this.up.y))
    }
    this.farR = Math.max(rx, ry)
    this.setCamera(2, 0, (y0 + y1) / 2, 0, rx, ry)
  }

  private place(i: number, x: number, z: number, r: number) {
    const b = this.boxes[i]
    b.x = x
    b.z = z
    b.r = r
    this.setCamera(i, x, 0, z, r, r)
  }

  /** 第 i 级的阴影相机：中心 (x, y, z)，光空间里的半宽 rx、半高 ry；中心对齐到纹素格点 */
  private setCamera(i: number, x: number, y: number, z: number, rx: number, ry: number) {
    const l = this.lights[i]
    const n = l.shadow.mapSize.x
    const c = this.v.set(x, y, z)
    const tx = (2 * rx) / n
    const ty = (2 * ry) / n
    const cx = c.dot(this.right)
    const cy = c.dot(this.up)
    c.addScaledVector(this.right, Math.round(cx / tx) * tx - cx).addScaledVector(this.up, Math.round(cy / ty) * ty - cy)
    l.target.position.copy(c)
    l.position.copy(c).addScaledVector(i === 0 && this.aimed ? this.aimed : this.dir, SUN_DIST)
    l.updateMatrixWorld()
    l.target.updateMatrixWorld()
    // 深度范围：整个沙盘在光向上的跨度（方框外的高处也可能把影子投进来）
    const { hx, hz, y0, y1 } = this.ext
    const dc = c.dot(this.dir)
    let lo = Infinity
    let hi = -Infinity
    for (let k = 0; k < 8; k++) {
      const d = (k & 1 ? 1 : -1) * (hx + 5) * this.dir.x + (k & 2 ? y1 : y0) * this.dir.y + (k & 4 ? 1 : -1) * (hz + 5) * this.dir.z - dc
      lo = Math.min(lo, d)
      hi = Math.max(hi, d)
    }
    const sc = l.shadow.camera
    sc.left = -rx
    sc.right = rx
    sc.top = ry
    sc.bottom = -ry
    sc.near = Math.max(1, SUN_DIST - hi - 1)
    sc.far = SUN_DIST - lo + 1
    sc.updateProjectionMatrix()
    this.dirty[i] = true
    this.applyBias(i)
  }

  /** 取样半径与偏移：半影宽度换算成纹素；法线偏移随纹素与取样半径（盘越大，斜面上越容易自遮挡） */
  private applyBias(i: number) {
    const sh = this.lights[i].shadow
    const sc = sh.camera
    const texel = (sc.right - sc.left) / sh.mapSize.x
    const radius = Math.min(18, Math.max(1, this.penumbra / texel))
    sh.radius = radius
    sh.normalBias = texel * (1.1 + 0.55 * radius)
    sh.bias = -(texel * 0.35) / (sc.far - sc.near)
  }

  dispose() {
    for (const l of this.lights) {
      l.shadow.map?.dispose()
      l.removeFromParent()
      l.target.removeFromParent()
      l.dispose()
    }
  }
}
