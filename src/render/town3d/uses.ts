/**
 * 一栋建筑派什么用场：由它落在哪处地标的占地里（酒馆、学校、戏台……）、在什么片区、住户的行当推断。
 * 生成器只给出类别与平面（见 settlement/civic.ts），沙盘按用途选形制。纯函数，在 Worker 中运行；每座聚落建一次索引
 */
import { bboxOf, centroid, pointInPoly, type P } from '../../settlement/geom'
import { FEATURES } from '../../settlement/features'
import type { Building, Landmark, Settlement, WardType } from '../../settlement/types'

export interface Use {
  /** 所属的地标与它的位置（占地的中心） */
  mark: Landmark['kind'] | null
  at: P | null
  ward: WardType | null
  /** 第一户的行当（people.ts 里各文明的行当 id） */
  trade: string | null
}
export const NO_USE: Use = { mark: null, at: null, ward: null, trade: null }

/** 不走"沿街占地"的地标：离标注点多远以内算它的建筑（米） */
const NEAR: Partial<Record<Landmark['kind'], number>> = { guild: 3, exchange: 30, amphitheater: 125, barracks: 90 }
/** 这些类别的建筑才可能属于地标（民居不会：占地是清空了的） */
const MARKED = new Set<Building['kind']>(['civic', 'hall', 'large', 'shed', 'temple'])

export function useIndex(st: Settlement): (b: Building) => Use {
  // 沿街占地的地标：占地宽 w（沿街）、深 d，占地里的建筑第一条边都沿街（见 civic.ts 的 lot）
  const lots = new Map<string, { w: number; d: number }>()
  for (const f of FEATURES) if (f.landmark) lots.set(f.landmark.mark, f.landmark)
  const marks = st.landmarks.filter((l) => lots.has(l.kind) || NEAR[l.kind])
  const wards = st.wards.map((w) => ({ w, box: bboxOf(w.poly) }))
  const within = (p: P, l: Landmark, b: Building): boolean => {
    const dx = p[0] - l.p[0]
    const dy = p[1] - l.p[1]
    const near = NEAR[l.kind]
    if (near) return (b.kind === 'civic' || b.kind === 'hall') && Math.hypot(dx, dy) < near
    const { w, d } = lots.get(l.kind)!
    if (Math.abs(dx) + Math.abs(dy) > w + d) return false
    const ex = b.poly[1][0] - b.poly[0][0]
    const ey = b.poly[1][1] - b.poly[0][1]
    const L = Math.hypot(ex, ey) || 1
    const s = Math.abs(dx * ex + dy * ey) / L
    const t = Math.abs(dy * ex - dx * ey) / L
    return b.poly.length >= 8 ? Math.hypot(dx, dy) < d / 2 : (s < w / 2 && t < d / 2) || (s < d / 2 && t < w / 2)
  }
  return (b) => {
    const p = centroid(b.poly)
    let mark: Landmark | null = null
    if (MARKED.has(b.kind) && !b.part && !b.role)
      for (const l of marks) if (within(p, l, b)) {
        mark = l
        break
      }
    const ward = wards.find(({ w, box }) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3] && pointInPoly(p, w.poly))
    return { mark: mark?.kind ?? null, at: mark?.p ?? null, ward: ward?.w.type ?? null, trade: b.households?.[0]?.trade ?? null }
  }
}
