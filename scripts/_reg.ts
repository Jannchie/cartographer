import '../src/packs/all'
const { region } = await import('../src/packs/classic/eastern/town3d/houses')
const isl = await import('../src/packs/classic/islamic/town3d/houses')
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { useIndex } = await import('../src/render/town3d/uses')
const src = (await import('node:fs')).readFileSync('src/render/town3d/massing.ts', 'utf8')
const m = await import('../src/render/town3d/massing') as any
const seeds = ['a1','b2','c3','d4','e5','f6','g7','h8','i9','j10','k11','l12','thornwick','azure','m1','m2','m3','m4','m5']
for (const s of seeds) { const t = { seed: m.seedOf(s), temp: null, rain: null }; console.log(s, t.seed.toFixed(2), region(t), isl.region(t)) }
for (const [seed, culture] of [['a1','eastern'],['b2','eastern'],['c3','eastern']] as const) {
  const h = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population: 8000, culture } as any); const u = useIndex(h.st)
  for (const b of h.st.buildings) { const x = u(b); if (['tavern','stage','arena'].includes(x.mark ?? '') && b.poly) console.log(seed, x.mark, b.kind, b.poly[0].map((v: number) => v.toFixed(0)).join(',')) }
}
