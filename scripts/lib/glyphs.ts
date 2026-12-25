/**
 * stress 的缺字检查钩子：checkGlyphs(texts) → 地图注记字体里没有字形的字。
 * stress 传入的文字中日混在一起、也不区分模板，这里按 Noto Serif SC + Noto Serif JP、固定层 + 全部模板增量层的并集查：
 * 只抓"哪套子集里都没有"的字（字表漏收），不细分语言与模板。按语言、模板细查用 pnpm fonts:check。
 */
import { FONT_FACES } from '../../src/render/fontManifest'
import { isCjk } from './charset'
import { familyCodepoints } from './fonts'

let known: Set<number> | null = null
function knownCodepoints() {
  if (known) return known
  known = new Set<number>()
  const templates = new Set<string | undefined>([undefined])
  for (const f of FONT_FACES) if (f.template) templates.add(f.template)
  for (const family of ['Noto Serif SC', 'Noto Serif JP'])
    for (const t of templates) for (const c of familyCodepoints(family, t)) known.add(c)
  return known
}

export function checkGlyphs(texts: Iterable<string>): string[] {
  const set = knownCodepoints()
  const miss = new Set<string>()
  for (const s of texts) for (const c of s ?? '') if (isCjk(c) && !set.has(c.codePointAt(0)!)) miss.add(c)
  return [...miss]
}
