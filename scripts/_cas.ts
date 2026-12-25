import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
for (let i = 0; i < 30; i++) { const seed = 'cas' + i
  const { st } = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population: 14000, culture: 'western', plan: 'castrum' } as any)
  const l = st.landmarks.filter((l) => l.kind === 'guild').map((l) => [l.name?.zh, l.p.map(Math.round).join(',')].join('@'))
  if (l.some((x) => /浴/.test(x))) { console.log(seed, l.join(' '), st.buildings.filter((b) => b.mark?.kind === 'guild').length); break } }
