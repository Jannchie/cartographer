import { eager, type LayerTable } from '../kernel'
import cartography from './cartography/paper'

/**
 * paper 层的入口表：只在画面这一侧用的插件内容（纸图风格、沙盘画风）。主线程与离线脚本导入；
 * 两个 Worker 都不画图，不导入本表。
 */
export const PAPER: LayerTable = {
  cartography: eager(cartography),
  // 示例插件只在开发构建里出现（与清单一致；判断要就地写，见 manifest.ts）
  ...(import.meta.env?.DEV ? { sample: () => import('./sample/paper') } : {}),
}
