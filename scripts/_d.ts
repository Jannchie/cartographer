import '../src/packs/all'
const { generateSettlement } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { segDist } = await import('../src/settlement/geom')
const mk = (seed: string, culture: any) => generateSettlement({ ...DEFAULT_SETTLEMENT, seed, culture, population: 9000 })
const near = (st: any, x: number, y: number, R: number) => { for (const r of st.roads) { let d = 1e9; for (let i = 1; i < r.line.length; i++) d = Math.min(d, segDist([x, y], r.line[i - 1], r.line[i]).d); if (d < R) console.log(r.kind, r.width, d.toFixed(1), JSON.stringify([r.line[0], r.line[r.line.length - 1]].map((p: any) => p.map(Math.round)))) } }
const [x1, y1, x2, y2] = process.argv.slice(2).map(Number)
near(mk('birch', 'western'), x1, y1, 25)
const b = mk('nadir', 'islamic')
for (const w of b.walls) for (const r of w.moat?.runs ?? []) { let d = 1e9, k = 0; r.forEach((q, i) => { const e = Math.hypot(q[0] - x2, q[1] - y2); if (e < d) { d = e; k = i } }); console.log('护城河', r.length, '最近', d.toFixed(0), k, JSON.stringify(r.slice(0, 3).map((p) => p.map(Math.round))), JSON.stringify(r.slice(-3).map((p) => p.map(Math.round)))) }
near(b, x2, y2, 30)
