/** 牧场上的牲口：每块牧场一两小群，各头的位置（二维地图画成小圆，沙盘上立成牲口） */
import { centroid, pointInPoly, signedArea, type P } from './geom'
import type { Field } from './types'

export function flock(f: Field): P[] {
  if (f.kind !== 'pasture') return []
  const a = signedArea(f.poly)
  if (Math.abs(a) < 1500) return []
  const out: P[] = []
  // 由田块自身的色调取确定的随机：同一块地总是同样的一群
  let h = Math.floor(f.tone * 1e9) >>> 0
  const rnd = () => ((h = (Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296)
  const c = centroid(f.poly)
  const flocks = Math.abs(a) > 6000 ? 2 : 1
  for (let g = 0; g < flocks; g++) {
    const fc: P = [c[0] + (rnd() - 0.5) * Math.sqrt(Math.abs(a)) * 0.45, c[1] + (rnd() - 0.5) * Math.sqrt(Math.abs(a)) * 0.45]
    const n = 3 + Math.floor(rnd() * 5)
    for (let k = 0; k < n; k++) {
      const q: P = [fc[0] + (rnd() - 0.5) * 9, fc[1] + (rnd() - 0.5) * 7]
      if (pointInPoly(q, f.poly)) out.push(q)
    }
  }
  return out
}
