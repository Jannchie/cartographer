import '../src/packs/all'
import { generateWorld } from '../src/gen/world'
import { DEFAULT_PARAMS } from '../src/gen/types'
import { physicalTexturePixels, textureRows, textureSource, textureSourceRows } from '../src/render/texturePixels'
import { applyPatch, copyFields, diffFields, fieldsOf, patchTexture, textureRowsOf, withoutFields } from '../src/render/worldPatch'
const P = { ...DEFAULT_PARAMS, seed: 'aurelia' }
const a = generateWorld(P), N = a.W * a.H
const base = copyFields(fieldsOf(a)), px = physicalTexturePixels(a, 2)
const same = (x: any, y: any) => x.length === y.length && Buffer.compare(Buffer.from(x.buffer, x.byteOffset, x.byteLength), Buffer.from(y.buffer, y.byteOffset, y.byteLength)) === 0
const moist = (r: number, v: number) => { const m = new Float32Array(N); for (let y = 300 - r; y < 300 + r; y++) for (let x = 450; x < 450 + 2 * r; x++) m[y * a.W + x] = v; return m }
const E: any = { none: {}, same2: { settlement: undefined }, moist: { moisture: moist(30, 1), precipitation: moist(30, 1), rain: moist(30, 1), climate: moist(30, 1) }, variant: null }
console.log(Object.keys((await import('../src/gen/types')) as any).length)
for (const k of ['none', 'moist', 'variant']) {
  const b = generateWorld(k === 'variant' ? { ...P, terrainVariant: 1 } : P, undefined, E[k] ?? {})
  const p = diffFields(base, fieldsOf(b), 1, a.W)!
  const c = applyPatch({ ...a }, structuredClone(withoutFields(b)), p)
  const ok = Object.entries(fieldsOf(b)).every(([f, v]) => same(v, (fieldsOf(c) as any)[f]))
  const r = textureRowsOf(p, a.W, a.H, 2)
  let tex = 'full'
  if (r) { const q = structuredClone(px); patchTexture(q, { py0: r[0], ...textureRows(textureSource(b, ...textureSourceRows(a.W, a.H, 2, ...r)), 2, ...r) }); const f = physicalTexturePixels(b, 2); tex = r + ' ' + (same(q.color, f.color) && same(q.roughness, f.roughness)) }
  console.log(k, 'fields', ok, Object.entries(p.fields).map(([f, x]) => f + ':' + x.r0 + '+' + x.data.length / a.W).join(' '), 'tex', tex)
}
