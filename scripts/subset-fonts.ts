/**
 * 字体自托管：按字表裁剪地图与界面字体，输出 WOFF2 到 public/fonts/，并生成运行时用的字体清单 src/render/fontManifest.ts。
 *
 *   pnpm fonts            # 裁剪全部字体（第一次会下载字体源文件）
 *
 * 什么时候要重跑：地名生成器、界面文案加了新字，或真实数据模板更新了地名（pnpm fonts:check 会报出缺哪些字）。
 *
 * - 字体源：google/fonts 仓库固定提交里的 TTF（SIL OFL 1.1），下载后校验 SHA-256，缓存在 node_modules/.cache/cartographer-fonts/，不进仓库。
 *   可变字体按用到的字重固定成静态字体（Archivo 保留 wdth、wght 两轴，界面用 font-stretch 调字宽）。
 * - 中日文字体分两层（字表见 scripts/lib/charset.ts）：
 *   固定层 = 源码字面量 + GB2312 一级字 + 假名与标点，打开页面就可用；
 *   模板层 = 各真实数据模板（public/<模板>/）的地名里固定层没有的字，每个模板一份增量子集，与固定层同名，
 *   带 unicode-range 注册（只在要画到这些字时才下载）。
 * - 拉丁字体裁到拉丁字母（含扩展、组合附加符号）、通用标点与常用符号。
 * - 子集保留版权与许可证信息（name 表 0–6、13、14）；许可证原文（OFL.txt）与来源、校验值写进 public/fonts/。
 * - 体积预算：public/fonts/ 合计不超过 BUDGET，超出时退出码为 1。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import subsetFont from 'subset-font'
import { ASCII, fixedChars, templateChars, templates } from './lib/charset'

/** google/fonts 的固定提交 */
const COMMIT = 'bd8f81ddb5c74d5c8897b36ad88b440266245103'
const CACHE = 'node_modules/.cache/cartographer-fonts'
const OUT = 'public/fonts'
const MANIFEST = 'src/render/fontManifest.ts'
/** public/fonts/ 合计体积上限 */
const BUDGET = 16 * 1024 * 1024

type Source = { dir: string; file: string; sha256: string; license: string }

