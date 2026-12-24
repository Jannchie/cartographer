import type { DisplayList } from './displayList'
import { LABEL_SHRINK, MIN_LABEL_PX } from '../labelSize'
import { clamp } from '../../../gen/util'
import { cpuContext, hitsAny, TileCache, type Rect } from './tiles'
import type { InsetOf } from './inset'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** 图框内框离舞台四边的最小距离 */
export interface Inset {
  t: number
  r: number
  b: number
  l: number
}
/**
 * 图框模式：图廓（纸边、图框、标题、比例尺、指北针、图例）不随地图缩放，拖动缩放只动图框里的地图。
 * 图框内框 = 舞台可用区（去掉 inset）与地图当前屏幕范围的交集：放大时铺满舞台，缩小时贴着地图收拢，
 * 周围不留空白。make(w, h, box, k) 按舞台宽高、内框 box 与当前缩放倍率 k 画出整层图廓。
 */
/** 底图的投影（不在图框模式时） */
const SHADOW = '0 18px 60px rgba(0, 0, 0, 0.45)'

/** 细节层换了级别或列表后停稳多久才补画瓦片（毫秒） */
const SETTLE = 150

export type Chrome = (w: number, h: number, box: Box, k: number) => DisplayList

/**
 * 矢量纸图查看器（两级"瓦片"）：
 * - 底图：整张图预先栅格化一次（最长边 ≤ 4096 px），缩放倍率不超过它的精度时直接由 GPU 缩放
 * - 细节层：视口大小的画布，放大到超出底图精度时由分级缓存的矢量瓦片逐帧合成（见 TileCache），每帧最多补画一块
 * 底图用 CSS 变换跟随拖动缩放；细节层每帧用已有瓦片重新合成，缺的瓦片逐块补上，所以交互始终流畅、停下后任意倍率清晰。
 * - 注记层：地图里的注记不画进前两层，另画在视口大小的画布上，每次视图变化的下一帧重画。
 *   注记在屏幕上的字号按字号体系（见 labelSize）：放大时最大到设计字号，再放大就以锚点为中心缩回、保持这个字号（像地图应用那样）；
 *   缩小时最多跟着地图缩到 LABEL_SHRINK 倍，再缩小保持不变，放不下的按优先顺序暂时隐藏。与窗口大小、世界尺寸无关。
 */
export class AtlasViewer {
  /** 底图的容器（跟着拖动缩放做 CSS 变换）；里面是一张或几张画布（见 cells） */
  private base = document.createElement('div')
  /**
   * 底图的画布：平常整张一块；给了 cell 就切成 cell 像素见方的格子（x、y 是它在底图像素里的左上角）。
   * 画布改了一处，整块纹理都要重新上传给 GPU：逐步换列表、只改几处的场合（见 patchList）切成格子，只动压到的那几格
   */
  private cells: Cell[] = []
  private baseW = 0
  private baseH = 0
  /** 等着重画的格子（见 patchList）与排好的那一帧 */
  private stale = new Set<Cell>()
  private cellRaf = 0
  /** 排着队的是整张、大半张重画（每帧多画几格） */
  private bulk = false
  private detail = document.createElement('canvas')
  private labels = document.createElement('canvas')
  private labelsRaf = 0
  /** 图廓层里压在地图上的图廓件（舞台坐标），注记让开 */
  private keepOut: [number, number, number, number][] = []
  /** 地图层的容器：图框模式下按图框内框裁切 */
  private wrap = document.createElement('div')
  private chromeCanvas = document.createElement('canvas')
  private chrome: Chrome | null = null
  private inset: InsetOf = { t: 0, r: 0, b: 0, l: 0 }
  private chromeRaf = 0
  private list: DisplayList | null = null
  private baseScale = 1
  /** 细节层的瓦片（换列表、进出图框模式时作废） */
  private tiles: TileCache | null = null
  private detailRaf = 0
  private timer = 0
  /** 细节层的目标级别，与它（或列表）上次变化的时刻：变化后停稳 SETTLE 毫秒才开始画新瓦片 */
  private level = 0
  private settleAt = 0
  view = { x: 0, y: 0, k: 1 }

  /** o.cell：底图切成多大的格子（底图像素）；不给就整张一块 */
  constructor(
    private host: HTMLElement,
    private o: { cell?: number } = {},
  ) {
    this.wrap.style.position = 'absolute'
    this.wrap.style.inset = '0'
    host.appendChild(this.wrap)
    for (const c of [this.base, this.detail, this.labels]) {
      c.style.position = 'absolute'
      c.style.left = '0'
      c.style.top = '0'
      c.style.transformOrigin = '0 0'
      this.wrap.appendChild(c)
    }
    this.base.style.boxShadow = SHADOW
    this.detail.style.pointerEvents = 'none'
    this.labels.style.pointerEvents = 'none'
    const cc = this.chromeCanvas
    cc.style.position = 'absolute'
    cc.style.left = '0'
    cc.style.top = '0'
    cc.style.pointerEvents = 'none'
    cc.style.display = 'none'
    host.appendChild(cc)
    new ResizeObserver(() => {
      this.drawChrome()
      this.scheduleDetail()
      this.scheduleLabels()
    }).observe(host)
  }

