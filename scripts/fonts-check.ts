/**
 * 缺字检查：pnpm fonts:check（有缺字时退出码为 1）
 *
 * 1. 字表（scripts/lib/charset.ts 的固定层）里的每个字，在各中日文字体的回退链（固定层子集）里都有字形；
 * 2. 实际生成的地名（若干种子 × 各种命名风格的世界、各文明的聚落）每个字都有字形，验证"字面量是上界"这个假设；
 * 3. 本地有数据的真实数据模板，地名用字在固定层 + 该模板增量层里都有字形。
 *
 * 缺字时重跑 pnpm fonts（scripts/subset-fonts.ts）；源字体本身没有的字（生僻字）要换写法或换字体。
 * 其他脚本（如 stress）可以直接用 scripts/lib/fonts.ts 的 missingGlyphs / worldMissingGlyphs。
 */
import { join } from 'node:path'
import { cjkChars, fixedChars, sourceText, templateChars, templates } from './lib/charset'
import { missingGlyphs, worldMissingGlyphs } from './lib/fonts'
// 先启动插件：命名风格、文明都由插件登记
import '../src/packs/all'
import { generateWorld } from '../src/gen/world'
import { namingStyles } from '../src/gen/naming'
import { DEFAULT_PARAMS } from '../src/gen/types'
import { generateSettlement } from '../src/settlement/generate'
import { cultures } from '../src/settlement/culture'
import { DEFAULT_SETTLEMENT } from '../src/settlement/types'

let bad = 0
const report = (what: string, miss: string) => {
  if (!miss) return
  bad++
  console.log(`✗ ${what}：缺 ${[...miss].length} 字  ${miss.slice(0, 80)}${[...miss].length > 80 ? '…' : ''}`)
}

// 1. 字表 × 回退链（日文字体缺的简体字落到同族的中文字体；书法字体缺的字落到宋体）
const source = cjkChars(sourceText())
const fixed = fixedChars()
const CHAINS: [string, string[], string][] = [
  ['Noto Serif SC', ['Noto Serif SC'], fixed],
  ['Noto Sans SC', ['Noto Sans SC'], fixed],
  ['Noto Serif JP → SC', ['Noto Serif JP', 'Noto Serif SC'], fixed],
  ['Noto Sans JP → SC', ['Noto Sans JP', 'Noto Sans SC'], fixed],
  ['Ma Shan Zheng → Noto Serif SC', ['Ma Shan Zheng', 'Noto Serif SC'], source],
]
for (const [name, fams, text] of CHAINS) for (const w of name.startsWith('Ma') ? ['400'] : ['400', '600']) report(`字表 / ${name} ${w}`, missingGlyphs(text, fams, undefined, w))
console.log(`字表：固定层 ${fixed.length} 字（源码字面量 ${source.length} 字）`)

// 2. 实际生成的地名
const styles = namingStyles.all().map((n) => n.id)
let worlds = 0
for (const seed of ['aurelia', 'fonts-1', 'fonts-2'])
  for (const naming of styles) {
    const w = generateWorld({ ...DEFAULT_PARAMS, seed, naming, width: 512 })
    const m = worldMissingGlyphs(w)
    report(`世界 ${seed}/${naming} 中文`, m.zh)
    report(`世界 ${seed}/${naming} 日文`, m.ja)
    worlds++
  }
const ids = cultures.all().map((c) => c.id)
for (const seed of ['thornwick', 'fonts-1'])
  for (const culture of ids) {
    const s = generateSettlement({ ...DEFAULT_SETTLEMENT, seed, culture, population: 12000 })
    const m = worldMissingGlyphs(s)
    report(`聚落 ${seed}/${culture} 中文`, m.zh)
    report(`聚落 ${seed}/${culture} 日文`, m.ja)
  }
console.log(`生成：${worlds} 个世界、${ids.length * 2} 座聚落`)

// 3. 真实数据模板
for (const id of templates()) {
  const chars = templateChars(join('public', id))
  report(`模板 ${id} 中文`, missingGlyphs(chars, ['Noto Serif SC'], id))
  report(`模板 ${id} 日文`, missingGlyphs(chars, ['Noto Serif JP', 'Noto Serif SC'], id))
  console.log(`模板 ${id}：${chars.length} 字`)
}

if (bad) {
  console.log(`\n${bad} 项缺字（重跑 pnpm fonts；源字体没有的字要换写法）`)
  process.exit(1)
}
console.log('ok：没有缺字')
