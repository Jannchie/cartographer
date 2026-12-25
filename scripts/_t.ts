import '../src/packs/all'
import type { P } from '../src/settlement/geom'
const { generateHistory } = await import('../src/settlement/generate')
const { snapshot } = await import('../src/settlement/history')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { segDist, resample, dist, polylineLength } = await import('../src/settlement/geom')
const CASES: Record<string, any> = {
  'west-town': { seed: 'thornwick' }, harbor: { seed: 'harbor', population: 4000, culture: 'western', coast: true }, birch: { seed: 'birch', population: 6000, culture: 'western' },
  'west-cap': { culture: 'western', population: 40000, capital: true, hills: true, coast: true, seed: 'aldmoor' }, lifang: { culture: 'eastern', population: 30000, capital: true, plan: 'lifang', seed: 'changan' },
  'east-town': { culture: 'eastern', population: 5000, seed: 'luoyi' }, lotus: { culture: 'eastern', population: 6000, seed: 'lotus' }, 'wa-town': { culture: 'wa', population: 5000, seed: 'nara' }, edo: { culture: 'wa', population: 20000, capital: true, plan: 'jokamachi', seed: 'edo' },
  'islam-town': { culture: 'islamic', population: 4000, seed: 'kairouan' }, fes: { culture: 'islamic', population: 20000, plan: 'medina', seed: 'fes' }, 'west-village': { culture: 'western', population: 300, seed: 'brook' }, 'wa-village': { culture: 'wa', population: 300, seed: 'brook' }, 'east-village': { culture: 'eastern', population: 300, seed: 'brook' },
}
const list = process.argv.includes('--list')
console.log('样例            路数  端头  悬空  差一点  冒头  短截  重叠米/总米   没人家  生成ms')
const T = [0, 0, 0, 0, 0, 0, 0, 0, 0]
for (const [name, c] of Object.entries(CASES)) {
  if (process.argv[2] && !process.argv[2].startsWith('--') && !name.includes(process.argv[2])) continue
  const p = { ...DEFAULT_SETTLEMENT, ...c }
  const t0 = performance.now()
  const st = snapshot(generateHistory(p), p.population)
  const ms = performance.now() - t0
  const R = st.roads.filter((r) => r.kind !== 'stair' && r.kind !== 'path' && r.line.length > 1)
  const segs = R.flatMap((r, id) => r.line.slice(1).map((b, i) => ({ a: r.line[i], b, hw: r.width / 2, id })))
  const B = 40, G = new Map<number, typeof segs>()
  for (const s of segs) for (let x = Math.floor((Math.min(s.a[0], s.b[0]) - 20) / B); x <= Math.floor((Math.max(s.a[0], s.b[0]) + 20) / B); x++) for (let y = Math.floor((Math.min(s.a[1], s.b[1]) - 20) / B); y <= Math.floor((Math.max(s.a[1], s.b[1]) + 20) / B); y++) { const k = y * 4096 + x; (G.get(k) ?? G.set(k, []).get(k)!).push(s) }
  const near = (q: P) => G.get(Math.floor(q[1] / B) * 4096 + Math.floor(q[0] / B)) ?? []
  const other = (q: P, id: number) => { let d = Infinity, hw = 0; for (const s of near(q)) if (s.id !== id) { const v = segDist(q, s.a, s.b).d; if (v < d) (d = v), (hw = s.hw) } return { d, hw } }
  let alone = 0, ends = 0, free = 0, gap = 0, over = 0, stub = 0, lap = 0, total = 0
  R.forEach((r, id) => {
    const L = polylineLength(r.line); total += L
    const loop = dist(r.line[0], r.line[r.line.length - 1]) < 1
    const pts = resample(r.line, 1)
    if (!loop) for (const back of [false, true]) {
      const q = back ? [...pts].reverse() : pts
      ends++
      const e = q[0]
      if (e[0] < 8 || e[1] < 8 || e[0] > st.width - 8 || e[1] > st.height - 8) continue
      const o = other(e, id)
      if (o.d < 0.6) continue
      let k = 0
      while (k < q.length && other(q[k], id).d > 1) k++
      const say = (t: string) => list && console.log('  ', t, r.kind, e.map(Math.round).join(','), 'd', o.d.toFixed(1), '尾', k)
      if (r.kind !== 'highway' && !st.buildings.some((b) => b.poly.some((c, j) => { const w = b.poly[(j + 1) % b.poly.length]; return dist([(c[0] + w[0]) / 2, (c[1] + w[1]) / 2], e) < r.width / 2 + 13 }))) { alone++; say('没人家') }
      if (k > 0 && k < o.hw + r.width * 2.4 && k < q.length) { over++; say('冒头') } else if (o.d < r.width / 2 + o.hw + 4) { gap++; say('差一点') } else { free++; if (L < 20) { stub++; say('短截') } }
    }
    let run = 0
    pts.forEach((q, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], m = dist(a, b) || 1
      let hit = false
      for (const s of near(q)) if (s.id < id) { const v = segDist(q, s.a, s.b); const w = dist(s.a, s.b) || 1; if (v.d < r.width / 2 + s.hw - 0.5 && Math.abs(((b[0] - a[0]) * (s.b[0] - s.a[0]) + (b[1] - a[1]) * (s.b[1] - s.a[1])) / m / w) > 0.9) { hit = true; break } }
      if (hit) run++
      if (!hit || i === pts.length - 1) { if (run >= 12) { lap += run; list && console.log('   重叠', r.kind, q.map(Math.round).join(','), run) } run = 0 }
    })
  })
  const row = [R.length, ends, free, gap, over, stub, Math.round(lap), Math.round(total), alone]
  row.forEach((v, i) => (T[i] += v))
  console.log(name.padEnd(14), ...row.map((v) => String(v).padStart(6)), ms.toFixed(0).padStart(8))
}
console.log('合计'.padEnd(12), ...T.map((v) => String(v).padStart(6)))
