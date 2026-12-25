import '../src/packs/all'
const { generateSettlement } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const D = (p: number[], a: number[], b: number[]) => { const dx = b[0] - a[0], dy = b[1] - a[1]; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) }
const near = (p: number[], l: number[][]) => Math.min(...l.slice(1).map((q, i) => D(p, l[i], q)))
for (const [seed, culture, hills] of [['lotus', 'eastern', 0], ['birch', 'western', 0], ['cairo', 'islamic', 1], ['sakura', 'wa', 1]] as const) {
  const st: any = generateSettlement({ ...DEFAULT_SETTLEMENT, seed, culture: culture as any, population: 9000, ...(hills ? { hills: true } : {}) })
  if (seed === 'lotus') for (const r of st.roads) if (near([820.6, 597.4], r.line) < 12) console.log(r.kind, r.width, near([820.6, 597.4], r.line).toFixed(1), JSON.stringify(r.line.map((q: number[]) => q.map(Math.round))).slice(0, 160))
  const n: Record<string, number> = {}
  for (const r of st.roads) if (r.kind === 'street' || r.kind === 'main') for (const e of [r.line[0], r.line.at(-1)]) {
    const o = st.roads.filter((q: any) => q !== r && near(e, q.line) < q.width / 2 + 1)
    const paved = o.some((q: any) => q.kind === 'street' || q.kind === 'main')
    const k = paved ? '接石板' : o.length ? '只接' + [...new Set(o.map((q: any) => q.kind))].sort().join('+') : '尽端'
    n[k] = (n[k] ?? 0) + 1
  }
  console.log(seed, JSON.stringify(n))
}
{
  const st: any = generateSettlement({ ...DEFAULT_SETTLEMENT, seed: 'sakura', culture: 'wa' as any, population: 9000, hills: true })
  const out: string[] = []
  for (const r of st.roads) if (r.kind === 'street' || r.kind === 'main') for (const e of [r.line[0], r.line.at(-1)]) {
    const o = st.roads.filter((q: any) => q !== r && near(e, q.line) < q.width / 2 + 1)
    if (o.length && !o.some((q: any) => q.kind === 'street' || q.kind === 'main')) out.push(e.map(Math.round).join(','))
  }
  console.log(out.slice(0, 12).join(' '))
}
