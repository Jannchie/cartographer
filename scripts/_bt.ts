import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { buildTown } = await import('../src/render/town3d/massing')
const pop = Number(process.argv[2] ?? 8000)
if (!process.argv[3]) for (const culture of ['western', 'eastern', 'wa', 'islamic']) {
  const h = generateHistory({ ...DEFAULT_SETTLEMENT, seed: 'thornwick', population: pop, culture } as any)
  const ms: number[] = []
  let r: any
  for (let i = 0; i < 5; i++) { const t = performance.now(); r = buildTown(h.st, h.life); ms.push(performance.now() - t) }
  const d = r.detail
  const g: Record<string, number> = {}
  if (d) for (let i = 0; i < d.b.length / 8; i++) { const k = `${d.b[i * 8 + 3]}`; g[k] = (g[k] ?? 0) + 1 }
  const verts = r.chunks.reduce((s: number, c: any) => s + c.pos.length / 3, 0)
  console.log(culture, 'ms', ms.map((x) => x.toFixed(0)).join('/'), 'tris', r.tris, 'verts', verts, 'detail', d ? d.b.length / 8 : 0, 'MB', d ? ((d.f.byteLength + d.q.byteLength + d.b.byteLength) / 1e6).toFixed(0) : 0, 'cells', d?.cells.length, JSON.stringify(g))
}
if (process.argv[3]) for (const culture of ['western', 'eastern', 'wa', 'islamic']) {
  const h = generateHistory({ ...DEFAULT_SETTLEMENT, seed: 'thornwick', population: pop, culture } as any)
  const r: any = buildTown(h.st, h.life)
  const k: Record<string, number> = {}, n: Record<string, number> = {}
  for (const b of h.st.buildings) n[b.kind] = (n[b.kind] ?? 0) + 1
  const names = new Map<number, string>()
  for (const c of r.chunks) for (const id of c.ids) { const t = id >= 0 && h.st.buildings[id] ? h.st.buildings[id].kind : 'other'; k[t] = (k[t] ?? 0) + 1 }
  let dead = 0; for (const b of h.st.buildings) { const l = h.life.get(b); if (l && l.died !== Infinity) dead++ }
  console.log(culture, Object.entries(k).map(([a, v]) => `${a} ${(v / 1000).toFixed(0)}k/${n[a] ?? ''}=${(v / (n[a] ?? 1)).toFixed(0)}`).join('  '), 'dead', dead, '/', h.st.buildings.length)
}
