/**
 * 字体自托管：界面与地图字体都是 public/fonts/ 下按字表裁剪的子集（scripts/subset-fonts.ts 生成，清单见 fontManifest.ts）。
 *
 * - 模块加载时把全部字体用 FontFace 注册进 document.fonts（只登记，不下载）；画布量字、排注记前用 document.fonts.load
 *   按实际文字触发下载。真实数据模板的增量子集与固定层同名、带 unicode-range，只有文字里出现这些字时才下载。
 * - loadFonts 等字体最多 ms 毫秒，超时或失败就用回退字体先画（font-family 列表里排在后面的系统字体）。
 */
import { FONT_FACES, TEMPLATE_RANGES, type FontFaceSpec } from './fontManifest'

let registered = false

/** 把全部字体注册进 document.fonts（没有 DOM 的环境里什么也不做） */
export function registerFonts() {
  if (registered || typeof document === 'undefined' || !document.fonts?.add || typeof FontFace === 'undefined') return
  registered = true
  const base = import.meta.env.BASE_URL
  for (const f of FONT_FACES) {
    const desc: FontFaceDescriptors = { weight: f.weight, style: f.style ?? 'normal', display: 'swap' }
    if (f.stretch) desc.stretch = f.stretch
    if (f.template) desc.unicodeRange = TEMPLATE_RANGES[f.template]
    document.fonts.add(new FontFace(f.family, `url(${base}fonts/${f.file}) format('woff2')`, desc))
  }
}

/** 按文字预载一组字体（如 '600 20px "Noto Serif SC"'），最多等 ms 毫秒；返回是否全部到齐 */
export async function loadFonts(fonts: Iterable<string>, text?: string, ms = 8000): Promise<boolean> {
  registerFonts()
  if (typeof document === 'undefined' || !document.fonts?.load) return true
  const all = Promise.all([...fonts].map((f) => document.fonts.load(f, text))).then(
    () => true,
    () => false,
  )
  return Promise.race([all, new Promise<boolean>((r) => setTimeout(() => r(false), ms))])
}

// —————————————————— SVG 导出：把用到的字体内联进文件 ——————————————————

/** CSS font 简写（如 'italic 500 9.5px "Cormorant Garamond", serif'）→ 字形、字重、family 列表 */
function parseFont(font: string): { italic: boolean; weight: number; families: string[] } {
  const m = /(?:^|\s)[\d.]+px(?:\/\S+)?\s+(.*)$/.exec(font)
  const head = m ? font.slice(0, m.index) : ''
  const weight = /\bbold\b/.test(head) ? 700 : Number(/\b([1-9]00)\b/.exec(head)?.[1] ?? 400)
  const families = (m?.[1] ?? font).split(',').map((s) => s.trim().replace(/^["']|["']$/g, ''))
  return { italic: /\b(italic|oblique)\b/.test(head), weight, families }
}

let rangeSets: Map<string, Set<number>> | null = null
/** 模板增量子集的码位集合（由 unicode-range 展开） */
function templateSet(id: string): Set<number> {
  rangeSets ??= new Map()
  let s = rangeSets.get(id)
  if (!s) {
    s = new Set()
    for (const r of (TEMPLATE_RANGES[id] ?? '').split(',')) {
      const [a, b] = r.replace('U+', '').split('-').map((h) => parseInt(h, 16))
      for (let c = a; c <= (b ?? a); c++) s.add(c)
    }
    rangeSets.set(id, s)
  }
  return s
}

const isCjkChar = (c: string) => c.codePointAt(0)! >= 0x2e80

/** 一个 family 里与字形、字重最接近的字体（固定层；斜体缺省时用正体，浏览器会合成倾斜） */
function pickFace(family: string, italic: boolean, weight: number): FontFaceSpec | undefined {
  const faces = FONT_FACES.filter((f) => f.family === family && !f.template)
  const styled = faces.filter((f) => !!f.style === italic)
  const pool = styled.length ? styled : faces
  const dist = (f: FontFaceSpec) => {
    const [lo, hi = lo] = f.weight.split(' ').map(Number)
    return weight < lo ? lo - weight : weight > hi ? weight - hi : 0
  }
  return pool.sort((a, b) => dist(a) - dist(b))[0]
}

/**
 * 文字项用到的字体 → 各自要显示的文字。family 列表里每个有自托管字体的 family 都算上：
 * 中日文字体只在文字含中日文时算，拉丁字体只在含其他字符时算；模板层只在文字含该模板的增量字时算
 */
export function facesForText(items: Iterable<{ font: string; t: string }>): Map<FontFaceSpec, string> {
  const out = new Map<FontFaceSpec, Set<string>>()
  const add = (f: FontFaceSpec, chars: Iterable<string>) => {
    let s = out.get(f)
    if (!s) out.set(f, (s = new Set()))
    for (const c of chars) s.add(c)
  }
  for (const it of items) {
    const chars = [...it.t]
    const cjk = chars.filter(isCjkChar)
    const other = chars.filter((c) => !isCjkChar(c) && c.trim())
    const { italic, weight, families } = parseFont(it.font)
    for (const fam of families) {
      const face = pickFace(fam, italic, weight)
      if (!face) continue
      if (!face.cjk) {
        if (other.length) add(face, other)
        continue
      }
      if (!cjk.length) continue
      add(face, [...other, ...cjk])
      for (const tf of FONT_FACES) {
        if (tf.family !== fam || !tf.template || tf.weight !== face.weight || tf.style !== face.style) continue
        const set = templateSet(tf.template)
        const hit = cjk.filter((c) => set.has(c.codePointAt(0)!))
        if (hit.length) add(tf, hit)
      }
    }
  }
  return new Map([...out].map(([f, s]) => [f, [...s].join('')]))
}

const base64 = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/**
 * SVG 里内联字体的 <style>：load(face, text) 给出这个字体的 WOFF2 字节（浏览器里直接取整个子集，见 fetchFace；
 * Node 出图脚本可以再按 text 裁一次）。与注册时一样，模板层带 unicode-range、排在固定层之后
 */
export async function svgFontStyle(items: Iterable<{ font: string; t: string }>, load: (face: FontFaceSpec, text: string) => Promise<Uint8Array>): Promise<string> {
  const used = facesForText(items)
  const order = FONT_FACES.filter((f) => used.has(f))
  const rules = await Promise.all(
    order.map(async (f) => {
      const data = base64(await load(f, used.get(f)!))
      const range = f.template ? `;unicode-range:${TEMPLATE_RANGES[f.template]}` : ''
      const stretch = f.stretch ? `;font-stretch:${f.stretch}` : ''
      return `@font-face{font-family:"${f.family}";src:url(data:font/woff2;base64,${data}) format("woff2");font-weight:${f.weight};font-style:${f.style ?? 'normal'}${stretch}${range}}`
    }),
  )
  return rules.length ? `<style>${rules.join('')}</style>` : ''
}

/** 浏览器里取整个字体子集 */
async function fetchFace(face: FontFaceSpec): Promise<Uint8Array> {
  const res = await fetch(`${import.meta.env.BASE_URL}fonts/${face.file}`)
  if (!res.ok) throw new Error(`字体加载失败：${face.file}（${res.status}）`)
  return new Uint8Array(await res.arrayBuffer())
}

/** 导出 SVG 文件：用到的字体内联进去，离线打开也是同样的字形 */
export async function svgWithFonts(list: { texts: () => Iterable<{ font: string; t: string }>; toSVG: (head?: string) => string }): Promise<string> {
  return list.toSVG(await svgFontStyle(list.texts(), fetchFace))
}

registerFonts()
