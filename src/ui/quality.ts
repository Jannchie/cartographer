import { QUALITIES, type QualityId } from '../render/aerial/looks'
import { storeGet, storeSet } from './app'

// 沙盘的画质：选过就一直用选的；没选过时先按设备给一档，实在跑不动再自动降一档并记住（见 SlowGuard）

const known = (v: unknown): v is QualityId => QUALITIES.some((q) => q.id === v)
const autoKey = (scene: string) => `qualityAuto.${scene}`

/** 开场用的画质。saved：用户选过的 */
export function startQuality(scene: string, saved: unknown): QualityId {
  if (known(saved)) return saved
  const auto = storeGet(autoKey(scene))
  if (known(auto)) return auto
  // 手机、平板的显卡弱，从「中」开始
  return window.matchMedia('(pointer: coarse) and (hover: none)').matches ? 'medium' : 'high'
}

/** 再低一档，记下来下次直接用；已经最低时返回 null */
export function lowerQuality(scene: string, now: QualityId): QualityId | null {
  const i = QUALITIES.findIndex((q) => q.id === now)
  if (i <= 0) return null
  const next = QUALITIES[i - 1].id
  storeSet(autoKey(scene), next)
  return next
}
