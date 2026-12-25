import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { scaleOf } = await import('../src/settlement/scale')
const { area, bboxOf, pointInPoly, centroid } = await import('../src/settlement/geom')
const { wardAt } = await import('../src/render/town3d/uses')
for (const culture of ['western','eastern','wa','islamic']) { const st = generateHistory({ ...DEFAULT_SETTLEMENT, seed: 'nara', population: 6000, size: scaleOf(6000).size, culture } as any).st as any
  const hist = (a: any[]) => { const o: any = {}; for (const p of a) { const s = area(p); const k = s < 70 ? '<70' : s < 150 ? '<150' : s < 400 ? '<400' : s < 1500 ? '<1500' : '1500+'; o[k] = (o[k] ?? 0) + 1 } return JSON.stringify(o) }
  const byW: any = {}; for (const e of st.enclosures) { const k = wardAt(st, centroid(e))?.type; byW[k] = (byW[k] ?? 0) + 1 }
  console.log(culture, 'encl', st.enclosures.length, hist(st.enclosures), JSON.stringify(byW))
  for (const k of ['park','garden','cemetery','courtyard']) { const g = st.greens.filter((x: any) => x.kind === k); console.log('  ', k, g.length, hist(g.map((x: any) => x.poly))) }
  const B = st.buildings.filter((b: any) => b.kind === 'house'); const d: any = {}; for (const b of B) { const p = b.poly; const e = p.map((q: any, i: number) => Math.hypot(q[0]-p[(i+1)%p.length][0], q[1]-p[(i+1)%p.length][1])); const k = Math.round(Math.min(...e)/2)*2 + 'x' + Math.round(Math.max(...e)/2)*2; d[k] = (d[k] ?? 0) + 1 } console.log('  房', B.length, JSON.stringify(Object.entries(d).sort((a: any, b: any) => b[1]-a[1]).slice(0, 12)), 'floors', JSON.stringify(B.reduce((o: any, b: any) => (o[b.floors] = (o[b.floors] ?? 0) + 1, o), {})), 'n', JSON.stringify(B.reduce((o: any, b: any) => (o[b.poly.length] = (o[b.poly.length] ?? 0) + 1, o), {})))
}
