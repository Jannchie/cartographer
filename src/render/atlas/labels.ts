import { isSettlement, type Label, type World } from '../../gen/types'
import { areaMember, cellAt, rangeCells, type Area } from '../../gen/areas'
import { bboxOf, chaikin } from '../../settlement/geom'
import { lang, placeName } from '../../i18n'
import { HALO_RATIO, LABEL_PAD, labelPx, logT } from './labelSize'
import {
  BoxGrid,
  alongRotated,
  chords,
  deepPoints,
  fieldDist,
  fitGap,
  glyphBox,
  naturalLength,
  offsetLine,
  overlaps,
  rays,
  readingOrder,
  readsForward,
  regionField,
  resample,
  smoothLine,
  straight,
  unionBox,
  walkUpright,
  type Box,
  type Glyph,
  type Placement,
  type Pt,
  type RegionField,
} from './labelLayout'
import { politicalRegions, type PoliticalMode } from './political'
import { themeCjk, type Theme } from './styles'
import { Polyline, polyCrossings, rasterArea, rasterPoly, type AreaMask } from './svg/displayList'
import { labelCtx } from './svg/recorder'

interface TextStyle {
  font: string
  size: number
  color: string
  spacing: number
  upper: boolean
  /** 主题偏好竖排（只在中文、日文下；放不下或形状不合时仍可横排） */
  vertical: boolean
  halo: boolean
}

type Kind = Label['kind'] | 'realm' | 'bay'

/** 世界图注记按设计字号显示时的倍率（显示列表的 labelK）：S = 2 时页面 1:1 */
export const atlasLabelK = (S: number) => 2 / S

/** 默认不描边的注记：大字直接压在浅色底图上 */
const NO_HALO = ['ocean', 'sea', 'bay']

/** 水面上的注记 */
const WATER_KINDS: Kind[] = ['ocean', 'sea', 'bay']
/** 铺在区域里的面状注记：在区域的距离场上找弦，字距随弦长伸缩 */
const AREAL: Kind[] = ['ocean', 'sea', 'bay', 'lake', 'continent', 'island', 'basin', 'desert', 'forest', 'range']

/**
 * 每类注记的字距上限（字号的倍数）：弦长富余时字距放宽到这里为止。大海、大陆疏排铺开，湖、岛只略放宽
 */
const MAX_GAP: Partial<Record<Kind, number>> = { ocean: 1.3, sea: 0.8, bay: 0.45, continent: 1.1, island: 0.3, lake: 0.35, basin: 0.6, desert: 0.7, forest: 0.6, range: 0.7, realm: 0.8 }

/**
 * 字下地面不合格的采样点最多占多少：海、湖的名字不许压岸，国名不许出国界；地形区边界本来就模糊，宽一些
 */
const TOLERANCE: Partial<Record<Kind, number>> = { ocean: 0, sea: 0, bay: 0, lake: 0, continent: 0.1, island: 0.12, realm: 0.04, range: 0.2, basin: 0.3, desert: 0.3, forest: 0.3, river: 0.3 }

/** 离海岸至少这么多格才算合格的地面（采样点之间不会漏过一段海岸线） */
const COAST_CLEAR = 0.8

/** 一条待排的注记 */
interface Item {
  kind: Kind
  weight: number
  /** 排布的先后：数值大的先放，先放的占住位置 */
  pri: number
  label?: Label
  realm?: number
  area?: Area
  /** 是首都 / 省会的城市（城名加粗、字号大一级） */
  capital?: boolean
  /** 长河的第几次重复标注（0 = 第一次） */
  repeat?: number
}

/** 一种摆法挑中后的碰撞框 */
interface Chosen {
  p: Placement
  boxes: Box[]
}

/** 区域距离场的缓存（见 LabelLayer.fieldOf）：世界 → 区域键 → 距离场 */
const FIELD_CACHE = new WeakMap<World, Map<string, RegionField | null>>()
const areaKey = (a: Area) => `a:${a.kind}:${a.poly.map((p) => `${p[0]},${p[1]}`).join(' ')}`
function fieldKey(it: Item, mode: PoliticalMode): string {
  if (it.area) return areaKey(it.area)
  if (it.kind === 'realm') return `r:${mode}:${it.realm}`
  const l = it.label!
  return `l:${it.kind}:${l.x},${l.y},${l.span}`
}

export class LabelLayer {
  private grid: BoxGrid
  private MW: number
  private MH: number
  /** 标名字的政区（国家或文化）：列表与每格归属 */
  private regions: ReturnType<typeof politicalRegions>
  constructor(
    private ctx: CanvasRenderingContext2D,
    private world: World,
    private S: number,
    private theme: Theme,
    /** 有名字的区域：给了就按区域排大陆、海、湾、湖这些地名 */
    private areaList?: Area[],
    /** 政区图：标国名，文化图上标文化名 */
    private political?: PoliticalMode,
  ) {
    this.regions = politicalRegions(world, political ?? 'realms')
    this.grid = new BoxGrid(24 * S)
    this.MW = world.W * S
    this.MH = world.H * S
  }

  reserve(b: Box) {
    this.grid.add(b)
  }

  private inside(b: Box) {
    return b.x0 > 4 && b.y0 > 4 && b.x1 < this.MW - 4 && b.y1 < this.MH - 4
  }

  /** 规模排在前四分之一的城市的 weight 下限（城市名分两级） */
  private cityCut?: number

  /**
   * 注记的字体：字号取字号体系的级别（见 labelSize），面状的按占全图的面积比在两级之间按对数插值；
   * 城市按规模分级：首都 > 国都 > 大城 > 其余（国都加粗）。页面字号 = 设计字号 ÷ atlasLabelK(S)。
   * dt：字号级别的增减（国名按国土放不放得下，从大往小试）
   */
  style(kind: Kind, weight: number, realmCapital = false, dt = 0): TextStyle {
    const L = this.theme.labels
    const labelK = atlasLabelK(this.S)
    // 中文、日文：可竖排，不用斜体、不大写，字距收紧，字号略缩（见 CJK_SCALE）；字体后面接对应语言的 CJK 字体
    const zh = lang !== 'en'
    const vertical = zh && L.vertical.includes(kind)
    const caps = L.caps && !zh
    const f = (style: string, tier: number, fam: string) => {
      const size = labelPx(tier + dt, zh, labelK)
      return { font: `${style} ${size}px ${fam}, ${themeCjk(this.theme)}`, size }
    }
    const halo = !(L.noHalo ?? NO_HALO).includes(kind)
    const base = (o: ReturnType<typeof f>, color: string, spacing: number, upper: boolean): TextStyle => ({
      ...o,
      color,
      spacing: zh ? Math.max(0.12, spacing * 0.6) : spacing,
      upper: upper && caps,
      vertical,
      halo,
    })
    if (L.uniform) {
      const size = labelPx(L.uniform.tier + dt, zh, labelK)
      return { font: `${L.uniform.weight} ${size}px ${L.text}, ${themeCjk(this.theme, true)}`, size, color: L.uniform.color, spacing: zh ? 0.08 : 0.02, upper: false, vertical: false, halo: true }
    }
    const it = zh ? '' : 'italic'
    // 占全图的面积比
    const share = weight / (this.world.W * this.world.H)
    switch (kind) {
      case 'ocean':
        return base(f(`${it} 500`, 6, L.display), L.water, 0.42, true)
      case 'sea':
        return base(f(`${it} 500`, 3, zh ? L.display : L.text), L.water, 0.25, false)
      case 'bay':
        return base(f(`${it} 500`, 1, zh ? L.display : L.text), L.water, 0.18, false)
      case 'continent':
        return base(f('600', 4 + 3 * logT(share, 0.02, 0.25), L.display), L.land, 0.55 + 0.75 * logT(share, 0.02, 0.25), true)
      case 'realm':
        return base(f('600', this.realmTier(weight), L.display), L.land, 0.35, true)
      case 'island':
        return base(f('500', 1.5 * logT(share, 0.0005, 0.02), L.text), L.land, 0.12, false)
      case 'range':
        return base(f(`${it} 600`, 1, zh ? L.display : L.text), L.range, 0.36, true)
      case 'basin':
      case 'desert':
      case 'forest':
        return base(f(`${it} 500`, 1, L.text), L.region, 0.22, false)
      case 'lake':
        return base(f(`${it} 500`, 0, L.text), L.water, 0.05, false)
      case 'river':
        return base(f(`${it} 500`, 0, L.text), L.water, 0.04, false)
      case 'capital':
        return base(f('700', 2, L.text), L.city, 0.04, false)
      default: {
        if (this.cityCut === undefined) {
          const ws = this.world.labels.filter((l) => l.kind === 'city').map((l) => l.weight).sort((a, b) => b - a)
          this.cityCut = ws.length ? ws[Math.floor((ws.length - 1) / 4)] : Infinity
        }
        return base(f(realmCapital ? '700' : '500', realmCapital ? 1.5 : weight >= this.cityCut ? 1 : 0, L.text), L.city, 0.03, false)
      }
    }
  }

