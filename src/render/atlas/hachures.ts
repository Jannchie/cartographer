import type { World } from '../../gen/types'
import { contourGrid, contours, simplify } from '../../gen/contour'
import { blur, sampleField } from '../../gen/util'
import type { Fields } from './fields'

/** 起画的海拔、等高距（km） */
const H0 = 0.12
const STEP = 0.14
/** 坡度（km/格）：低于 SLOPE_MIN 的平地不画，SLOPE_MAX 以上线宽封顶 */
const SLOPE_MIN = 0.03
const SLOPE_MAX = 0.3
/** 线宽分档：同档的短线并成一条路径 */
const BINS = 6

const smoothCache = new WeakMap<World, Float32Array>()
function smoothed(world: World) {
  let e = smoothCache.get(world)
  if (e) return e
  const { W, H, elevation } = world
  e = new Float32Array(W * H)
  for (let i = 0; i < e.length; i++) e[i] = Math.max(0, elevation[i])
  blur(e, W, H, 1, 2)
  smoothCache.set(world, e)
  return e
}

/**
 * 晕滃线（Lehmann 晕滃法）：铜版地图用短线的疏密粗细表现坡度——沿最陡下坡方向画线，
 * 坡越陡线越粗、越黑，平地留白；再加一点斜照：朝西北光源的坡线条减细，背光坡加粗。
 * 做法：每隔一个等高距取一条等高线，沿线等距布下起点（相邻两级错开半个间距），
 * 从起点顺着下坡方向积分到下一级等高线为止（太短补到最短长度，太长截断）。
 * 线是直接画在画布上的普通描边，矢量纸图经 Recorder 录成路径。
 */
export function drawHachures(ctx: CanvasRenderingContext2D, f: Fields, color: string) {
  const { world, S, W, H } = f
  const k = S / 2
  const e = smoothed(world)
  let top = 0
  for (let i = 0; i < e.length; i++) if (e[i] > top) top = e[i]
  const at = (x: number, y: number) => sampleField(e, W, H, x, y)
  /** 布点间距、最短与最长线长（格） */
  const gap = (3.4 * k) / S
  const minLen = (1.8 * k) / S
  const maxLen = (9 * k) / S
  const dt = 0.3
  const paths: number[][] = Array.from({ length: BINS }, () => [])
  const grid = contourGrid(e, W, H, false)
  let row = 0
  for (let lv = H0; lv < top; lv += STEP, row++) {
    for (const raw of contours(e, W, H, lv, false, grid)) {
      const r = simplify(raw, 0.25)
      const n = r.length / 2
      if (n < 2) continue
      // 沿等高线按弧长布点；奇数级错开半个间距
      let next = row & 1 ? gap / 2 : 0
      let walked = 0
      for (let j = 1; j < n; j++) {
        const ax = r[j * 2 - 2]
        const ay = r[j * 2 - 1]
        const sx = r[j * 2] - ax
        const sy = r[j * 2 + 1] - ay
        const sl = Math.hypot(sx, sy)
        while (next <= walked + sl) {
          const u = (next - walked) / (sl || 1)
          trace(ax + sx * u, ay + sy * u, lv)
          next += gap
        }
        walked += sl
      }
    }
  }

  /** 从 (x, y) 顺下坡方向画一笔，止于 lv − STEP 的等高线 */
  function trace(x: number, y: number, lv: number) {
    const pts = [x, y]
    let len = 0
    let slopeSum = 0
    let facingSum = 0
    let steps = 0
    while (len < maxLen) {
      const gx = at(x + 0.5, y) - at(x - 0.5, y)
      const gy = at(x, y + 0.5) - at(x, y - 0.5)
      const g = Math.hypot(gx, gy)
      if (g < SLOPE_MIN) break
      x -= (gx / g) * dt
      y -= (gy / g) * dt
      len += dt
      slopeSum += g
      facingSum += ((gx + gy) * Math.SQRT1_2) / g
      steps++
      if (steps % 3 === 0) pts.push(x, y)
      if (len >= minLen && at(x, y) <= lv - STEP) break
      if (at(x, y) <= 0.02) break
    }
    if (len < minLen * 0.6) return
    if (steps % 3) pts.push(x, y)
    const slope = slopeSum / steps
    const facing = facingSum / steps
    const t = Math.min(1, Math.max(0, (slope - SLOPE_MIN) / (SLOPE_MAX - SLOPE_MIN)))
    // 坡度定基础线宽，斜照只做修饰：朝光的减细、背光的加粗
    const w = Math.sqrt(t) * (1 - 0.4 * facing)
    const bin = Math.min(BINS - 1, Math.max(0, Math.floor(w * BINS * 0.8)))
    const out = paths[bin]
    out.push(pts.length / 2)
    for (const v of pts) out.push((v + 0.5) * S)
  }

  ctx.save()
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  for (let b = 0; b < BINS; b++) {
    const p = paths[b]
    if (!p.length) continue
    ctx.lineWidth = (0.32 + 0.24 * b) * k
    ctx.globalAlpha = 0.55 + 0.07 * b
    ctx.beginPath()
    for (let i = 0; i < p.length; ) {
      const m = p[i++]
      ctx.moveTo(p[i], p[i + 1])
      for (let j = 1; j < m; j++) ctx.lineTo(p[i + j * 2], p[i + j * 2 + 1])
      i += m * 2
    }
    ctx.stroke()
  }
  ctx.restore()
}
