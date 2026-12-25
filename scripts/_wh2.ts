import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
let n = 0
for (let i = 0; i < 40 && n < 3; i++) {
  const seed = 'sea' + i
  const { st } = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population: 9000, culture: 'wa', coast: true } as any)
  const u = st.buildings.find((b) => b.part === 'umi.haiden'); const g = st.buildings.find((b) => b.part === 'goten')
  if (u || g) { n++; console.log(seed, u?.poly[0], g?.poly[0]) }
}
