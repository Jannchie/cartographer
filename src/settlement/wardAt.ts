import { bboxOf, BoxGrid, pointInPoly, type P } from './geom'
import type { Settlement, Ward } from './types'

/** 点所在的片区（重叠时取生成在前的）：按格子索引，大城有几千片区、上万道院墙要查 */
export function wardIndex(wards: readonly Ward[]): (p: P) => Ward | undefined {
  const grid = new BoxGrid<Ward>(48)
  for (const w of wards) grid.add(bboxOf(w.poly), w)
  return (p) => grid.at(p).find((w) => pointInPoly(p, w.poly))
}

const cache = new WeakMap<Settlement, ReturnType<typeof wardIndex>>()
/** 生成好的聚落里，点所在的片区 */
export function wardAt(st: Settlement, p: P): Ward | undefined {
  let at = cache.get(st)
  if (!at) cache.set(st, (at = wardIndex(st.wards)))
  return at(p)
}
