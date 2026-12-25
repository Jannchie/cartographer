import '../src/packs/all'
const { generateSettlement } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
for (const n of [30000, 100000]) { const t = performance.now(); generateSettlement({ ...DEFAULT_SETTLEMENT, population: n }); console.log(n, Math.round(performance.now() - t)) }
