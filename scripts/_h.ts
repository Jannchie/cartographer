import '../src/packs/all'
const { generateSettlement } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const m: any = await import('../src/render/settlementMap')
for (const [seed, culture] of [['birch', 'western'], ['lotus', 'eastern']]) {
  const st: any = generateSettlement({ ...DEFAULT_SETTLEMENT, seed, culture: culture as any, population: 9000 })
  const f: Record<string, number[]> = { streetKerbs: [], laneMouths: [], cornersOnGround: [] }
  for (let i = 0; i < 6; i++) { const s = { ...st }; for (const k in f) { const t = performance.now(); m[k](s); f[k].push(+(performance.now() - t).toFixed(1)) } }
  console.log(seed, JSON.stringify(f))
}