  /** 国名按面积定的字号级别（放得下时的上限） */
  private realmTier(area: number) {
    return 2 + 3 * logT(area / (this.world.W * this.world.H), 0.004, 0.08)
  }

  // ———————————————————————————— 量字 ————————————————————————————

  private chars(raw: string, st: TextStyle) {
    return [...(st.upper ? raw.toUpperCase() : raw)]
  }

  /** 每个字的字宽：中日文是方块字，一律按字号 */
  private advances(chars: string[], st: TextStyle): number[] {
    if (lang !== 'en') return chars.map(() => st.size)
    this.ctx.font = st.font
    return chars.map((ch) => this.ctx.measureText(ch).width)
  }

  // ———————————————————————————— 挑选与登记 ————————————————————————————

  /** 一种摆法的逐字碰撞框：四周留白随字号，疏排的再加半个字距（两条疏排的名字之间留出比字距更宽的空） */
  private boxesOf(p: Placement, st: TextStyle): Box[] {
    const pad = LABEL_PAD * st.size + (p.gap > st.size * 0.3 ? p.gap * 0.5 : 0)
    return p.glyphs.map((g) => glyphBox(g, st.size, pad))
  }

  /**
   * 字下地面不合格的比例：每个字在字身里取 3×3 个点（转过的字按转后的方向取），查 need（格坐标）
   */
  private surfaceMiss(gs: Glyph[], size: number, need: (x: number, y: number) => boolean): number {
    const S = this.S
    let bad = 0
    let all = 0
    for (const g of gs) {
      const c = Math.cos(g.a)
      const s = Math.sin(g.a)
      const hw = g.w * 0.42
      const hh = size * 0.42
      for (const u of [-1, 0, 1]) {
        for (const v of [-1, 0, 1]) {
          const lx = u * hw
          const ly = v * hh
          all++
          if (!need((g.x + lx * c - ly * s) / S, (g.y + lx * s + ly * c) / S)) bad++
        }
      }
    }
    return all ? bad / all : 0
  }

  /**
   * 在候选摆法里挑：不出图框、不压已放的、地面合格（不合格的采样点不超过 tol）、extra 不否决的里面，
   * 代价（摆法代价 + 地面不合格的比例）最小的那个
   */
  private choose(cands: Placement[], st: TextStyle, need?: (x: number, y: number) => boolean, tol = 0, extra?: (boxes: Box[]) => boolean): Chosen | null {
    let best: Chosen | null = null
    let bestCost = Infinity
    for (const p of cands) {
      if (p.cost >= bestCost) continue
      const boxes = this.boxesOf(p, st)
      if (boxes.some((b) => !this.inside(b) || this.grid.hits(b))) continue
      let cost = p.cost
      if (need && !p.loose) {
        const miss = this.surfaceMiss(p.glyphs, st.size, need)
        if (miss > tol) continue
        cost += miss * 5
      }
      if (cost >= bestCost) continue
      if (extra && !extra(boxes)) continue
      best = { p, boxes }
      bestCost = cost
    }
    return best
  }

  private take(c: Chosen) {
    for (const b of c.boxes) this.grid.add(b)
  }

  /**
   * 画一条注记：先给全部字描边，再全部填色（字距紧的拉丁字母描边不会压住前一个字）。
   * anchor：注记的锚点（缺省是注记的中心），查看器放大时注记以它为中心保持屏幕大小；城市名以城市符号为锚点，放大时不离开符号。
   * area：面状注记标的区域；slide：沿路径的注记在查看器里可以顺着路径滑进视口
   */
  private paint(c: Chosen, st: TextStyle, color?: string, anchor?: Pt, area?: AreaMask, slide = false) {
    const ctx = this.ctx
    const { p } = c
    const u = unionBox(c.boxes)
    const ax = anchor ? anchor[0] : (u.x0 + u.x1) / 2
    const ay = anchor ? anchor[1] : (u.y0 + u.y1) / 2
    ctx.font = st.font
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    if (p.along) {
      const mid = new Polyline(p.along.line).at(p.along.c).p
      labelCtx(ctx).beginLabel?.(mid[0], mid[1], undefined, { line: p.along.line, c: p.along.c, up: p.along.up, slide })
    } else labelCtx(ctx).beginLabel?.(ax, ay, area && { mask: area, w: u.x1 - u.x0, h: u.y1 - u.y0 })
    for (const pass of st.halo ? [0, 1] : [1]) {
      for (const g of p.glyphs) {
        ctx.save()
        ctx.translate(g.x, g.y)
        if (g.a) ctx.rotate(g.a)
        if (g.at !== undefined) labelCtx(ctx).glyphAt?.(g.at)
        if (pass === 0) {
          ctx.lineWidth = HALO_RATIO * st.size
          ctx.strokeStyle = this.theme.labels.halo
          ctx.lineJoin = 'round'
          ctx.strokeText(g.ch, 0, 0)
        } else {
          ctx.fillStyle = color ?? st.color
          ctx.fillText(g.ch, 0, 0)
        }
        ctx.restore()
      }
    }
    labelCtx(ctx).endLabel?.()
  }

  // ———————————————————————————— 区域的距离场 ————————————————————————————

  /**
   * 注记所在区域的距离场（格坐标）：区域多边形里（有区域时）、且地面合格的格子——
   * 水面的要离岸 COAST_CLEAR 格以上，陆地的同样离岸，国名要在本国国土上。大区域隔格取样。
   * 距离场只取决于世界和区域形状，跨实例按世界缓存：区域视图改一个区域，重排时只重算那一个
   */
  private fieldOf(it: Item): RegionField | null {
    let cache = FIELD_CACHE.get(this.world)
    if (!cache) FIELD_CACHE.set(this.world, (cache = new Map()))
    const key = fieldKey(it, this.political ?? 'realms')
    if (cache.has(key)) return cache.get(key)!
    const f = this.buildField(it)
    cache.set(key, f)
    return f
  }

