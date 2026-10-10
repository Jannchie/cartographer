// 离线导出矢量纸图
import { writeFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import './lib/canvas'
import { subsetFace } from './lib/fonts'
// 先启动插件（文明、沙盘套件、城镇文明规则由插件登记，见 src/packs/boot.ts）
import '../src/packs/all'
const { generateWorld } = await import('../src/gen/world')
const { DEFAULT_PARAMS } = await import('../src/gen/types')
const { buildAtlasVector } = await import('../src/render/atlas/svg/vector')
const { svgFontStyle } = await import('../src/render/fonts')
const { smoothRivers } = await import('../src/render/rivers')

const seed = process.argv[2] ?? DEFAULT_PARAMS.seed
const styles = (process.argv[3] ?? 'physical').split(',')
const outDir = process.argv[4] ?? '.'
const w = generateWorld({ ...DEFAULT_PARAMS, seed })
const rivers = smoothRivers(w)
const measurer = createCanvas(10, 10).getContext('2d') as any
for (const s of styles) {
  const t = performance.now()
  const list = await buildAtlasVector(w, rivers, s as any, { labels: true, contours: true, graticule: true }, measurer, 2)
  // 字体按图里实际的字裁剪后内联，文件离线打开也是同样的字形
  const svg = list.toSVG(await svgFontStyle(list.texts(), subsetFace))
  writeFileSync(`${outDir}/atlas-${s}.svg`, svg)
  console.log(s, (performance.now() - t).toFixed(0), 'ms', (svg.length / 1e6).toFixed(2), 'MB')
}
