/**
 * 读 WOFF2 字体的 cmap：字体里有字形的全部码位（缺字检查用）。
 * WOFF2 = 文件头 + 表目录 + Brotli 压缩的表数据（各表首尾相接）；cmap 不会被变换，解压后按偏移取出即可。
 * 只认 cmap 的格式 4（BMP）与格式 12（含增补平面），这两种覆盖常见的中日文、拉丁字体。
 */
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'

/** 表目录 flags 低 6 位 = 已知表编号（WOFF2 规范 Table 2 的顺序），63 = 后面跟 4 字节表名 */
const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill']

/** 字体里有字形的码位 */
export function woff2Codepoints(file: string): Set<number> {
  const buf = readFileSync(file)
  if (buf.toString('latin1', 0, 4) !== 'wOF2') throw new Error(`不是 WOFF2：${file}`)
  const numTables = buf.readUInt16BE(12)
  let p = 48
  const base128 = () => {
    let v = 0
    for (let i = 0; i < 5; i++) {
      const b = buf[p++]
      v = v * 128 + (b & 0x7f)
      if (!(b & 0x80)) return v
    }
    throw new Error('UIntBase128 超长')
  }
  let offset = 0
  let cmap: { at: number; len: number } | null = null
  for (let t = 0; t < numTables; t++) {
    const flags = buf[p++]
    let tag = KNOWN[flags & 0x3f]
    if ((flags & 0x3f) === 0x3f) {
      tag = buf.toString('latin1', p, p + 4)
      p += 4
    }
    const version = (flags >> 6) & 3
    const origLength = base128()
    // glyf、loca 的变换版本 0 是变换过的（带 transformLength），3 是没变换；其余表反过来
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0
    const len = transformed ? base128() : origLength
    if (tag === 'cmap') cmap = { at: offset, len }
    offset += len
  }
  if (!cmap) throw new Error(`没有 cmap 表：${file}`)
  const compressedLength = buf.readUInt32BE(20)
  const data = brotliDecompressSync(buf.subarray(p, p + compressedLength))
  return parseCmap(data.subarray(cmap.at, cmap.at + cmap.len))
}

function parseCmap(t: Buffer): Set<number> {
  const out = new Set<number>()
  const n = t.readUInt16BE(2)
  for (let i = 0; i < n; i++) {
    const platform = t.readUInt16BE(4 + i * 8)
    const encoding = t.readUInt16BE(6 + i * 8)
    if (!(platform === 3 && (encoding === 1 || encoding === 10)) && platform !== 0) continue
    const s = t.readUInt32BE(8 + i * 8)
    const format = t.readUInt16BE(s)
    if (format === 12) {
      const groups = t.readUInt32BE(s + 12)
      for (let g = 0; g < groups; g++) {
        const a = t.readUInt32BE(s + 16 + g * 12)
        const b = t.readUInt32BE(s + 20 + g * 12)
        for (let c = a; c <= b; c++) out.add(c)
      }
    } else if (format === 4) {
      const segX2 = t.readUInt16BE(s + 6)
      const ends = s + 14
      const starts = ends + segX2 + 2
      const deltas = starts + segX2
      const ranges = deltas + segX2
      for (let k = 0; k < segX2 / 2; k++) {
        const end = t.readUInt16BE(ends + k * 2)
        const start = t.readUInt16BE(starts + k * 2)
        const delta = t.readUInt16BE(deltas + k * 2)
        const ro = t.readUInt16BE(ranges + k * 2)
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g: number
          if (ro === 0) g = (c + delta) & 0xffff
          else {
            g = t.readUInt16BE(ranges + k * 2 + ro + (c - start) * 2)
            if (g) g = (g + delta) & 0xffff
          }
          if (g) out.add(c)
        }
      }
    }
  }
  return out
}
