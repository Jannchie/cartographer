/**
 * 字表：地图与界面可能写出的全部字，作为字体裁剪（scripts/subset-fonts.ts）与缺字检查（scripts/fonts-check.ts）的依据。
 *
 * - 固定层：src 下 .ts / .vue 里所有字符串字面量（含模板字符串的静态部分、Vue 模板文字）中的字。
 *   程序生成的地名、界面文案都由这些字面量拼出，所以这是可能写出的字的上界；注释里的字不算。
 * - 数据层：真实数据模板（public/<模板>/）的地名无法从源码枚举，由数据转换脚本写进 public/<模板>/chars.txt；
 *   没有 chars.txt 时从模板里 gzip 的 JSON 数据（features.bin、admin.bin 等）的字符串值直接提取。
 * - 兜底：GB2312 一级字（3755 个常用汉字）、假名、常用标点与 ASCII，让改名等手写的常用字也有字形。
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { parse } from '@babel/parser'
import { parse as parseSfc } from 'vue/compiler-sfc'

/** 需要中日文字体的字：CJK 部首以后的整段（汉字、假名、全角标点、兼容区），以及中文排版常用的几个标点 */
export const isCjk = (c: string) => {
  const p = c.codePointAt(0)!
  return (p >= 0x2e80 && p <= 0x9fff) || (p >= 0xf900 && p <= 0xfaff) || (p >= 0xfe30 && p <= 0xfe4f) || (p >= 0xff00 && p <= 0xffef) || p >= 0x20000 || '·—–…‘’“”‧※°×÷'.includes(c)
}

/** 中日文字体里也要带上的 ASCII 与通用标点：数字、拉丁字母混排时与汉字同一字体 */
export const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '·—–…‘’“”°×÷±→←↑↓'

/** 假名（平假名、片假名、片假名扩展、长音等；U+3097–3098 未分配） */
export const KANA = (() => {
  let s = ''
  for (let p = 0x3041; p <= 0x30ff; p++) if (p !== 0x3097 && p !== 0x3098) s += String.fromCodePoint(p)
  for (let p = 0x31f0; p <= 0x31ff; p++) s += String.fromCodePoint(p)
  return s
})()

/** 中日文标点（、。「」『』【】〈〉《》〜 等，U+3000–303F）与全角符号（U+FF01–FF5E） */
export const CJK_PUNCT = (() => {
  let s = ''
  for (let p = 0x3000; p <= 0x303f; p++) s += String.fromCodePoint(p)
  for (let p = 0xff01; p <= 0xff5e; p++) s += String.fromCodePoint(p)
  return s
})()

/** GB2312 一级字：区 16–55（0xB0–0xD7），每区 94 位；55 区最后 5 位为空 */
export const GB2312_L1 = (() => {
  const dec = new TextDecoder('gbk')
  let s = ''
  for (let hi = 0xb0; hi <= 0xd7; hi++)
    for (let lo = 0xa1; lo <= 0xfe; lo++) {
      if (hi === 0xd7 && lo > 0xf9) continue
      s += dec.decode(new Uint8Array([hi, lo]))
    }
  return s
})()

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|vue)$/.test(f) && !f.endsWith('.d.ts') ? [p] : []
  })

/** 一段 TS 代码里所有字符串字面量的值（不含注释） */
function literalsOf(code: string, file: string, out: string[]) {
  const ast = parse(code, { sourceType: 'module', plugins: ['typescript'], errorRecovery: true, sourceFilename: file })
  const visit = (node: any) => {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'StringLiteral' || node.type === 'DirectiveLiteral') out.push(node.value)
    else if (node.type === 'TemplateElement') out.push(node.value.cooked ?? node.value.raw)
    for (const key in node) {
      if (key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments' || key === 'loc') continue
      const v = node[key]
      if (Array.isArray(v)) v.forEach(visit)
      else if (v && typeof v === 'object') visit(v)
    }
  }
  visit(ast.program)
}

/** 源码里字符串字面量中的全部字（固定层的来源） */
export function sourceText(root = 'src'): string {
  const parts: string[] = []
  for (const file of sourceFiles(root)) {
    const code = readFileSync(file, 'utf8')
    if (file.endsWith('.vue')) {
      const { descriptor } = parseSfc(code, { filename: file })
      for (const s of [descriptor.script, descriptor.scriptSetup]) if (s) literalsOf(s.content, file, parts)
      // 模板：去掉 HTML 注释后的全部文字（文本节点、静态属性、插值里的字面量）
      if (descriptor.template) parts.push(descriptor.template.content.replace(/<!--[\s\S]*?-->/g, ''))
    } else literalsOf(code, file, parts)
  }
  return parts.join('')
}

/** 一组字符串里需要中日文字体的字，去重后按码位排序 */
export function cjkChars(text: string): string {
  const set = new Set<string>()
  for (const c of text) if (isCjk(c)) set.add(c)
  return [...set].sort((a, b) => a.codePointAt(0)! - b.codePointAt(0)!).join('')
}

/** 固定层字表：源码字面量 + 兜底字 */
export function fixedChars(): string {
  return cjkChars(sourceText() + GB2312_L1 + KANA + CJK_PUNCT)
}

/** 数据模板目录：public 下含 .bin 数据的子目录（fonts、plates 等资源目录除外） */
export function templates(pub = 'public'): string[] {
  if (!existsSync(pub)) return []
  return readdirSync(pub)
    .filter((d) => statSync(join(pub, d)).isDirectory() && !d.startsWith('_') && d !== 'fonts')
    .filter((d) => existsSync(join(pub, d, 'chars.txt')) || readdirSync(join(pub, d)).some((f) => f.endsWith('.bin')))
    .sort()
}

/** JSON 值里的全部字符串（键名也算：有的表以地名为键） */
function stringsOf(v: unknown, out: string[]) {
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) {
    for (const x of v) if (typeof x === 'string' || (x && typeof x === 'object')) stringsOf(x, out)
  } else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      out.push(k)
      stringsOf(x, out)
    }
}

/** 从模板目录里 gzip 的 JSON 数据提取地名用字（二进制栅格等非 JSON 文件跳过） */
export function dataChars(dir: string): string {
  const parts: string[] = []
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.bin'))) {
    const buf = readFileSync(join(dir, f))
    if (buf[0] !== 0x1f || buf[1] !== 0x8b) continue
    const raw = gunzipSync(buf)
    if (raw[0] !== 0x7b && raw[0] !== 0x5b) continue
    stringsOf(JSON.parse(raw.toString('utf8')), parts)
  }
  return cjkChars(parts.join(''))
}

/** 模板的数据层字表：优先读 chars.txt，没有就从数据里提取 */
export function templateChars(dir: string): string {
  const file = join(dir, 'chars.txt')
  return existsSync(file) ? cjkChars(readFileSync(file, 'utf8')) : dataChars(dir)
}

/** 数据转换脚本输出数据后调用：把这批地名用到的字写进 <dir>/chars.txt（每行 64 字） */
export function writeChars(dir: string, names: Iterable<string>) {
  const chars = cjkChars([...names].join(''))
  const lines = chars.match(/[\s\S]{1,64}/gu) ?? []
  writeFileSync(join(dir, 'chars.txt'), lines.join('\n') + '\n')
  return chars.length
}
