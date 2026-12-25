/**
 * stress 的缺字检查：地图注记字体里没有字形的字。
 * 传入的文字中日混在一起、也不区分模板，只抓"哪一层子集里都没有"的字（字表漏收）；按语言、模板细查用 pnpm fonts:check。
 */
import { FONT_FACES } from '../../src/render/fontManifest'
import { LABEL_FAMILIES, missingGlyphs } from './fonts'

/** 固定层（undefined）与各模板的增量层 */
const LAYERS = [undefined, ...new Set(FONT_FACES.flatMap((f) => f.template ?? []))]

export function checkGlyphs(texts: string[]): string {
  return LAYERS.reduce<string>((miss, layer) => missingGlyphs(miss, [...LABEL_FAMILIES.ja], layer), texts.join(''))
}