/** 字体源文件：google/fonts 仓库 ofl/<dir>/<file> */
const SOURCES = {
  serifSC: { dir: 'notoserifsc', file: 'NotoSerifSC[wght].ttf', sha256: '050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9', license: 'Noto Serif SC' },
  sansSC: { dir: 'notosanssc', file: 'NotoSansSC[wght].ttf', sha256: 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da', license: 'Noto Sans SC' },
  serifJP: { dir: 'notoserifjp', file: 'NotoSerifJP[wght].ttf', sha256: '2fd527ba12b6a44ec30d796d633360da0aeba6c5d4af1304ce12bb4dc15a7dfc', license: 'Noto Serif JP' },
  sansJP: { dir: 'notosansjp', file: 'NotoSansJP[wght].ttf', sha256: 'c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f', license: 'Noto Sans JP' },
  brush: { dir: 'mashanzheng', file: 'MaShanZheng-Regular.ttf', sha256: '6d2546bb189c732a8ca29af9e22457b152387d158aa459e4ac2ce1e51788b7fb', license: 'Ma Shan Zheng' },
  cormorant: { dir: 'cormorantgaramond', file: 'CormorantGaramond[wght].ttf', sha256: 'b20b7d9626dd956b2c5e558692ad328b1f19e3275e2782db4fa07670d83f35e0', license: 'Cormorant Garamond' },
  cormorantItalic: { dir: 'cormorantgaramond', file: 'CormorantGaramond-Italic[wght].ttf', sha256: '0f48ea6abb2084537854f7174c470991a463b13036309e3b50a81511611c530d', license: 'Cormorant Garamond' },
  fell: { dir: 'imfellenglish', file: 'IMFeENrm28P.ttf', sha256: 'fe9705bbde51af802719246d4608d08d37bde956ab99d9a590da996a5221a24c', license: 'IM Fell English' },
  fellItalic: { dir: 'imfellenglish', file: 'IMFeENit28P.ttf', sha256: '47cd75dce54b1f2e0831359d22d5e688f519d68ae45706b664fd310fd0e3ccf7', license: 'IM Fell English' },
  fellSC: { dir: 'imfellenglishsc', file: 'IMFeENsc28P.ttf', sha256: '102324fb5434bb5da7963533426b0ad44c85bbc9e7755067535c9d11464a176b', license: 'IM Fell English SC' },
  source: { dir: 'sourcesans3', file: 'SourceSans3[wght].ttf', sha256: '042fe2cc0b933e328410d7acbd0aa6a1873dca5aef81875f4bc214b08825c7b9', license: 'Source Sans 3' },
  sourceItalic: { dir: 'sourcesans3', file: 'SourceSans3-Italic[wght].ttf', sha256: '39e3ab05ccd7cb94907c31005bb5bec1d5432f0b096a2b782976e217a540eb6c', license: 'Source Sans 3' },
  archivo: { dir: 'archivo', file: 'Archivo[wdth,wght].ttf', sha256: '0e094a7d3c7c4c25cf1310c4b30014f1dae9332220b1c2c88f4fa996f0b05053', license: 'Archivo' },
} satisfies Record<string, Source>

type Face = {
  family: string
  /** 输出文件名（不含扩展名） */
  file: string
  src: keyof typeof SOURCES
  weight: string
  style?: 'italic'
  /** 固定可变轴；不给 = 静态字体或保留全部轴 */
  axes?: Record<string, number>
  /** 字宽范围（保留 wdth 轴的可变字体） */
  stretch?: string
  cjk?: boolean
}

const cjk = (family: string, stem: string, src: keyof typeof SOURCES, weights: number[]): Face[] => weights.map((w) => ({ family, file: `${stem}-${w}`, src, weight: String(w), axes: { wght: w }, cjk: true }))
const latin = (family: string, stem: string, src: keyof typeof SOURCES, weights: number[], style?: 'italic'): Face[] =>
  weights.map((w) => ({ family, file: `${stem}-${w}${style ? '-italic' : ''}`, src, weight: String(w), style, axes: { wght: w } }))

/** 运行时注册的全部字体（family 名与代码里 ctx.font / CSS 写的一致） */
const FACES: Face[] = [
  ...cjk('Noto Serif SC', 'noto-serif-sc', 'serifSC', [400, 600]),
  ...cjk('Noto Sans SC', 'noto-sans-sc', 'sansSC', [400, 600]),
  ...cjk('Noto Serif JP', 'noto-serif-jp', 'serifJP', [400, 600]),
  ...cjk('Noto Sans JP', 'noto-sans-jp', 'sansJP', [400, 600]),
  { family: 'Ma Shan Zheng', file: 'ma-shan-zheng', src: 'brush', weight: '400', cjk: true },
  ...latin('Cormorant Garamond', 'cormorant-garamond', 'cormorant', [400, 500, 600, 700]),
  ...latin('Cormorant Garamond', 'cormorant-garamond', 'cormorantItalic', [400, 500, 600], 'italic'),
  { family: 'IM Fell English', file: 'im-fell-english', src: 'fell', weight: '400' },
  { family: 'IM Fell English', file: 'im-fell-english-italic', src: 'fellItalic', weight: '400', style: 'italic' },
  { family: 'IM Fell English SC', file: 'im-fell-english-sc', src: 'fellSC', weight: '400' },
  ...latin('Source Sans 3', 'source-sans-3', 'source', [400, 600, 700]),
  ...latin('Source Sans 3', 'source-sans-3', 'sourceItalic', [400], 'italic'),
  { family: 'Archivo', file: 'archivo', src: 'archivo', weight: '100 900', stretch: '62% 125%' },
]

/** 拉丁字体保留的字：ASCII、拉丁-1 与扩展 A/B、IPA 常用、修饰符与组合附加符号、拉丁扩展附加、通用标点、货币、字母式符号、箭头、减号 */
const LATIN = (() => {
  const ranges = [
    [0x20, 0x7e], [0xa0, 0x24f], [0x250, 0x2af], [0x2b0, 0x36f], [0x1e00, 0x1eff], [0x2000, 0x206f], [0x20a0, 0x20cf], [0x2100, 0x214f], [0x2190, 0x2199], [0x2212, 0x2212],
  ]
  let s = ''
  for (const [a, b] of ranges) for (let p = a; p <= b; p++) s += String.fromCodePoint(p)
  return s
})()

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const rawUrl = (path: string) => `https://raw.githubusercontent.com/google/fonts/${COMMIT}/ofl/${path}`

/** 下载（或读缓存）并校验 SHA-256（不给校验值时只靠固定提交保证内容不变，用于许可证文本） */
async function fetchPinned(path: string, expect?: string): Promise<Buffer> {
  const file = join(CACHE, COMMIT.slice(0, 12), path.replace(/[\\/]/g, '__'))
  let buf: Buffer
  if (existsSync(file)) buf = readFileSync(file)
  else {
    console.log(`下载 ${path}`)
    const res = await fetch(rawUrl(path))
    if (!res.ok) throw new Error(`下载失败：${path}（${res.status}）`)
    buf = Buffer.from(await res.arrayBuffer())
    mkdirSync(join(CACHE, COMMIT.slice(0, 12)), { recursive: true })
    writeFileSync(file, buf)
  }
  const got = sha256(buf)
  if (expect !== undefined && got !== expect) throw new Error(`${path} 校验值不符：期望 ${expect}，实际 ${got}（删除 ${file} 后重试）`)
  return buf
}

/** 码位集合 → CSS unicode-range（连续码位合并成区间） */
function unicodeRange(chars: string): string {
  const cps = [...new Set([...chars].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < cps.length; ) {
    let j = i
    while (j + 1 < cps.length && cps[j + 1] === cps[j] + 1) j++
    const hex = (n: number) => n.toString(16).toUpperCase()
    out.push(i === j ? `U+${hex(cps[i])}` : `U+${hex(cps[i])}-${hex(cps[j])}`)
    i = j + 1
  }
  return out.join(',')
}

async function subset(face: Face, font: Buffer, text: string): Promise<Buffer> {
  return subsetFont(font, text, {
    targetFormat: 'woff2',
    preserveNameIds: [0, 1, 2, 3, 4, 5, 6, 13, 14],
    variationAxes: face.axes,
    // 中日文逐字绘制，不需要竖排替换、繁简字形等 OpenType 特性；拉丁字体保留字距与连字
    ...(face.cjk ? { keepFeatures: [], noLayoutClosure: true } : {}),
  })
}

const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`

async function main() {
  mkdirSync(OUT, { recursive: true })
  const fixed = fixedChars()
  const cjkFixed = ASCII + fixed
  const fixedSet = new Set(cjkFixed)
  console.log(`固定层字表：${fixed.length} 字`)

  // 模板层：各模板固定层没有的字。字表另存一份到 public/fonts/<模板>.chars.txt（进仓库）：
  // 本地没有某个模板的数据（如 public/china/ 不进仓库）时沿用上次的字表，子集照样生成
  const tmpl: { id: string; chars: string }[] = []
  const ids = new Set([...templates(), ...readdirSync(OUT).flatMap((f) => f.match(/^([a-z]+)\.chars\.txt$/)?.slice(1) ?? [])])
  for (const id of [...ids].sort()) {
    const saved = join(OUT, `${id}.chars.txt`)
    const local = templates().includes(id)
    const extra = [...(local ? templateChars(join('public', id)) : readFileSync(saved, 'utf8').trim())].filter((c) => !fixedSet.has(c)).join('')
    console.log(`模板 ${id}：增量 ${extra.length} 字${local ? '' : '（数据不在本地，沿用 ' + saved + '）'}`)
    if (!extra) {
      if (existsSync(saved)) rmSync(saved)
      continue
    }
    writeFileSync(saved, extra + '\n')
    tmpl.push({ id, chars: extra })
  }

  const written = new Set<string>()
  const manifest: string[] = []
  const sourcesLog: string[] = []
  const licensed = new Set<string>()
  for (const face of FACES) {
    const s = SOURCES[face.src] as Source
    const font = await fetchPinned(`${s.dir}/${s.file}`, s.sha256)
    if (!licensed.has(s.dir)) {
      licensed.add(s.dir)
      const ofl = await fetchPinned(`${s.dir}/OFL.txt`)
      writeFileSync(join(OUT, `OFL-${s.dir}.txt`), ofl)
      sourcesLog.push(`${s.license}: https://github.com/google/fonts/tree/${COMMIT}/ofl/${s.dir} (SIL OFL 1.1, OFL-${s.dir}.txt)`)
    }
    if (!licensed.has(s.file)) {
      licensed.add(s.file)
      sourcesLog.push(`  ${s.file} sha256 ${s.sha256}`)
    }

    const out = await subset(face, font, face.cjk ? cjkFixed : LATIN)
    writeFileSync(join(OUT, `${face.file}.woff2`), out)
    written.add(`${face.file}.woff2`)
    console.log(`${face.file}.woff2  ${kb(out.length)}`)
    const desc = [`family: '${face.family}'`, `file: '${face.file}.woff2'`, `weight: '${face.weight}'`, face.style ? `style: 'italic'` : '', face.stretch ? `stretch: '${face.stretch}'` : '', face.cjk ? 'cjk: true' : ''].filter(Boolean)
    manifest.push(`  { ${desc.join(', ')} },`)
    if (!face.cjk) continue
    for (const t of tmpl) {
      const part = await subset(face, font, t.chars)
      const name = `${face.file}-${t.id}.woff2`
      writeFileSync(join(OUT, name), part)
      written.add(name)
      console.log(`${name}  ${kb(part.length)}`)
      manifest.push(`  { ${[...desc.slice(0, 1), `file: '${name}'`, ...desc.slice(2)].join(', ')}, template: '${t.id}' },`)
    }
  }

  // 清掉不再生成的子集
  for (const f of readdirSync(OUT)) {
    if (!f.endsWith('.woff2') || written.has(f)) continue
    rmSync(join(OUT, f))
    console.log(`删除 ${f}`)
  }

  writeFileSync(
    join(OUT, 'SOURCES.txt'),
    [`字体由 scripts/subset-fonts.ts 从 google/fonts 提交 ${COMMIT} 裁剪而成（${new Date().toISOString().slice(0, 10)}）。`, `固定层 ${fixed.length} 字；模板层：${tmpl.map((t) => `${t.id} ${t.chars.length} 字`).join('、') || '无'}。`, '', ...sourcesLog, ''].join('\n'),
  )

  writeFileSync(
    MANIFEST,
    [
      '// 由 scripts/subset-fonts.ts 生成，不要手改。',
      '// 字体文件在 public/fonts/；template 是真实数据模板的增量子集（与固定层同名，按 TEMPLATE_RANGES 的 unicode-range 注册）。',
      '',
      '/** cjk：中日文字体（按字表裁剪、有模板层）；template：所属的真实数据模板 */',
      'export type FontFaceSpec = { family: string; file: string; weight: string; style?: string; stretch?: string; cjk?: boolean; template?: string }',
      '',
      'export const FONT_FACES: FontFaceSpec[] = [',
      ...manifest,
      ']',
      '',
      '/** 各模板增量子集的 unicode-range */',
      'export const TEMPLATE_RANGES: Record<string, string> = {',
      ...tmpl.map((t) => `  ${t.id}: '${unicodeRange(t.chars)}',`),
      '}',
      '',
    ].join('\n'),
  )

  const total = readdirSync(OUT)
    .filter((f) => f.endsWith('.woff2'))
    .reduce((s, f) => s + statSync(join(OUT, f)).size, 0)
  console.log(`\n合计 ${(total / 1024 / 1024).toFixed(2)} MB（预算 ${BUDGET / 1024 / 1024} MB）`)
  if (total > BUDGET) {
    console.log('超出体积预算')
    process.exit(1)
  }
}

await main()
