import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const R: any = await import('../src/render/town3d/relief')
const h: any = generateHistory({ ...DEFAULT_SETTLEMENT, seed: 'nadir', culture: 'islamic', population: 9000 } as any)
const fn = Object.entries(R).filter(([, v]) => typeof v === 'function').map(([k]) => k)
console.log(fn)
const m = R[fn.find((k) => /terrain/i.test(k))!](h.st, h.life)
const rows: any = {}
for (let v = 0; v < m.pos.length / 3; v++) { const [x, y, z] = m.pos.slice(v * 3, v * 3 + 3); if (Math.abs(x - 1105) < 3 && z > 690 && z < 730) (rows[x.toFixed(1)] ??= []).push([z.toFixed(1), y.toFixed(2), 'd' + m.carve[v * 4].toFixed(2), '底' + (y + m.carve[v * 4]).toFixed(2), 'L' + m.carve[v * 4 + 3].toFixed(2), m.carve[v * 4 + 1].toFixed(0), m.carve[v * 4 + 2].toFixed(0)].join(' ')) }
for (const k in rows) console.log(k, '\n  ' + rows[k].join('\n  '))
