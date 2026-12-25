import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { buildTown, townBuffers } = await import('../src/render/town3d/massing')
const h = generateHistory({ ...DEFAULT_SETTLEMENT, seed: 'nara', population: 9000, culture: 'wa' } as any)
const t: any = buildTown(h.st, h.life)
const old = new Set<any>()
for (const c of t.chunks) for (const a of [c.pos, c.nrm, c.col, c.uv, c.life, c.ids]) old.add(a.buffer)
for (const a of [t.detail.f, t.detail.q, t.detail.b, t.trees.floor.data]) old.add(a.buffer)
for (const x of [t.trees.trees, t.trees.low]) for (const a of [x.inst, x.attr, x.start, x.yr]) old.add(a.buffer)
const r = t.terrain; for (const a of [r.pos, r.nrm, r.idx, r.carve, r.nrm2, r.wet, r.rim, r.shore]) old.add(a.buffer)
const now = townBuffers(t); console.log(old.size, now.length, now.filter((b) => !old.has(b)).length)
const src = new Set<any>(); const seen = new Set<any>(); const st: any[] = [h.st]
while (st.length) { const v = st.pop(); if (!v || typeof v !== 'object' || seen.has(v)) continue; seen.add(v); if (ArrayBuffer.isView(v)) { src.add(v.buffer); continue } st.push(...Object.values(v)) }
console.log('shared with st', now.filter((b) => src.has(b)).length)
