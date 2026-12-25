import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { scaleOf } = await import('../src/settlement/scale')
const { area, bboxOf } = await import('../src/settlement/geom')
const { Yard, yards } = await import('../src/render/town3d/yards')
for (const culture of ['western','eastern','wa','islamic']) { const st = generateHistory({ ...DEFAULT_SETTLEMENT, seed: 'nara', population: 6000, size: scaleOf(6000).size, culture } as any).st as any
  const mid = (p: any) => p.reduce((s: any, q: any) => [s[0]+q[0]/p.length, s[1]+q[1]/p.length], [0,0])
  const e = st.enclosures.filter((p: any) => area(p) > 90 && area(p) < 350); const g = st.greens.filter((x: any) => x.kind === 'garden' || x.kind === 'courtyard').map((x: any) => x.poly).filter((p: any) => area(p) > 60 && area(p) < 300)
  const f = (a: any[]) => a.filter((_, i) => i % Math.ceil(a.length / 8) === 0).map((p) => mid(p).map(Math.round).join(',') + ':' + Math.round(area(p))).join('  ')
  const large = st.buildings.filter((b: any) => b.kind === 'large' || b.kind === 'house').filter((b: any) => area(b.poly) > 110).slice(0, 60)
  console.log(culture, '\n E', f(e), '\n G', f(g), '\n L', f(large.map((b: any) => b.poly))) }
