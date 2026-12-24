import { QUALITIES, type QualityId } from '../render/aerial/looks'
import { storeGet, storeSet } from './app'

// 沙盘的画质：选过就一直用选的；没选过时先按设备给一档，实在跑不动再自动降一档并记住（见 MotionScaler）

const known = (v: unknown): v is QualityId => QUALITIES.some((q) => q.id === v)
const autoKey = (scene: string) => `qualityAuto.${scene}`

/** 浏览器没用上显卡、靠 CPU 画（驱动被禁、远程桌面、虚拟机） */
function softwareRendered(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) return false
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return /swiftshader|llvmpipe|softpipe|basic render|software/i.test(name)
}
let software: boolean | undefined

/** 开场用的画质。saved：用户选过的 */
export function startQuality(scene: string, saved: unknown): QualityId {
  if (known(saved)) return saved
  const auto = storeGet(autoKey(scene))
  if (known(auto)) return auto
  // 不记下来：显卡加速恢复后下次就回到正常的档
  if ((software ??= softwareRendered())) return QUALITIES[0].id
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
