import { cultures } from './culture'
import { obb, type P } from './geom'
import type { SettlementClimate, Building, SettlementParams, Ward, WardType } from './types'
import { wardIndex } from './wardAt'

/** 一栋平房加不加楼要看的情况 */
export interface UpperQuery {
  kind: Building['kind']
  ward: WardType | null
  /** 第一户的行当 */
  trade: string | null
  /** 平面长边、短边的长度（米） */
  len: number
  wid: number
  climate: SettlementClimate | null
}

/**
 * 平房里的一部分起一层楼（铺户、客栈……）：比例由文明定（CultureHousing.upper）。
 * 在营生校准之后做：起不起楼看行当。户数、口数早已按原来的层数算好，不受影响
 */
export function raiseUppers(buildings: Building[], wards: readonly Ward[], p: SettlementParams) {
  const upper = cultures.get(p.culture).housing.upper
  if (!upper) return
  const at = wardIndex(wards)
  for (const b of buildings) {
    if ((b.kind !== 'house' && b.kind !== 'large') || (b.floors ?? 1) > 1) continue
    const o = obb(b.poly)
    const k = upper({ kind: b.kind, ward: at(o.center as P)?.type ?? null, trade: b.households?.[0]?.trade ?? null, len: o.len, wid: o.wid, climate: p.climate ?? null })
    // 由色调派生的随机数：色调按位置取，同一栋在任何规模下一样
    if ((b.tone * 977.13) % 1 < k) b.floors = 2
  }
}
