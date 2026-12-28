import type * as THREE from 'three'
import { defineSlot, registryOf } from '../../kernel'
import type { Daylight } from '../aerial/daylight'
import type { PostStyle } from '../aerial/post'

/**
 * 沙盘画风的类型与扩展点。画风只管"怎么画"，与地面用哪种地图主题、时刻、镜头都正交；
 * 内置的写实、彩绘、线稿在 packs/cartography/town3d/。由插件的 paper 层入口登记：
 * 画风只在画面这一侧用，聚落 Worker 只建体块，不载入它们。
 */
export interface TownStyle {
  id: string
  name: string
  desc: string
  /** 改这一刻的光照（色温、强弱）；不给时照实 */
  light?(dl: Daylight): Daylight
  /** 白天主光、天光各多给几成（负值为减），越近夜里改得越少 */
  sun?: number
  sky?: number
  /** 白天的背景：室外的天空，或一种纸色 */
  backdrop: 'sky' | THREE.Color
  /** 材质的固有色归拢成颜料色、收平表面的细碎凹凸（见 paint.ts） */
  pigment: boolean
  /** 白天的画面是浅底：注记用墨色，不用白字 */
  inkLabels?: boolean
  post: PostStyle
}

export const TownStyles = defineSlot<TownStyle>('townStyle', { zh: '沙盘画风', en: 'diorama style', ja: 'ジオラマの画風' })

export const townStyles = registryOf(TownStyles)
