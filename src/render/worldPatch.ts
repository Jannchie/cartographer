import type { World } from '../gen/types'
import { textureSourceRows, type TexturePixels } from './texturePixels'
import type { Px } from './texturePool'

/**
 * 编辑后的重算只回传变了的部分：生成线程把这次的场与主线程手上那一版逐个比，每个场只回传变了的那几行（整行宽的一段），
 * 贴图也只重算受影响的像素行，由主线程换进上一版的像素。
 * 气候画笔这类编辑通常只改动一小片，回传与贴图都省掉大半；改动遍布全图的场照旧整份回传
 */

type Field = Float32Array | Uint8Array | Int16Array
/** 世界里按格存的场，按名字列出（同一个数组的引用） */
export type Fields = Record<string, Field>

/** 贴图像素取用的场（见 texturePixels.ts 的 TextureSource） */
const TEXTURE_FIELDS = ['elevation', 'water', 'temperature', 'biome']

/** 列出世界的场；没有政区层的世界没有 county */
export function fieldsOf(w: World): Fields {
  const { elevation, water, temperature, precipitation, flow, biome, coastDist, realm } = w
  return { elevation, water, temperature, precipitation, flow, biome, coastDist, realm, ...(w.political && { county: w.political.county }) }
}

/** 换掉场的世界（新对象；其余数据沿用） */
function withFields(w: World, f: Fields): World {
  const { county, ...rest } = f
  return { ...w, ...rest, ...(w.political && { political: { ...w.political, county: county as Int16Array } }) }
}

/** 回传的变化：各场从 r0 行起的若干整行；没变的场省略 */
export interface WorldPatch {
  /** 以主线程手上的哪一版为底 */
  from: number
  fields: Record<string, { r0: number; data: Field }>
}

/** 重算的贴图像素行，从 py0 行起 */
export interface TextureRows extends Px {
  py0: number
}

/** 格数超过这个（真实地球的高精度）就不留底：太占内存，照旧整份回传 */
export const patchable = (w: { W: number; H: number }) => w.W * w.H <= 2_500_000

/** 贴图重算的像素行超过这个比例就整张重算 */
const MAX_TEX_FRACTION = 0.6

/** 场按整数读：浮点按位读成 32 位整数（不复制），NaN 也能比较 */
const bits = (a: Field) => (a instanceof Float32Array ? new Int32Array(a.buffer, a.byteOffset, a.length) : a)

/** 两份场有差别的格行 [r0, r1)；没有差别时 r0 === r1 */
function changedRows(a: Field, b: Field, W: number): [number, number] {
  const x = bits(a)
  const y = bits(b)
  const n = x.length
  let i = 0
  while (i < n && x[i] === y[i]) i++
  if (i === n) return [0, 0]
  let j = n - 1
  while (x[j] === y[j]) j--
  return [Math.floor(i / W), Math.floor(j / W) + 1]
}

/** 复制一份场（生成线程留底） */
export const copyFields = (f: Fields): Fields => Object.fromEntries(Object.entries(f).map(([k, a]) => [k, a.slice()]))

/**
 * 新的世界相对留底的那一版的变化（各段是复制出来的，可转移）。
 * 尺寸变了、场的种类变了（有无政区层）时不能只传变化，返回 null
 */
export function diffFields(old: Fields, next: Fields, from: number, W: number): WorldPatch | null {
  const names = Object.keys(next)
  if (names.length !== Object.keys(old).length || names.some((k) => old[k]?.length !== next[k].length)) return null
  const fields: WorldPatch['fields'] = {}
  for (const k of names) {
    const [r0, r1] = changedRows(old[k], next[k], W)
    if (r0 < r1) fields[k] = { r0, data: next[k].slice(r0 * W, r1 * W) }
  }
  return { from, fields }
}

/** 按这份变化要重算的贴图像素行 [py0, py1)；多到不如整张重算时为 null */
export function textureRowsOf(p: WorldPatch, W: number, H: number, scale: number): [number, number] | null {
  const hit = TEXTURE_FIELDS.flatMap((k) => p.fields[k] ?? [])
  if (!hit.length) return [0, 0]
  const r0 = Math.min(...hit.map((f) => f.r0))
  const r1 = Math.max(...hit.map((f) => f.r0 + f.data.length / W))
  // 取样依赖的格行碰到变化行的那些像素行
  const touches = (py: number) => {
    const [s0, s1] = textureSourceRows(W, H, scale, py, py + 1)
    return s0 < r1 && s1 > r0
  }
  let py0 = 0
  while (!touches(py0)) py0++
  let py1 = py0
  while (py1 < H * scale && touches(py1)) py1++
  return py1 - py0 <= H * scale * MAX_TEX_FRACTION ? [py0, py1] : null
}

/** 不带场数据的世界（只回传变化时用，场由主线程拼回） */
export const withoutFields = (w: World): World => withFields(w, Object.fromEntries(Object.entries(fieldsOf(w)).map(([k, a]) => [k, a.subarray(0, 0).slice()])))

/** 主线程：以手上的世界为底拼出新的世界。变了的场复制一份再贴上回传的段，没变的场沿用旧数组（场数据只读） */
export function applyPatch(old: World, next: World, patch: WorldPatch): World {
  const base = fieldsOf(old)
  return withFields(
    next,
    Object.fromEntries(
      Object.entries(base).map(([k, a]) => {
        const p = patch.fields[k]
        if (!p) return [k, a]
        const b = a.slice()
        b.set(p.data, p.r0 * old.W)
        return [k, b]
      }),
    ),
  )
}

/** 主线程：把重算的像素行换进手上的贴图像素（原地改写） */
export function patchTexture(px: TexturePixels, rows: TextureRows) {
  const o = rows.py0 * px.width * 4
  px.color.set(rows.color, o)
  px.roughness.set(rows.roughness, o)
}
