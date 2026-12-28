import type { LayerSetup } from '../../kernel'
import { AtlasStyles } from '../../render/atlas/styles'
import { TownStyles } from '../../render/town3d/style'
import { ATLAS_STYLES } from './paper/styles'
import { TOWN_STYLES } from './town3d/styles'

/**
 * 内置插件 cartography 的 paper 层入口：登记内置的纸图风格（世界地图的纸图）与沙盘画风。
 * 登记顺序决定界面上色块的顺序。
 */
const setup: LayerSetup = (host) => {
  // 第一种（自然地理）是默认风格
  ATLAS_STYLES.forEach((s, i) => host.add(AtlasStyles, s.id, s, { default: i === 0 }))
  // 第一种（写实）是默认画风
  TOWN_STYLES.forEach((s, i) => host.add(TownStyles, s.id, s, { default: i === 0 }))
}
export default setup
