import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const c: Record<string, number> = {}; const lm: Record<string, number> = {}
for (const culture of ['western', 'eastern', 'wa', 'islamic']) for (const seed of ['azure', 'kyo', 'nara', 'thornwick']) for (const population of [4000, 25000]) {
  const { st } = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population, culture } as any)
  const seen = new Set<any>()
  for (const b of st.buildings) if ((b as any).mark) { const m = (b as any).mark; if (!seen.has(m)) seen.add(m); c[`${culture}.${m.kind}`] = (c[`${culture}.${m.kind}`] ?? 0) + 1 }
  for (const m of seen) if (!st.landmarks.some((l) => l.kind === m.kind && l.p[0] === m.at[0] && l.p[1] === m.at[1])) lm['orphan.' + culture + '.' + m.kind] = (lm['orphan.' + culture + '.' + m.kind] ?? 0) + 1
}
console.log(c, lm)
