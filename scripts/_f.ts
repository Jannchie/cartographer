import '../src/packs/all'
const { generateSettlement } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const [seed, culture, extra] = process.argv.slice(2)
const st: any = generateSettlement({ ...DEFAULT_SETTLEMENT, seed, culture: culture as any, population: 9000, ...(extra === 'coast' ? { coast: true } : {}) })
const pts: [string, number, number, number, number][] = []
const c = (p: any) => [p.reduce((a: number, q: any) => a + q[0], 0) / p.length, p.reduce((a: number, q: any) => a + q[1], 0) / p.length]
st.walls.flatMap((w: any) => w.gates).slice(0, 2).forEach((g: any, i: number) => pts.push(['gate' + i, g.p[0], g.p[1], 45, 12]))
st.crossings.slice(0, 2).forEach((x: any, i: number) => pts.push(['cross' + i, (x.a[0] + x.b[0]) / 2, (x.a[1] + x.b[1]) / 2, 50, 14]))
const kinds = new Map<string, any>(); for (const b of st.buildings) if (!kinds.has(b.kind)) kinds.set(b.kind, b)
;[...kinds].filter(([k]) => !['shed'].includes(k)).slice(0, 7).forEach(([k, b]) => { const [x, y] = c(b.poly); pts.push([k, x, y, 55, 18]) })
if (st.piers[0]) pts.push(['pier', st.piers[0][0][0], st.piers[0][0][1], 60, 15])
console.log(pts.slice(0, 12).map(([n, x, y, d, p], i) => `--view=${x.toFixed(0)},${y.toFixed(0)},${d},${(i * 77) % 360},${p}:${n}`).join(' '))
