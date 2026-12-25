import '../src/packs/all'
const { generateSettlement } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const st: any = generateSettlement({ ...DEFAULT_SETTLEMENT, seed: 'sakura', culture: 'wa' as any, population: 9000, hills: true })
const { polylineDist } = await import('../src/settlement/geom')
for (const c of [[1398,798],[1761,961]] as any) for (const r of st.roads) { const d:any = polylineDist(c, r.line); if ((d.d ?? d) < 12) console.log(c, r.kind, r.width, (+(d.d??d)).toFixed(1), r.line[0].map(Math.round), r.line.at(-1).map(Math.round)) }
