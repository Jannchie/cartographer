import '../src/packs/all'
import { writeFileSync, readFileSync } from 'node:fs'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { buildTown } = await import('../src/render/town3d/massing')
const h = generateHistory({ ...DEFAULT_SETTLEMENT, seed: 'azure', population: 1200, culture: process.argv[2] } as any)
const r: any = buildTown(h.st, h.life)
const out: Record<string, Buffer> = {}
const walk = (p: string, v: any) => { if (ArrayBuffer.isView(v)) out[p] = Buffer.from(v.buffer, v.byteOffset, v.byteLength); else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(p + '.' + k, v[k]); else out[p] = Buffer.from(String(v)) }
walk('', r)
const f = process.argv[3]
if (process.argv[4] === 'w') writeFileSync(f, JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.toString('base64')]))))
else {
  const o = JSON.parse(readFileSync(f, 'utf8'))
  let shown = 0
  for (const k of new Set([...Object.keys(o), ...Object.keys(out)])) {
    const a = o[k] ? Buffer.from(o[k], 'base64') : null, b = out[k]
    if (a && b && a.equals(b)) continue
    if (shown++ > 14) continue
    if (!a || !b || a.length !== b.length) { console.log(k, a?.length, b?.length); continue }
    let n = 0, m = 0, z = 0
    if (/pos|uv|life|\.f$/.test(k)) { const x = new Float32Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.length)), y = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) { n++; if (x[i] === y[i]) z++; m = Math.max(m, Math.abs(x[i] - y[i])) } }
    else for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; m = Math.max(m, Math.abs(a[i] - b[i])) }
    console.log(k, 'diff', n, 'max', m, 'negzero', z, 'len', a.length)
  }
  console.log('fields differing', shown)
}