  /** 开关图框模式；backdrop 是图框里、地图范围以外的底色 */
  setChrome(make: Chrome | null, backdrop = 'transparent', inset: InsetOf = { t: 0, r: 0, b: 0, l: 0 }) {
    this.inset = inset
    // 进出图框模式时底图要重画（图框模式下底图不含图廓）
    const toggled = !!make !== !!this.chrome
    this.chrome = make
    this.wrap.style.background = make ? backdrop : ''
    this.base.style.boxShadow = make ? 'none' : SHADOW
    this.chromeCanvas.style.display = make ? 'block' : 'none'
    if (!make) this.wrap.style.clipPath = ''
    if (toggled) {
      this.rasterBase()
      this.resetTiles()
      this.scheduleDetail()
    }
    this.drawChrome()
    this.scheduleLabels()
  }

  /** 图廓里的内容变了（悬停读数……）：下一帧重画图廓层 */
  refreshChrome() {
    if (this.chrome && !this.chromeRaf)
      this.chromeRaf = requestAnimationFrame(() => {
        this.chromeRaf = 0
        this.drawChrome()
      })
  }

  /** 图框内框最大能占的区域（舞台坐标；适配视图用）；不在图框模式时是整个舞台 */
  inner(): Box {
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!this.chrome) return { x: 0, y: 0, w, h }
    const s = typeof this.inset === 'function' ? this.inset(w, h) : this.inset
    return { x: s.l, y: s.t, w: Math.max(40, w - s.l - s.r), h: Math.max(40, h - s.t - s.b) }
  }

  /** 当前的图框内框（舞台坐标；悬停探测只认框里的点）；不在图框模式时是整个舞台 */
  frame(): Box {
    return this.chrome ? this.frameBox() : this.inner()
  }

  /** 当前的图框内框：可用区与地图屏幕范围的交集（地图被拖出去、交集太小时用整个可用区） */
  private frameBox(): Box {
    const max = this.inner()
    const list = this.list
    if (!list) return max
    const { x, y, k } = this.view
    const x0 = Math.max(max.x, x + list.M * k)
    const y0 = Math.max(max.y, y + list.M * k)
    const x1 = Math.min(max.x + max.w, x + (list.M + list.MW) * k)
    const y1 = Math.min(max.y + max.h, y + (list.M + list.MH) * k)
    if (x1 - x0 < 120 || y1 - y0 < 120) return max
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }

  /** 图廓层：舞台大小的画布，按当前倍率现画（比例尺跟着缩放变） */
  private drawChrome() {
    if (!this.chrome) return
    const dpr = window.devicePixelRatio || 1
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    const box = this.frameBox()
    const list = this.chrome(w, h, box, this.view.k)
    this.keepOut = list.keepOut
    const cc = this.chromeCanvas
    fitCanvas(cc, w, h, dpr)
    const ctx = cc.getContext('2d')!
    ctx.clearRect(0, 0, cc.width, cc.height)
    list.render(ctx, dpr, 0, 0)
    // 地图只露在图框内框里
    this.wrap.style.clipPath = `inset(${box.y}px ${w - box.x - box.w}px ${h - box.y - box.h}px ${box.x}px)`
  }

  get size() {
    return this.list ? { width: this.list.width, height: this.list.height } : null
  }

  setList(list: DisplayList) {
    // 列表建好后不再变：同一份列表（从缓存取回、切回 2D）不必把整张底图重新栅格化
    if (list === this.list) return
    this.list = list
    this.rasterBase()
    this.resetTiles()
    this.drawChrome()
    this.apply()
    // 换了列表（成长动画逐帧换）要马上换注记，不等下一帧：与底图同一帧出现
    this.drawLabels()
  }

  /**
   * 换成只有几处不同的列表（成长的一步：多了几栋房子、几块田）：dirty 是页面坐标里变了的矩形。
   * 底图只重画压到它们的格子、细节层只作废压到它们的瓦片——整张重画一次要把成千上万条指令栅格化到几千像素见方的画布上（几百毫秒，
   * 期间拖动、缩放都卡住），局部重画只和改动的面积成正比（底图要切成格子才有用，见构造时的 cell）。图廓不重画（要换图题另调 setChrome）。
   * labels：地图注记有没有变（没变就不重画注记层）。
   * 还没有列表、尺寸不同时退回 setList
   */
  patchList(list: DisplayList, dirty: readonly Rect[], labels = true) {
    const old = this.list
    if (list === old) return
    if (!old || old.width !== list.width || old.height !== list.height || old.M !== list.M) return this.setList(list)
    this.list = list
    // 压到改动处的格子整格重画。不当场画：排进队里每帧画几格（见 flushCells），一步改得再多也不会把一帧占满；
    // 排着队的格子画的时候用的是那时最新的列表
    const s = this.baseScale
    for (const cell of this.cells) if (hitsAny(dirty, cell.x / s, cell.y / s, (cell.x + cell.c.width) / s, (cell.y + cell.c.height) / s)) this.stale.add(cell)
    // 大半张都变了（换了一份规划）：和整张重画一样快点铺满
    if (this.stale.size > this.cells.length / 2) this.bulk = true
    this.scheduleCells()
    // 细节层只在有瓦片作废时重新合成
    if (this.tiles?.swap(list, dirty)) this.scheduleDetail()
    // 注记层是视口那么大的一张画布，每重画一次整个页面都要重新合成：注记没变就不动它
    if (labels) this.drawLabels()
  }

  /**
   * 换成只有地图注记不同的列表（区域改动后重排注记）：底图与细节层都不画地图注记，不必重画，只重画注记层。
   * 尺寸不同时退回 setList
   */
  setLabels(list: DisplayList) {
    const old = this.list
    if (list === old) return
    if (!old || old.width !== list.width || old.height !== list.height || old.M !== list.M) return this.setList(list)
    this.list = list
    this.drawLabels()
  }

  /** 底图整张重画：整张一块时当场画完，切成格子时排队画（图框模式下只画地图层，图廓另画） */
  private rasterBase() {
    const list = this.list
    if (!list) return
    this.baseScale = Math.min(3, 4096 / Math.max(list.width, list.height))
    const s = this.baseScale
    const bw = Math.round(list.width * s)
    const bh = Math.round(list.height * s)
    // 重设宽高会重新分配整块画布（最大 4096 见方，几十兆）：成长动画逐帧换列表时尺寸不变，只清空重画
    if (this.baseW !== bw || this.baseH !== bh) {
      this.baseW = bw
      this.baseH = bh
      this.base.replaceChildren()
      this.cells = []
      const size = this.o.cell ?? Math.max(bw, bh)
      for (let y = 0; y < bh; y += size)
        for (let x = 0; x < bw; x += size) {
          const c = document.createElement('canvas')
          // 多画两个像素压到右边、下边的格子上：放大时画布的边缘会和外面的透明混在一起，只压一个像素两格之间还是露一条细缝
          c.width = Math.min(size + 2, bw - x)
          c.height = Math.min(size + 2, bh - y)
          Object.assign(c.style, { position: 'absolute', left: `${x / s}px`, top: `${y / s}px`, width: `${c.width / s}px`, height: `${c.height / s}px` })
          this.base.appendChild(c)
          this.cells.push({ c, x, y })
        }
      this.base.style.width = list.width + 'px'
      this.base.style.height = list.height + 'px'
    }
    // 整张一块时当场画完。切成格子时一口气画完所有格子比整张一块还慢（每格各挑一遍指令、各上传一次），会卡住大半秒：
    // 全部排进队里，几帧之内铺满
    this.stale.clear()
    if (this.o.cell) {
      for (const cell of this.cells) this.stale.add(cell)
      this.bulk = true
      this.scheduleCells()
    } else for (const cell of this.cells) this.paintCell(cell)
  }

  private scheduleCells() {
    if (this.stale.size && !this.cellRaf) this.cellRaf = requestAnimationFrame(() => this.flushCells())
  }

  /** 每帧重画几格排着队的（一格的指令真正栅格化要几毫秒，发生在浏览器的绘制阶段），画不完的下一帧接着画 */
  private flushCells() {
    this.cellRaf = 0
    // 整张重画时每帧多画几格，早点铺满
    const max = this.bulk ? CELLS_PER_FRAME * 3 : CELLS_PER_FRAME
    let n = 0
    for (const cell of this.stale) {
      this.stale.delete(cell)
      this.paintCell(cell)
      if (++n >= max) break
    }
    if (!this.stale.size) this.bulk = false
    this.scheduleCells()
  }

  /** 画底图的一格（图框模式下只画地图层，图廓另画） */
  private paintCell({ c, x, y }: Cell) {
    const ctx = cpuContext(c)
    ctx.clearRect(0, 0, c.width, c.height)
    this.list!.render(ctx, this.baseScale, -x, -y, this.chrome ? 'map' : undefined, false, this.baseScale / (window.devicePixelRatio || 1))
  }

  /** 按导出分辨率整张栅格化（PNG 导出用） */
  rasterize(scale: number): HTMLCanvasElement {
    const c = document.createElement('canvas')
    if (!this.list) return c
    c.width = Math.round(this.list.width * scale)
    c.height = Math.round(this.list.height * scale)
    this.list.render(c.getContext('2d')!, scale, 0, 0)
    return c
  }

  setView(x: number, y: number, k: number) {
    this.view = { x, y, k }
    this.apply()
  }

  private apply() {
    const { x, y, k } = this.view
    this.base.style.transform = `translate(${x}px, ${y}px) scale(${k})`
    // 比例尺跟着倍率变、缩小时图框跟着地图收拢
    this.refreshChrome()
    this.scheduleDetail()
    this.scheduleLabels()
  }

  private scheduleLabels() {
    if (!this.labelsRaf)
      this.labelsRaf = requestAnimationFrame(() => {
        this.labelsRaf = 0
        this.drawLabels()
      })
  }

  private drawLabels() {
    cancelAnimationFrame(this.labelsRaf)
    this.labelsRaf = 0
    const list = this.list
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!list || !w || !h) return
    const dpr = window.devicePixelRatio || 1
    const c = this.labels
    fitCanvas(c, w, h, dpr)
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, c.width, c.height)
    const { x, y, k } = this.view
    // 注记的屏幕倍率夹在 [LABEL_SHRINK, 1] × labelK 之间：层级比例不变，只是整体大小有上下限
    const kl = clamp(k, list.labelK * LABEL_SHRINK, list.labelK)
    // 图框模式下只有图框内框露出来：面状注记挪位时只在这里面找地方
    const f = this.chrome ? this.frameBox() : null
    const vis: [number, number, number, number] | undefined = f ? [f.x * dpr, f.y * dpr, (f.x + f.w) * dpr, (f.y + f.h) * dpr] : undefined
    list.renderLabels(ctx, k * dpr, x * dpr, y * dpr, kl / k, vis, MIN_LABEL_PX * dpr, dpr, this.chrome ? this.keepOut.map((b) => [b[0] * dpr, b[1] * dpr, b[2] * dpr, b[3] * dpr]) : [])
  }

  private resetTiles() {
    this.tiles = null
    this.settleAt = performance.now()
    this.detail.style.display = 'none'
  }

  private scheduleDetail() {
    if (!this.detailRaf)
      this.detailRaf = requestAnimationFrame(() => {
        this.detailRaf = 0
        this.drawDetail()
      })
  }

  /**
   * 细节层：每帧用缓存的瓦片合成视口（缺的先用相邻级别顶替），再补画一块缺的瓦片，直到视口画满。
   * 滚轮缩放跨了级别、换了列表时先停稳 SETTLE 毫秒再补画（缩放途中的级别很快就用不上）；平移时级别不变，边拖边补
   */
  private drawDetail() {
    const list = this.list
    if (!list) return
    const dpr = window.devicePixelRatio || 1
    const { x, y, k } = this.view
    const scale = k * dpr
    // 底图精度足够时不需要细节层
    if (scale <= this.baseScale * 1.05) {
      this.detail.style.display = 'none'
      return
    }
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    const c = this.detail
    fitCanvas(c, w, h, dpr)
    const tiles = (this.tiles ??= new TileCache(list, this.baseScale, this.chrome ? 'map' : undefined))
    const ctx = c.getContext('2d')!
    const now = performance.now()
    const z = tiles.level(scale)
    if (z !== this.level) {
      this.level = z
      this.settleAt = now
    }
    const missing = tiles.composite(ctx, scale, x * dpr, y * dpr)
    c.style.display = 'block'
    if (!missing.length) return
    const wait = this.settleAt + SETTLE - now
    clearTimeout(this.timer)
    if (wait > 0) {
      this.timer = window.setTimeout(() => this.scheduleDetail(), wait)
      return
    }
    // 补画一块，只把这一块贴到画面上（其余不变）
    const [i, j] = missing[0]
    tiles.render(z, i, j)
    tiles.paint(ctx, scale, x * dpr, y * dpr, z, i, j)
    if (missing.length > 1) this.scheduleDetail()
  }
}

/** 底图的一格：画布与它在底图像素里的左上角 */
interface Cell {
  c: HTMLCanvasElement
  x: number
  y: number
}
/** 局部重画时一帧最多画几格 */
const CELLS_PER_FRAME = 3

/** 画布按 CSS 尺寸 × dpr 定像素尺寸。重设宽高会重新分配整块画布：只在尺寸变了时做 */
function fitCanvas(c: HTMLCanvasElement, w: number, h: number, dpr: number) {
  const cw = Math.round(w * dpr)
  const ch = Math.round(h * dpr)
  if (c.width === cw && c.height === ch) return
  c.width = cw
  c.height = ch
  c.style.width = w + 'px'
  c.style.height = h + 'px'
}
