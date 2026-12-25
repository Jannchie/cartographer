/**
 * 一栋建筑派什么用场：属于哪处地标（酒馆、学校、戏台……，生成器记在 Building.mark 里）、在什么片区、住户的行当。
 * 沙盘按用途选形制。纯函数，在 Worker 中运行
 */
import { bboxOf, BoxGrid, centroid, pointInPoly, type P } from '../../settlement/geom'
import type { Building, Landmark, Settlement, Ward, WardType } from '../../settlement/types'

export interface Use {
  /** 所属的地标与它的位置（占地的中心） */
  mark: Landmark['kind'] | null
  at: P | null
  ward: WardType | null
  /** 第一户的行当（people.ts 里各文明的行当 id） */
  trade: string | null
}

const wardGrids = new WeakMap<Settlement, BoxGrid<Ward>>()
/** 点所在的片区（重叠时取生成在前的）：按格子索引，大城有几千片区、上万道院墙要查 */
export function wardAt(st: Settlement, p: P): Ward | undefined {
  let grid = wardGrids.get(st)
  if (!grid) {
    wardGrids.set(st, (grid = new BoxGrid(48)))
    for (const w of st.wards) grid.add(bboxOf(w.poly), w)
  }
  return grid.at(p).find((w) => pointInPoly(p, w.poly))
}

export function useOf(st: Settlement, b: Building): Use {
  return { mark: b.mark?.kind ?? null, at: b.mark?.at ?? null, ward: wardAt(st, centroid(b.poly))?.type ?? null, trade: b.households?.[0]?.trade ?? null }
}
