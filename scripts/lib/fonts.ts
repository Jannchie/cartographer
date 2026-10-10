/**
 * Node 端出图与缺字检查共用的字体工具：字体文件就是浏览器用的那批（public/fonts/，清单见 src/render/fontManifest.ts）。
 *
 * - registerFonts()：把固定层子集注册给 @napi-rs/canvas，family 名与浏览器一致（优先于本机装的同名字体），出图不依赖本机字体。
 *   模板层不注册：Skia 不会在同名的几个字体之间按字回退（浏览器靠 unicode-range 做到），
 *   目前也没有出图脚本画真实数据模板；以后要画，模板增量字会落到系统字体上。
 * - missingGlyphs(text, families, template)：按字体回退顺序，找出这批字体（固定层 + 该模板的增量层）都没有字形的字。
 * - subsetFace(face, text)：SVG 导出时按图里实际的字再裁一次（浏览器里没有裁剪工具，内联的是整个子集）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GlobalFonts } from '@napi-rs/canvas'
import subsetFont from 'subset-font'
import { FONT_FACES, type FontFaceSpec } from '../../src/render/fontManifest'
import { isCjk } from './charset'
import { woff2Codepoints } from './woff2'

const DIR = join(import.meta.dirname, '../../public/fonts')

let registered = false
/** 注册 public/fonts/ 下的固定层字体（重复调用只注册一次） */
export function registerFonts() {
  if (registered) return
  registered = true
  for (const f of FONT_FACES) {
    if (f.template) continue
    const file = join(DIR, f.file)
    if (existsSync(file)) GlobalFonts.registerFromPath(file, f.family)
  }
}

const cmaps = new Map<string, Set<number>>()
const cmapOf = (file: string) => {
  let c = cmaps.get(file)
  if (!c) cmaps.set(file, (c = woff2Codepoints(join(DIR, file))))
  return c
}

/** 一个 family（某个字重）的全部码位：固定层 + 指定模板的增量层 */
export function familyCodepoints(family: string, template?: string, weight = '400'): Set<number> {
  const out = new Set<number>()
  for (const f of FONT_FACES) {
    if (f.family !== family || f.style || f.weight !== weight) continue
    if (f.template && f.template !== template) continue
    for (const c of cmapOf(f.file)) out.add(c)
  }
  return out
}

/**
 * 缺字检查：text 里需要中日文字体的字，在 families（按回退顺序，如 ['Noto Serif JP', 'Noto Serif SC']）里都没有字形的那些。
 * 返回去重后的缺字串（空串 = 不缺）。stress 等脚本可以直接调用。
 */
export function missingGlyphs(text: string, families: string[] = ['Noto Serif SC'], template?: string, weight = '400'): string {
  const sets = families.map((f) => familyCodepoints(f, template, weight))
  const miss = new Set<string>()
  for (const c of text) if (isCjk(c) && !sets.some((s) => s.has(c.codePointAt(0)!))) miss.add(c)
  return [...miss].join('')
}

/** 各语言地图注记的字体回退顺序（与 src/i18n.ts 的 cjkFont 一致） */
export const LABEL_FAMILIES = {
  zh: ['Noto Serif SC'],
  ja: ['Noto Serif JP', 'Noto Serif SC'],
} as const

/** 对象里的全部字符串，按键名分到中文 / 日文两组（键名以 ja / Ja 结尾的算日文；类型化数组、数字数组跳过） */
export function namesOf(root: unknown): { zh: string; ja: string } {
  const zh: string[] = []
  const ja: string[] = []
  const seen = new WeakSet<object>()
  const walk = (v: unknown, key: string) => {
    if (typeof v === 'string') (/ja$/i.test(key) ? ja : zh).push(v)
    else if (v && typeof v === 'object') {
      if (seen.has(v) || ArrayBuffer.isView(v)) return
      seen.add(v)
      if (Array.isArray(v)) {
        if (typeof v[0] !== 'number') for (const x of v) walk(x, key)
      } else if (v instanceof Map) for (const [k, x] of v) walk(x, String(k))
      else for (const [k, x] of Object.entries(v)) walk(x, k)
    }
  }
  walk(root, '')
  return { zh: zh.join(''), ja: ja.join('') }
}

/**
 * 一个世界（或聚落）的地名在地图注记字体里缺的字：中文按 Noto Serif SC，日文按 Noto Serif JP → Noto Serif SC。
 * template：真实数据模板（'earth'、'china' 等），算上它的增量子集。返回空串 = 不缺
 */
export function worldMissingGlyphs(world: unknown, template?: string): { zh: string; ja: string } {
  const n = namesOf(world)
  return { zh: missingGlyphs(n.zh, [...LABEL_FAMILIES.zh], template), ja: missingGlyphs(n.ja, [...LABEL_FAMILIES.ja], template) }
}

/** 把一个字体子集再裁到只含 text 里的字（SVG 内联用；配合 src/render/fonts.ts 的 svgFontStyle） */
export async function subsetFace(face: FontFaceSpec, text: string): Promise<Uint8Array> {
  return subsetFont(readFileSync(join(DIR, face.file)), text, { targetFormat: 'woff2', preserveNameIds: [0, 1, 2, 3, 4, 5, 6, 13, 14] })
}
