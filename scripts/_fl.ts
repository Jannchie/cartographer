import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
for (const culture of ['western','eastern','wa','islamic']) for (const [seed,population] of [['nara',6000],['azure',900]] as const) {
  const { st } = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population, culture } as any)
  const n: any = {}; let ppl = 0
  for (const b of st.buildings) { if (b.kind==='house'||b.kind==='large') n[b.floors??0]=(n[b.floors??0]??0)+1; for (const h of b.households??[]) ppl+=h.people }
  console.log(culture, seed, JSON.stringify(n), ppl, st.stats.population)
}