  private realmBoxes?: [number, number, number, number][]

  private buildField(it: Item): RegionField | null {
    const { world } = this
    const { W, H } = world
    const ok = this.groundOf(it.kind, it.realm)
    let bb: [number, number, number, number]
    if (it.area) bb = bboxOf(it.area.poly)
    else if (it.kind === 'realm') {
      if (!this.realmBoxes) {
        const { list, raster } = this.regions
        const bs = list.map(() => [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number])
        for (let i = 0; i < W * H; i++) {
          const r = raster[i]
          if (r < 0 || !bs[r]) continue
          const x = i % W
          const y = (i - x) / W
          const b = bs[r]
          if (x < b[0]) b[0] = x
          if (y < b[1]) b[1] = y
          if (x > b[2]) b[2] = x
          if (y > b[3]) b[3] = y
        }
        this.realmBoxes = bs
      }
      bb = this.realmBoxes[it.realm!]
      if (!(bb[2] >= bb[0])) return null
    } else {
      const l = it.label!
      const r = Math.max(8, l.span * 0.75)
      bb = [l.x - r, l.y - r, l.x + r, l.y + r]
    }
    const x0 = Math.max(0, Math.floor(bb[0]) - 1)
    const y0 = Math.max(0, Math.floor(bb[1]) - 1)
    const x1 = Math.min(W - 1, Math.ceil(bb[2]) + 1)
    const y1 = Math.min(H - 1, Math.ceil(bb[3]) + 1)
    const span = (x1 - x0 + 1) * (y1 - y0 + 1)
    const g = span > 360_000 ? 3 : span > 120_000 ? 2 : 1
    const w = Math.ceil((x1 - x0 + 1) / g)
    const h = Math.ceil((y1 - y0 + 1) / g)
    const mask = new Uint8Array(w * h)
    const cross: number[] = []
    for (let j = 0; j < h; j++) {
      const cy = y0 + j * g + (g - 1) / 2
      const n = it.area ? polyCrossings(it.area.poly, cy, cross).length : 0
      let k = 0
      for (let i = 0; i < w; i++) {
        const cx = x0 + i * g + (g - 1) / 2
        if (it.area) {
          while (k < n && cross[k] <= cx) k++
          if (!((n - k) & 1)) continue
        }
        if (ok(cellAt(world, cx, cy))) mask[j * w + i] = 1
      }
    }
    return regionField(x0 - 0.5, y0 - 0.5, g, w, h, mask)
  }

  /** 各类注记要求的地面（格号 → 合格） */
  private groundOf(kind: Kind, realm?: number): (i: number) => boolean {
    const { elevation: e, water: wt, coastDist: cd } = this.world
    const rm = this.regions.raster
    if (WATER_KINDS.includes(kind)) return (i) => e[i] <= 0 && wt[i] === 0 && cd[i] < -COAST_CLEAR
    if (kind === 'lake') return (i) => !Number.isNaN(wt[i]) && wt[i] !== 0
    if (kind === 'realm') return (i) => rm[i] === realm && cd[i] > COAST_CLEAR
    return (i) => e[i] > 0 && cd[i] > COAST_CLEAR && (Number.isNaN(wt[i]) || wt[i] === 0)
  }

  /** 格坐标（可带小数）上的地面判定 */
  private needOf(kind: Kind, realm?: number): (x: number, y: number) => boolean {
    const ok = this.groundOf(kind, realm)
    return (x, y) => ok(cellAt(this.world, x, y))
  }

  // ———————————————————————————— 面状注记：铺在弦上 ————————————————————————————

  /**
   * 面状注记的候选：在区域的距离场上找几条弦（中日文横、竖两个方向，拉丁字母沿注记的走向），
   * 字距按弦长在 [最小, 最大] 之间伸缩，字列居中铺在弦上。
   * 弦都放不下时退回锚点附近的几个位置（字距最小）；小湖、小岛再加上实体外面一圈 8 个方位
   */
  private arealCands(it: Item, l: Label, name: string, st: TextStyle, field: RegionField | null): Placement[] {
    const S = this.S
    const zh = lang !== 'en'
    const flat = !!this.theme.labels.uniform
    const chars = this.chars(name, st)
    const n = chars.length
    const adv = this.advances(chars, st)
    const size = st.size
    const minGap = st.spacing * size
    const maxGap = flat ? minGap : Math.max(minGap, (MAX_GAP[it.kind] ?? 0.4) * size)
    const out: Placement[] = []
    // 竖排只给中日文、两个字以上的名字；主题偏好的朝向不加代价，另一个朝向加一点
    const orients: { vertical: boolean; angle: number; pen: number }[] = []
    const hpen = st.vertical ? 0.35 : 0
    // 拉丁字母的大陆名随大陆走向倾斜（倾角小时看着像没摆正，放平）；狭长的陆地（斜着的岛、半岛）另试沿主轴斜排（中日文字正立、排在斜线上）
    // 短得容不下名字的山脉排不成弯，照直沿山脉的走向排
    const tilt = !zh && !flat && ((it.kind === 'continent' && Math.abs(l.angle) >= 0.22) || it.kind === 'range') ? l.angle : 0
    orients.push({ vertical: false, angle: tilt, pen: hpen })
    const ax = field?.axis ?? 0
    if (!flat && field && !WATER_KINDS.includes(it.kind) && it.kind !== 'lake' && field.elong > 1.4 && Math.abs(ax) > 0.2 && Math.abs(ax) < (zh ? 0.9 : 0.66)) {
      orients.push({ vertical: false, angle: ax, pen: hpen + (zh ? 0.2 : it.kind === 'continent' ? 0.45 : 0.1) })
    }
    if (zh && !flat && n >= 2 && it.kind !== 'lake') orients.push({ vertical: true, angle: Math.PI / 2, pen: st.vertical ? 0 : 0.35 })
    const natural0 = (v: boolean) => naturalLength(adv, size, minGap, v)
    if (field && field.depth > 0) {
      const clear = (size / 2 + LABEL_PAD * size) / S
      for (const o of orients) {
        const ux = Math.cos(o.angle)
        const uy = Math.sin(o.angle)
        // 先按整个字高找弦；一条都放不下时放宽到字心线离边只留小半个字高（字身可以压进离岸的留白，压不到岸）
        for (const [cl, extra] of [[clear, 0], [clear * 0.55, 0.3]]) {
          const cs = chords(field, l.x, l.y, ux, uy, cl)
          let fitted = false
          cs.forEach((c, rank) => {
            const room = c.len * S - size * 0.6
            const gap = fitGap(adv, size, room, minGap, maxGap, o.vertical)
            // 放宽后最长的一条弦仍放不下也试一下（字略出弦外，地面的容差内可用）
            if (gap === null && (rank || !extra)) return
            fitted ||= gap !== null
            const g = gap ?? minGap
            // 弦越挤代价越高（于是长条形的区域自然改竖排），离锚点越远代价越高
            const cramp = gap === null ? 1.2 : Math.max(0, 1 - room / (natural0(o.vertical) * 1.8))
            const off = Math.hypot(c.cx - l.x, c.cy - l.y) / Math.max(4, field.depth * 3)
            const cost = o.pen + extra + cramp * 0.6 + rank * 0.04 + Math.min(0.6, off * 0.25)
            // 弦有富余时字列可以往两头错开一段：弦的一端被城名占住，不必放弃整条弦
            const slack = Math.max(0, room - naturalLength(adv, size, g, o.vertical))
            for (const t of slack > size ? [0, -0.25, 0.25, -0.45, 0.45] : [0]) {
              const glyphs = straight(chars, adv, size, c.cx * S + ux * slack * t, c.cy * S + uy * slack * t, o.vertical ? 0 : o.angle, g, zh, o.vertical)
              out.push({ glyphs, gap: g, cost: cost + Math.abs(t) * 0.3 })
            }
          })
          if (fitted) break
        }
      }
    }
    // 退路：锚点附近的几个位置，字距最小
    const k = S / 2
    const r = Math.max(30 * k, Math.min(120 * k, l.span * S * 0.25))
    const offs = [[0, 0], [0, -r * 0.5], [0, r * 0.5], [-r, 0], [r, 0], [-r, -r * 0.6], [r, r * 0.6], [r, -r * 0.6], [-r, r * 0.6], [-2 * r, 0], [2 * r, 0], [0, -r], [0, r]]
    const o = orients.find((q) => q.vertical === st.vertical) ?? orients[0]
    offs.forEach(([ox, oy], idx) => {
      out.push({ glyphs: straight(chars, adv, size, l.x * S + ox, l.y * S + oy, o.vertical ? 0 : o.angle, minGap, zh, o.vertical), gap: minGap, cost: 1 + idx * 0.05 })
    })
    // 小湖、小岛（窄得放不进字）：摆在它旁边——从最深点往 8 个方向走出区域，字贴着区域边放在外面
    const bb = field?.bbox
    if ((it.kind === 'lake' || it.kind === 'island') && field && bb && (field.depth * 2 * S < size * 1.6 || field.area * S * S < naturalLength(adv, size, minGap, false) * size * 3)) {
      const tw = naturalLength(adv, size, minGap, false)
      const px = field.x0 + (field.pole[0] + 0.5) * field.g
      const py = field.y0 + (field.pole[1] + 0.5) * field.g
      const g = size * 0.35 + (it.kind === 'island' ? COAST_CLEAR * S : 0)
      const R = Math.max(bb[2] - bb[0], bb[3] - bb[1]) + 2
      const dirs: Pt[] = [[1, 0], [-1, 0], [0, -1], [0, 1], [0.8, -0.6], [-0.8, -0.6], [0.8, 0.6], [-0.8, 0.6]]
      dirs.forEach(([dx, dy], idx) => {
        // 沿这个方向最后一处还在区域里的地方
        let edge = 0
        for (let t = 0; t <= R; t += 0.5) if (fieldDist(field, px + dx * t, py + dy * t) > 0) edge = t
        const hx = Math.abs(dx) * (tw / 2) + Math.abs(dy) * (size / 2)
        const cx = (px + dx * (edge + 0.5)) * S + dx * (g + hx)
        const cy = (py + dy * (edge + 0.5)) * S + dy * (g + hx)
        out.push({ glyphs: straight(chars, adv, size, cx, cy, 0, minGap, zh, false), gap: minGap, cost: 1.8 + idx * 0.05, loose: true })
      })
    }
    return out
  }

