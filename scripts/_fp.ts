// 临时：改动前后对照几何与布局是否逐位相同
import { createHash } from 'node:crypto'
import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { scaleOf } = await import('../src/settlement/scale')
const { buildTown } = await import('../src/render/town3d/massing')
const walk = (h: any, v: any, seen = new Set()) => {
  if (ArrayBuffer.isView(v)) { h.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return }
  if (v && typeof v === 'object') { if (seen.has(v)) return; seen.add(v); for (const k of Object.keys(v)) { if (k === 'ms' || k === 'cell' || k === 'mark') continue; h.update(k); walk(h, v[k], seen) } return }
  if (typeof v !== 'function') h.update(String(v))
}
const fp = (v: any) => { const h = createHash('sha1'); walk(h, v); return h.digest('hex').slice(0, 12) }
for (const culture of ['western', 'eastern', 'wa', 'islamic'])
  for (const [seed, population, capital] of [['azure', 1200, false], ['thornwick', 12000, false], ['nara', 9000, false], ['kyo', 40000, true]] as const) {
    const h = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population, size: scaleOf(population).size, culture, capital } as any)
    const r: any = buildTown(h.st, h.life)
    console.log(culture, seed, population, fp(h.st.buildings), fp(r), r.tris)
  }
