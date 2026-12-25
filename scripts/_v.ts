import '../src/packs/all'
import { createHash } from 'node:crypto'
const { generateSettlement } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const C: any[] = [{ seed: 'birch', population: 6000 }, { culture: 'western', population: 40000, capital: true, hills: true, coast: true, seed: 'aldmoor' }, { culture: 'eastern', population: 30000, capital: true, plan: 'lifang', seed: 'changan' }, { culture: 'islamic', population: 20000, plan: 'medina', seed: 'fes' }]
for (const c of C) {
  const ts: number[] = []
  let h = ''
  for (let k = 0; k < 6; k++) {
    const t = performance.now()
    // 每次换一点人口：干道、地形的缓存照实际用法命中，城区重算
    const st = generateSettlement({ ...DEFAULT_SETTLEMENT, ...c, population: c.population - k })
    ts.push(performance.now() - t)
    if (!k) h = createHash('md5').update(JSON.stringify([st.roads, st.buildings.map((b) => b.poly), st.trees])).digest('hex').slice(0, 8)
  }
  console.log(c.seed.padEnd(10), h, '首次', ts[0].toFixed(0), '之后', (ts.slice(2).reduce((a, b) => a + b) / 4).toFixed(0))
}