  // ———————————————————————————— 山脉：沿山脊 ————————————————————————————

  /**
   * 山脊线：高地格按主轴切片，每片取按高度平方加权的横向位置（贴着山脊走），平滑后用 Chaikin 细分成顺滑的折线（格坐标）。
   * 太短、太碎的返回 null（照直排）
   */
  private spine(cells: number[]): Pt[] | null {
    if (cells.length < 30) return null
    const W = this.world.W
    const e = this.world.elevation
    let sw = 0
    let mx = 0
    let my = 0
    for (const c of cells) {
      const w = Math.max(0.05, e[c])
      sw += w
      mx += w * (c % W)
      my += w * Math.floor(c / W)
    }
    mx /= sw
    my /= sw
    let sxx = 0
    let syy = 0
    let sxy = 0
    for (const c of cells) {
      const w = Math.max(0.05, e[c])
      const x = (c % W) - mx
      const y = Math.floor(c / W) - my
      sxx += w * x * x
      syy += w * y * y
      sxy += w * x * y
    }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy)
    const ux = Math.cos(ang)
    const uy = Math.sin(ang)
    let u0 = Infinity
    let u1 = -Infinity
    for (const c of cells) {
      const u = ((c % W) - mx) * ux + (Math.floor(c / W) - my) * uy
      if (u < u0) u0 = u
      if (u > u1) u1 = u
    }
    const len = u1 - u0
    if (len < 12) return null
    const K = Math.max(6, Math.min(40, Math.round(len / 6)))
    const bin = len / K
    const bw = new Float64Array(K)
    const bv = new Float64Array(K)
    for (const c of cells) {
      const x = (c % W) - mx
      const y = Math.floor(c / W) - my
      const k = Math.min(K - 1, Math.floor((x * ux + y * uy - u0) / bin))
      const w = Math.max(0.05, e[c]) ** 2
      bw[k] += w
      bv[k] += w * (-x * uy + y * ux)
    }
    let pts: Pt[] = []
    for (let k = 0; k < K; k++) if (bw[k] > 0) pts.push([u0 + (k + 0.5) * bin, bv[k] / bw[k]])
    if (pts.length < 4) return null
    // 横向位置平滑三遍（两端不动）
    for (let pass = 0; pass < 3; pass++) pts = pts.map((p, i) => (i && i < pts.length - 1 ? [p[0], (pts[i - 1][1] + 2 * p[1] + pts[i + 1][1]) / 4] : p))
    return chaikin(
      pts.map(([u, v]) => [mx + u * ux - v * uy, my + u * uy + v * ux]),
      2,
    )
  }

  /** 区域多边形里的陆地格 */
  private polyCells(a: Area): number[] {
    const { W, H, elevation } = this.world
    const [x0, y0, x1, y1] = bboxOf(a.poly)
    const out: number[] = []
    const cross: number[] = []
    const xa = Math.max(0, Math.ceil(x0))
    const xb = Math.min(W - 1, Math.floor(x1))
    // 逐行求一次多边形的交点，按奇偶规则扫过去（与逐格 inPoly 相同）
    for (let y = Math.max(0, Math.ceil(y0)); y <= Math.min(H - 1, Math.floor(y1)); y++) {
      const n = polyCrossings(a.poly, y, cross).length
      let k = 0
      for (let x = xa; x <= xb; x++) {
        while (k < n && cross[k] <= x) k++
        if (k === n) break
        if ((n - k) & 1 && elevation[y * W + x] > 0) out.push(y * W + x)
      }
    }
    return out
  }

  /** 自弧长 s0 起沿路径排一行字：中日文直立（读序不顺的不要），拉丁字母随路径转；c 为字列中点的弧长 */
  private alongLine(path: Polyline, chars: string[], adv: number[], size: number, s0: number, gap: number, maxTurn: number, maxBend: number): { glyphs: Glyph[]; c: number } | null {
    const up = lang !== 'en'
    const glyphs = up ? walkUpright(path, chars, size, s0, size + gap) : alongRotated(path, chars, adv, s0, gap, maxTurn, maxBend)
    if (!glyphs || (up && !readsForward(glyphs))) return null
    return { glyphs, c: (s0 + glyphs[glyphs.length - 1].at!) / 2 }
  }

  /**
   * 沿曲线逐字排一条注记的候选（山脉名顺着山脊走、国名顺着国土的中轴走）：字距放宽到铺开曲线的一部分。
   * 英文字随曲线转（转角、相邻两字的转角差都有上限）；中日文字保持直立，只是排在曲线上（横向的从左往右读，纵向的从上往下读）。
   * line 是像素坐标
   */
  private curveCands(name: string, line: Pt[], st: TextStyle, fracs = [0.5, 0.4, 0.6, 0.3, 0.7], maxGapK = 1.6, fill = 0.7): Placement[] {
    const up = lang !== 'en'
    const chars = this.chars(name, st)
    const n = chars.length
    const size = st.size
    const adv = this.advances(chars, st)
    const natural = adv.reduce((a, b) => a + b, 0)
    const pl = readingOrder(line, up)
    const path = new Polyline(pl)
    const L = path.length
    if (L < natural * 1.05 + size) return []
    const gap = n > 1 ? Math.max(st.spacing * size, Math.min(size * maxGapK, (Math.min(L * fill, natural * 2.4) - natural) / (n - 1))) : 0
    const total = natural + gap * (n - 1)
    if (total > L) return []
    const out: Placement[] = []
    for (const f of fracs) {
      const s0 = L * f - total / 2
      if (s0 < 0 || s0 + total > L) continue
      const row = this.alongLine(path, chars, adv, size, s0, gap, 1.1, 0.5)
      if (!row) continue
      const { glyphs, c } = row
      out.push({ glyphs, gap, cost: Math.abs(f - 0.5), along: { line: pl, c, up } })
    }
    return out
  }

  // ———————————————————————————— 河流：排在河道一侧 ————————————————————————————

  /**
   * 河名的候选：河道先抹平小弯，再往两侧各平移出一条字心线，字沿这条线排在河的一侧。
   * 中日文每个字正立（平移量按方框字在法线方向的半宽随走向变），逐字核对读序；拉丁字母随河道转、转角差有上限。
   * 每个字都要离开河道（方框外扩半个河宽也碰不到河道上的点）；fracs 是字列中点在河道上的位置
   */
  private riverCands(name: string, raw: Pt[], st: TextStyle, fracs: number[]): Placement[] {
    const up = lang !== 'en'
    const k = this.S / 2
    const size = st.size
    const chars = this.chars(name, st)
    const n = chars.length
    const adv = this.advances(chars, st)
    const step = Math.max(1, size * 0.4)
    const dense = resample(raw, step)
    if (dense.length < 4) return []
    const smooth = smoothLine(dense, Math.max(2, (size * 1.2) / step))
    // 河道的半宽（最宽一档）与字和河之间的空
    const hw = 2.1 * k
    const space = size * 0.18
    const probe = resample(raw, 1.5 * k)
    const clearOf = (gs: Glyph[]) =>
      gs.every((g) => {
        const c = Math.cos(g.a)
        const s = Math.sin(g.a)
        const ex = g.w / 2 + hw
        const ey = size / 2 + hw
        for (const [px, py] of probe) {
          const dx = px - g.x
          const dy = py - g.y
          if (Math.abs(dx) > ex + size && Math.abs(dy) > ey + size) continue
          if (Math.abs(dx * c + dy * s) < ex && Math.abs(-dx * s + dy * c) < ey) return false
        }
        return true
      })
    const out: Placement[] = []
    const natural = up ? n * size : adv.reduce((a, b) => a + b, 0)
    for (const side of [1, -1] as const) {
      const off = offsetLine(smooth, side, up ? (nx, ny) => hw + space + (size / 2) * (Math.abs(nx) + Math.abs(ny)) : () => hw + space + size * 0.5)
      const pl = readingOrder(off, up)
      const path = new Polyline(pl)
      const L = path.length
      const gap = up ? Math.max(st.spacing * size, size * 0.12) : st.spacing * size
      const total = natural + gap * (n - 1)
      if (L < total * 1.1) continue
      for (const f of fracs) {
        const s0 = L * f - total / 2
        if (s0 < 0 || s0 + total * 1.05 > L) continue
        const row = this.alongLine(path, chars, adv, size, s0, gap, 0.9, 0.35)
        if (!row || !clearOf(row.glyphs)) continue
        const { glyphs, c } = row
        // 字在河的上方 / 左侧略优先（地图上的习惯）
        const above = glyphs.reduce((a, g) => a + g.y, 0) / n < path.at(c).p[1] ? 0 : 0.04
        out.push({ glyphs, gap, cost: Math.abs(f - 0.5) * 0.6 + above, along: { line: pl, c, up } })
      }
    }
    return out
  }

  // ———————————————————————————— 国名：沿国土的中轴 ————————————————————————————

  /**
   * 国名的候选：对国土做距离变换，从几个最深点每隔 5° 发射线，两条射线拼成一条路径（拐角不超过 35°）。
   * 横排要求整体倾斜不超过 25°，中日文竖排要求接近竖直、且字号比横排大 1.25 倍以上才用（主题偏好竖排的不要求）。
   * 字号从按面积定的级别往小试（每档约 7%），取放得下的最大一档，再往小补两档做退路
   */
  private realmCands(r: { area: number }, name: string, field: RegionField): { st: TextStyle; cands: Placement[] }[] {
    const S = this.S
    const zh = lang !== 'en'
    const flat = !!this.theme.labels.uniform
    const seeds = deepPoints(field, 3)
    if (!seeds.length) return []
    const dAng = Math.PI / 36
    const nr = 72
    const top = this.realmTier(r.area)
    const ladder: number[] = []
    for (let dt = 0.5; dt >= -3; dt -= 0.5) if (top + dt >= -0.5) ladder.push(dt)
    type Fit = { dt: number; st: TextStyle; path: Pt[]; len: number; vertical: boolean }
    const fits: Fit[] = []
    const fitOf = (vertical: boolean): Fit[] => {
      const found: Fit[] = []
      for (const dt of ladder) {
        const st = this.style('realm', r.area, false, dt)
        const chars = this.chars(name, st)
        const adv = this.advances(chars, st)
        const need = naturalLength(adv, st.size, st.spacing * st.size, vertical) + st.size * 0.6
        const clear = (st.size / 2 + LABEL_PAD * st.size) / S
        let best: Fit | null = null
        for (const [sx, sy] of seeds) {
          const rs = rays(field, sx, sy, clear, dAng)
          for (let i = 0; i < nr; i++) {
            for (let dj = -7; dj <= 7; dj++) {
              const j = (i + 36 + dj + nr) % nr
              if (j <= i && Math.abs(dj) < 7) continue
              const len = (rs[i] + rs[j]) * S
              if (len < need || (best && len <= best.len)) continue
              const e1: Pt = [(sx + Math.cos(i * dAng) * rs[i]) * S, (sy + Math.sin(i * dAng) * rs[i]) * S]
              const e2: Pt = [(sx + Math.cos(j * dAng) * rs[j]) * S, (sy + Math.sin(j * dAng) * rs[j]) * S]
              let a = Math.atan2(e2[1] - e1[1], e2[0] - e1[0])
              if (a > Math.PI / 2) a -= Math.PI
              if (a < -Math.PI / 2) a += Math.PI
              if (vertical ? Math.abs(Math.abs(a) - Math.PI / 2) > 0.35 : Math.abs(a) > (flat ? 0.05 : 0.44)) continue
              best = { dt, st, path: [e1, [sx * S, sy * S], e2], len, vertical }
            }
          }
        }
        if (best) {
          found.push(best)
          if (found.length >= 3) break
        }
      }
      return found
    }
    const horiz = fitOf(false)
    const vert = zh && !flat && [...name].length >= 2 ? fitOf(true) : []
    const hs = horiz[0]?.st.size ?? 0
    const vs = vert[0]?.st.size ?? 0
    const useV = vs > 0 && (this.theme.labels.vertical.includes('realm') ? vs >= hs : vs >= hs * 1.25)
    fits.push(...(useV ? [...vert, ...horiz] : [...horiz, ...vert]))
    return fits.map((f, idx) => {
      const st = f.st
      const chars = this.chars(name, st)
      const adv = this.advances(chars, st)
      const minGap = st.spacing * st.size
      const maxGap = flat ? minGap : (MAX_GAP.realm ?? 0.8) * st.size
      const base = idx * 0.25
      const cands: Placement[] = []
      const [e1, m, e2] = f.path
      // 拐角小的照直排（弦的中点为字列中点），拐得多的顺着两段折线排
      const a1 = Math.atan2(m[1] - e1[1], m[0] - e1[0])
      const a2 = Math.atan2(e2[1] - m[1], e2[0] - m[0])
      let bend = Math.abs(a2 - a1)
      if (bend > Math.PI) bend = Math.PI * 2 - bend
      if (bend < 0.14 || flat || f.vertical) {
        const gap = fitGap(adv, st.size, f.len - st.size * 0.6, minGap, maxGap, f.vertical) ?? minGap
        let ang = Math.atan2(e2[1] - e1[1], e2[0] - e1[0])
        if (ang > Math.PI / 2) ang -= Math.PI
        if (ang < -Math.PI / 2) ang += Math.PI
        const cx = (e1[0] + e2[0]) / 2
        const cy = (e1[1] + e2[1]) / 2
        // 中点往最深点那边挪一半：两条射线不等长时弦的中点偏向长的一边
        const px = (cx + m[0]) / 2
        const py = (cy + m[1]) / 2
        for (const [qx, qy, c] of [[px, py, 0], [m[0], m[1], 0.05], [cx, cy, 0.08]] as [number, number, number][]) {
          cands.push({ glyphs: straight(chars, adv, st.size, qx, qy, f.vertical ? 0 : flat ? 0 : ang, gap, zh, f.vertical), gap, cost: base + c })
        }
      } else {
        const line = chaikin([e1, m, e2], 3) as Pt[]
        for (const p of this.curveCands(name, line, st, [0.5, 0.42, 0.58], (MAX_GAP.realm ?? 0.8), 0.72)) cands.push({ ...p, cost: base + p.cost * 0.3 })
      }
      // 退路：最深点上照直排，字距最小
      cands.push({ glyphs: straight(chars, adv, st.size, seeds[0][0] * S, seeds[0][1] * S, 0, minGap, zh, false), gap: minGap, cost: base + 0.6 })
      return { st, cands }
    })
  }

  /** 分两行居中的候选（多个词的拉丁字母长名字）：两行长短最接近处断开，中点在国土里按网格撒点，离最深处越远代价越高 */
  private stackedCands(name: string, st: TextStyle, field: RegionField): Placement[] {
    const words = name.split(' ')
    if (lang !== 'en' || words.length < 2 || !field.bbox) return []
    const S = this.S
    const size = st.size
    const gap = st.spacing * size * 0.6
    const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])
    const [top, bottom] = cuts.reduce((a, b) => (Math.max(a[0].length, a[1].length) <= Math.max(b[0].length, b[1].length) ? a : b)).map((t) => {
      const chars = this.chars(t, st)
      return { chars, adv: this.advances(chars, st) }
    })
    const [x0, y0, x1, y1] = field.bbox
    const px = field.x0 + (field.pole[0] + 0.5) * field.g
    const py = field.y0 + (field.pole[1] + 0.5) * field.g
    const step = Math.max(2, Math.sqrt(((x1 - x0) * (y1 - y0)) / 400))
    const far = Math.max(8, Math.hypot(x1 - x0, y1 - y0) / 2)
    const out: Placement[] = []
    const at = (x: number, y: number) => {
      const line = (t: typeof top, dy: number) => straight(t.chars, t.adv, size, x * S, y * S + dy * size, 0, gap, false, false)
      out.push({ glyphs: [...line(top, -0.62), ...line(bottom, 0.62)], gap, cost: 0.5 + (Math.hypot(x - px, y - py) / far) * 0.6 })
    }
    at(px, py)
    for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) if (fieldDist(field, x, y) * S > size) at(x, y)
    return out
  }

  // ———————————————————————————— 城市 ————————————————————————————

  /** 城市符号的半径 */
  private dotR(big: boolean) {
    return (big ? 4.2 : 2.6) * (this.S / 2)
  }

  /** 城名的 8 个候选方位（右、左、右上、左上、右下、左下、上、下），按地图习惯的优先顺序 */
  private cityCands(l: Label, name: string, st: TextStyle, big: boolean): Placement[] {
    const S = this.S
    const x = l.x * S
    const y = l.y * S
    const r = this.dotR(big)
    const chars = this.chars(name, st)
    const adv = this.advances(chars, st)
    const size = st.size
    const gapC = st.spacing * size
    const tw = naturalLength(adv, size, gapC, false)
    const g = size * 0.3
    const dy = r * 0.7 + size * 0.55
    const spots: [number, number][] = [
      [x + r + g + tw / 2, y],
      [x - r - g - tw / 2, y],
      [x + r * 0.7 + tw / 2, y - dy],
      [x - r * 0.7 - tw / 2, y - dy],
      [x + r * 0.7 + tw / 2, y + dy],
      [x - r * 0.7 - tw / 2, y + dy],
      [x, y - r - size * 0.75],
      [x, y + r + size * 0.75],
    ]
    return spots.map(([cx, cy], i) => ({ glyphs: straight(chars, adv, size, cx, cy, 0, gapC, lang !== 'en', false), gap: gapC, cost: i * 0.1 }))
  }

  /** 已经放好的城市 */
  private named = new Set<Label>()

  private cityDot(l: Label, big: boolean): Box {
    const r = this.dotR(big) + 1
    const x = l.x * this.S
    const y = l.y * this.S
    return { x0: x - r, y0: y - r, x1: x + r, y1: y + r }
  }

  /** 城市：符号 + 8 个方位择一放字；符号压到已放的，或字哪里都放不下，就不画这座城 */
  private city(l: Label, realmCapital: boolean): boolean {
    const st = this.style(l.kind, l.weight, realmCapital)
    const big = l.kind === 'capital' || realmCapital
    const dot = this.cityDot(l, big)
    if (this.grid.hits(dot)) return false
    const chosen = this.choose(this.cityCands(l, placeName(l), st, big), st, undefined, 0, (boxes) => !boxes.some((b) => overlaps(b, dot)))
    if (!chosen) return false
    this.grid.add(dot)
    this.take(chosen)
    this.named.add(l)
    const x = l.x * this.S
    const y = l.y * this.S
    this.paint(chosen, st, undefined, [x, y])
    // 城市符号与城市名同一个锚点：放大时一起保持屏幕大小
    labelCtx(this.ctx).beginLabel?.(x, y)
    this.marker(x, y, this.dotR(big), big)
    labelCtx(this.ctx).endLabel?.()
    return true
  }

  private marker(x: number, y: number, r: number, big: boolean) {
    const ctx = this.ctx
    const k = this.S / 2
    const ink = this.theme.labels.city
    const paper = this.theme.labels.halo
    ctx.save()
    ctx.lineWidth = 1.2 * k
    ctx.strokeStyle = ink
    ctx.fillStyle = ink
    switch (this.theme.labels.city_marker) {
      case 'castle': {
        // 城堡：带垛口的小塔
        const w = r * 1.1
        const h = r * (big ? 2.1 : 1.6)
        ctx.fillStyle = paper
        ctx.beginPath()
        ctx.rect(x - w, y - h * 0.6, w * 2, h)
        ctx.fill()
        ctx.stroke()
        ctx.beginPath()
        for (let t = 0; t < 3; t++) ctx.rect(x - w + t * w * 0.8, y - h * 0.6 - r * 0.5, w * 0.4, r * 0.5)
        ctx.fillStyle = ink
        ctx.fill()
        if (big) {
          ctx.beginPath()
          ctx.moveTo(x, y - h * 0.6 - r * 0.5)
          ctx.lineTo(x, y - h * 1.3)
          ctx.lineTo(x + r, y - h * 1.15)
          ctx.lineTo(x, y - h)
          ctx.stroke()
        }
        break
      }
      case 'square': {
        const s = big ? r * 1.2 : r * 0.9
        ctx.fillStyle = paper
        ctx.fillRect(x - s, y - s, s * 2, s * 2)
        ctx.strokeRect(x - s, y - s, s * 2, s * 2)
        if (big) ctx.strokeRect(x - s * 0.5, y - s * 0.5, s, s)
        break
      }
      case 'star':
        if (big) {
          ctx.beginPath()
          for (let t = 0; t < 10; t++) {
            const a = -Math.PI / 2 + (t * Math.PI) / 5
            const rr = t % 2 ? r * 0.5 : r * 1.35
            ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr)
          }
          ctx.closePath()
          ctx.fillStyle = '#7a2f2f'
          ctx.fill()
          ctx.strokeStyle = paper
          ctx.lineWidth = 0.8 * k
          ctx.stroke()
          break
        }
      // 普通城市与 dot 相同
      // falls through
      default:
        if (big) {
          ctx.fillStyle = paper
          ctx.beginPath()
          ctx.arc(x, y, r, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = ink
          ctx.beginPath()
          ctx.arc(x, y, r * 0.45, 0, Math.PI * 2)
          ctx.fill()
        } else {
          ctx.strokeStyle = paper
          ctx.beginPath()
          ctx.arc(x, y, r, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
        }
    }
    ctx.restore()
  }

  /**
   * 面状注记标的区域（查看器放大后原位置不在视口里时，注记挪到区域露出来的那一角，见 TextItem.area）：
   * 有名字的区域（大陆、海、湾、湖、地形区……，见 gen/areas）取多边形里、且是区域本体的格子；国名是国土。
   * 不属于任何区域的注记不挪。位图 4 格一取样
   */
  private areas() {
    const { world, S } = this
    const { W, H } = world
    const cell = 4 * S
    const cache = new Map<object, AreaMask>()
    return (it: { kind: Kind; realm?: number; area?: Area }): AreaMask | undefined => {
      const key = it.area ?? (it.kind === 'realm' ? this.regions.list[it.realm!] : null)
      if (!key) return undefined
      const hit = cache.get(key)
      if (hit) return hit
      let m: AreaMask
      if (it.area) {
        // 区域：多边形里、且是区域本体（水域只算海面或湖面，陆地只算陆地）的格子
        const a = it.area
        const member = areaMember(world, a.kind)
        const [x0, y0, x1, y1] = bboxOf(a.poly)
        m = rasterPoly(
          [(x0 + 0.5) * S, (y0 + 0.5) * S, (x1 + 0.5) * S, (y1 + 0.5) * S],
          cell,
          a.poly,
          (v) => v / S - 0.5,
          (gx, gy) => member(cellAt(world, gx, gy)),
        )
      } else m = rasterArea([0, 0, W * S, H * S], cell, (x, y) => this.regions.raster[Math.min(H - 1, Math.floor(y / S)) * W + Math.min(W - 1, Math.floor(x / S))] === it.realm)
      cache.set(key, m)
      return m
    }
  }

  /**
   * 排布的先后（数值大的先放）：类别定一个基数，同类按规模在一段范围里浮动，相邻类别的范围交错——
   * 大海、大国排在小城前面，但一片小海湾不会压过所有国名
   */
  private priority(kind: Kind, weight: number, capital = false): number {
    const share = weight / (this.world.W * this.world.H)
    switch (kind) {
      case 'ocean':
        return 1000
      case 'capital':
        return 950
      case 'continent':
        return 880 + 60 * logT(share, 0.02, 0.25)
      case 'realm':
        return 760 + 120 * logT(share, 0.004, 0.08)
      case 'range':
        return 560 + 160 * logT(weight, 150, 4000)
      case 'sea':
        return 520 + 200 * logT(weight, 15000, 80000)
      case 'bay':
        return 430 + 100 * logT(share, 0.001, 0.02)
      case 'river':
        return 360 + 200 * logT(weight, 400, 40000)
      case 'island':
        return 260 + 220 * logT(share, 0.0005, 0.02)
      case 'lake':
        return 240 + 160 * logT(weight, 125, 8000)
      case 'basin':
      case 'desert':
      case 'forest':
        return 220 + 160 * logT(share, 0.002, 0.03)
      default:
        return capital ? 700 : 300 + 220 * logT(weight, 3000, 30000)
    }
  }

  /** 按优先级排布全部注记 */
  all() {
    const { world, S, theme } = this
    // 政区图与带真实行政区划的区域图标注政区名（省会按首府的样式画）；文化图上标文化名
    const realms = !!(theme.realms || world.admin || this.political)
    const capitals = new Set(realms ? world.realms.map((r) => r.capital) : [])
    // 由区域推出来的地名按区域画（名字、位置可能改过）；其余照原注记
    const areas = this.areaList ?? []
    this.dropStaleFields(areas)
    const covered = new Set(areas.map((a) => a.label).filter((i): i is number => i !== undefined))
    const items: Item[] = []
    world.labels.forEach((l, i) => {
      if (covered.has(i)) return
      const capital = capitals.has(i)
      items.push({ kind: l.kind, weight: l.weight, label: l, capital, pri: this.priority(l.kind, l.weight, capital) })
    })
    for (const a of areas) {
      const src = a.label !== undefined ? world.labels[a.label] : undefined
      const label: Label = {
        kind: a.kind === 'bay' ? 'sea' : a.kind,
        name: a.name,
        zh: a.zh,
        ja: a.ja,
        x: a.at[0],
        y: a.at[1],
        angle: src?.angle ?? 0,
        weight: src?.weight ?? a.cells,
        span: src?.span ?? Math.sqrt(a.cells) * 1.2,
      }
      items.push({ kind: a.kind, weight: label.weight, label, area: a, pri: this.priority(a.kind, a.kind === 'bay' ? a.cells : label.weight) })
    }
    if (realms) this.regions.list.forEach((r, i) => !('noLabel' in r && r.noLabel) && items.push({ kind: 'realm', weight: r.area, realm: i, pri: this.priority('realm', r.area) }))
    // 政区图上大陆名让位给国名
    const queue = items.filter((it) => !(realms && it.kind === 'continent'))
    const areaOf = labelCtx(this.ctx).beginLabel ? this.areas() : () => undefined
    // 长河的重复标注排在全部注记之后，见缝插针
    const later: Item[] = []
    const order = (list: Item[]) => list.sort((a, b) => b.pri - a.pri || b.weight - a.weight)
    const riverSpots = new Map<Label, Pt[]>()
    const list = order(queue)
    for (let qi = 0; qi < list.length || later.length; qi++) {
      // 正常队列排完后接着排长河的重复标注
      if (qi >= list.length) list.push(later.shift()!)
      const it = list[qi]
      if (it.kind === 'realm') {
        this.placeRealm(it, areaOf(it))
        continue
      }
      const l = it.label!
      if (isSettlement(l)) {
        this.city(l, !!it.capital)
        continue
      }
      const st = this.style(it.kind, l.weight)
      const name = placeName(l)
      // 统一样式（游戏地图式）的地名一律水平紧排，不顺山脊弯排、不随走向倾斜
      const flat = !!this.theme.labels.uniform
      if (it.kind === 'river') {
        if (l.path) this.placeRiver(it, l, name, st, riverSpots, later)
        continue
      }
      if (it.kind === 'range' && !flat) {
        // 山脉名顺着山脊排；山太短、弯得太急或放不下时照直排
        const line = this.spine(it.area ? this.polyCells(it.area) : rangeCells(world, l))
        if (line) {
          const c = this.choose(this.curveCands(name, line.map(([x, y]) => [x * S, y * S] as Pt), st), st, this.needOf('range'), TOLERANCE.range)
          if (c) {
            this.take(c)
            this.paint(c, st, undefined, undefined, undefined, true)
            continue
          }
        }
      }
      const field = AREAL.includes(it.kind) ? this.fieldOf(it) : null
      // 山脉名常比山脉本身长，只要求落在陆地上
      const need = field && it.kind !== 'range' ? (x: number, y: number) => fieldDist(field, x, y) > 0 : this.needOf(it.kind)
      const cands = this.arealCands(it, l, name, st, field)
      const c = this.choose(cands, st, need, TOLERANCE[it.kind] ?? 0.2)
      if (!c) continue
      this.take(c)
      this.paint(c, st, undefined, undefined, areaOf(it))
    }
  }

  /** 区域改过形状或删掉后，旧形状的距离场不会再用到：不在现有区域里的键丢掉（国名与注记的键有限，留着） */
  private dropStaleFields(areas: Area[]) {
    const cache = FIELD_CACHE.get(this.world)
    if (!cache) return
    const live = new Set(areas.map(areaKey))
    for (const k of cache.keys()) if (k.startsWith('a:') && !live.has(k)) cache.delete(k)
  }

  /**
   * 国名：沿国土中轴的候选从大字号往小挑；不许压住本国都城的符号，也要给都城名留下至少一个放得下的方位（都城后放）
   */
  private placeRealm(it: Item, area?: AreaMask) {
    const { world } = this
    const r = this.regions.list[it.realm!]
    const field = this.fieldOf(it)
    if (!field) return
    const name = placeName(r)
    const look = this.theme.political
    const fill = look.palette[r.color]
    const col = this.theme.labels.uniform?.color ?? look.label?.(fill) ?? `rgb(${fill.map((v) => Math.round(v * 0.42)).join(',')})`
    // 文化没有都城；首都排在国名前面，已经放好的不必再留位置
    const seat = 'capital' in r ? world.labels[r.capital] : undefined
    const cap = seat && !this.named.has(seat) ? seat : undefined
    const capSt = cap ? this.style(cap.kind, cap.weight, true) : null
    const capDot = cap ? this.cityDot(cap, true) : null
    const capBoxes = cap && capSt ? this.cityCands(cap, placeName(cap), capSt, true).map((p) => unionBox(this.boxesOf(p, capSt))) : []
    const keepRoom = (boxes: Box[]) => {
      if (!capDot) return true
      if (boxes.some((b) => overlaps(b, capDot))) return false
      return capBoxes.some((cb) => this.inside(cb) && !this.grid.hits(cb) && !boxes.some((b) => overlaps(b, cb)))
    }
    const need = (x: number, y: number) => fieldDist(field, x, y) > 0
    const put = (st: TextStyle, cands: Placement[], tol = TOLERANCE.realm) => {
      const c = this.choose(cands, st, need, tol, keepRoom)
      if (!c) return false
      this.take(c)
      this.paint(c, st, col, undefined, area)
      return true
    }
    for (const { st, cands } of this.realmCands(r, name, field)) if (put(st, cands)) return
    // 沿中轴的几条都放不下（名字太长，或国土中间被罗盘、图例占住）：在国土里找其余的弦、拉丁字母的长名字分两行排，
    // 字号逐级往小试；到最小一级还放不下的小国允许越出国界（最多一半）
    const l: Label = { kind: 'continent', name: r.name, zh: r.zh, x: r.x, y: r.y, angle: 0, weight: r.area, span: Math.sqrt(r.area) * 1.2 }
    let last: { st: TextStyle; cands: Placement[] } | undefined
    for (let dt = 0; dt >= -4 && this.realmTier(r.area) + dt >= 0; dt -= 0.5) {
      const st = this.style('realm', r.area, false, dt)
      last = { st, cands: [...this.arealCands(it, l, name, st, field), ...this.stackedCands(name, st, field)] }
      if (put(st, last.cands)) return
    }
    if (last) put(last.st, last.cands, 0.5)
  }

  /**
   * 河名：排在河道一侧。长河（河道长过名字很多倍）隔一段再标一次，最多三次；重复的排在全部注记之后、彼此离得够远
   */
  private placeRiver(it: Item, l: Label, name: string, st: TextStyle, spots: Map<Label, Pt[]>, later: Item[]) {
    const S = this.S
    const k = S / 2
    const raw: Pt[] = []
    for (let q = 0; q + 1 < l.path!.length; q += 2) raw.push([l.path![q] * S, l.path![q + 1] * S])
    const len = new Polyline(raw).length
    const nameLen = [...name].length * st.size * 1.2
    const rep = it.repeat ?? 0
    const fracs = rep ? [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9] : [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]
    const prev = spots.get(l) ?? []
    const far = Math.max(380 * k, nameLen * 4)
    let cands = this.riverCands(name, raw, st, fracs)
    if (prev.length) {
      cands = cands.filter((p) => {
        const g = p.glyphs[p.glyphs.length >> 1]
        return prev.every(([x, y]) => Math.hypot(g.x - x, g.y - y) >= far)
      })
    }
    const c = this.choose(cands, st, this.needOf('river'), TOLERANCE.river)
    if (!c) return
    this.take(c)
    const g = c.p.glyphs[c.p.glyphs.length >> 1]
    spots.set(l, [...prev, [g.x, g.y]])
    // 只标一次的河名在查看器里可以顺着河道滑进视口；标了几次的不滑（免得几处滑到一起）
    const repeats = len > Math.max(6 * nameLen, 520 * k)
    this.paint(c, st, undefined, undefined, undefined, !repeats)
    if (repeats && rep < 2) later.push({ ...it, repeat: rep + 1, pri: 0 })
  }
}
