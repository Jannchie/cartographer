// 穿模探针（临时）：_clip.ts <人口> <种子,…> [文明,…]
import '../src/packs/all'
const { generateHistory } = await import('../src/settlement/generate')
const { DEFAULT_SETTLEMENT } = await import('../src/settlement/types')
const { scaleOf } = await import('../src/settlement/scale')
const { buildTown } = await import('../src/render/town3d/massing')
const { heightSampler } = await import('../src/render/town3d/shared')
const { SPECIES, SPECIES_NAMES } = await import('../src/render/town3d/treeSpecies')
const { INST_F, INST_B } = await import('../src/render/town3d/vegetation')
const { bboxOf, pointInPoly, edgeDist, segDist, segIntersect } = await import('../src/settlement/geom')
const { useOf } = await import('../src/render/town3d/uses')
const [pop, seeds, cs = 'western,eastern,wa,islamic'] = process.argv.slice(2)
const CR = SPECIES.map((s) => Math.max(...s.profile.map((p) => p[0])))
const total: any = {}
for (const culture of cs.split(',')) for (const seed of seeds.split(',')) {
  const P = +pop
  const hist = generateHistory({ ...DEFAULT_SETTLEMENT, seed, population: P, size: scaleOf(P).size, culture } as any)
  const st = hist.st as any, life = hist.life, H = heightSampler(st.terrain)
  const T = buildTown(st, life)
  const now = (o: object) => { const l = life.get(o); return !l || (l.born <= hist.until && l.died > hist.until) }
  const B = st.buildings as any[]
  const n: Record<string, number> = {}, ex: Record<string, string[]> = {}
  const hit = (k: string, p: number[], why = '') => { n[k] = (n[k] ?? 0) + 1; (ex[k] ??= []).push(p.map((v) => v.toFixed(0)).join(',') + why) }
  const cell = 12, grid = new Map<number, number[]>()
  const boxes = B.map((b) => bboxOf(b.poly))
  B.forEach((b, i) => { if (!now(b)) return; const q = boxes[i]; for (let y = Math.floor((q[1]-3) / cell); y <= (q[3]+3) / cell; y++) for (let x = Math.floor((q[0]-3) / cell); x <= (q[2]+3) / cell; x++) { const k = y * 9999 + x; grid.get(k)?.push(i) ?? grid.set(k, [i]) } })
  const near = (x: number, z: number) => grid.get(Math.floor(z / cell) * 9999 + Math.floor(x / cell)) ?? []
  // 每栋的墙顶
  const wt = new Float32Array(B.length).fill(-1e9)
  for (const c of T.chunks) for (let t = 0; t < c.ids.length; t++) { const i = c.ids[t]; if (i < 0) continue; for (let v = t * 3; v < t * 3 + 3; v++) if (c.uv[v * 3 + 2] > 0) wt[i] = Math.max(wt[i], c.uv[v * 3 + 2]) }
  // 院墙段
  const segs: any[] = [], sg = new Map<number, any[]>()
  for (const e of st.enclosures) if (now(e)) e.forEach((a: any, i: number) => { const b = e[(i + 1) % e.length]; const s = { a, b, e }; segs.push(s); for (let y = Math.floor((Math.min(a[1], b[1]) - 3) / cell); y <= (Math.max(a[1], b[1]) + 3) / cell; y++) for (let x = Math.floor((Math.min(a[0], b[0]) - 3) / cell); x <= (Math.max(a[0], b[0]) + 3) / cell; x++) { const k = y * 9999 + x; sg.get(k)?.push(s) ?? sg.set(k, [s]) } })
  const nearS = (x: number, z: number) => sg.get(Math.floor(z / cell) * 9999 + Math.floor(x / cell)) ?? []
  const pair = new Map<string, any>(), wallHit = new Map<string, any>()
  for (const c of T.chunks) for (let t = 0; t < c.ids.length; t++) {
    const i = c.ids[t]; if (i < 0 || !now(B[i])) continue
    const V = [0, 1, 2].map((v) => [0, 1, 2].map((k) => c.pos[(t * 3 + v) * 3 + k]))
    const pts = [...V, [0, 1, 2].map((k) => (V[0][k] + V[1][k] + V[2][k]) / 3)]
    for (const p of pts) for (const j of near(p[0], p[2])) {
      if (j === i || (B[i].group !== undefined && B[i].group === B[j].group) || (B[i].part && B[j].part)) continue
      if (wt[j] < -1e8 || p[1] > wt[j] - 0.15 || p[1] < H(p[0], p[2]) + 0.3) continue
      const q = boxes[j]; if (p[0] < q[0] || p[0] > q[2] || p[2] < q[1] || p[2] > q[3]) continue
      if (!pointInPoly([p[0], p[2]], B[j].poly)) continue
      const d = edgeDist([p[0], p[2]], B[j].poly); if (d < 0.08) continue
      const k = i + '>' + j, o = pair.get(k); if (!o || o.d < d) pair.set(k, { V, ctr: p === pts[3], top: p[1] - wt[j], d, p, i, j, face: c.col[t * 12 + 3] & 63 })
    }
    for (let v = 0; v < 3; v++) { const a = V[v], b = V[(v + 1) % 3]; for (const s of nearS(a[0], a[2])) { const x = segIntersect([a[0], a[2]], [b[0], b[2]], s.a, s.b); if (!x || x.t < 0 || x.t > 1 || x.u < 0 || x.u > 1) continue; const y = a[1] + (b[1] - a[1]) * x.t, gx = H(a[0], a[2]); const ip: any = [a[0] + (b[0] - a[0]) * x.t, a[2] + (b[2] - a[2]) * x.t]; if (y > gx + 0.3 && y < gx + 1.6 && !near(ip[0], ip[1]).some((j) => pointInPoly(ip, B[j].poly) || edgeDist(ip, B[j].poly) < 0.95)) wallHit.set(i + '|' + segs.indexOf(s), [a[0], a[2], i]) } }
  }
  for (const { d, p, i, j, face, ctr, top } of pair.values()) hit(ctr ? '房伸进房(面心)' : '房伸进房', [p[0], p[2]], `(${d.toFixed(2)}m 材${face} 距顶${top.toFixed(1)} ${B[i].kind}${B[i].part ?? ''}/${useOf(st, B[i]).trade ?? ''}>${B[j].kind}${B[j].part ?? ''})`)
  if (process.env.D) { let c = 0; for (const o of pair.values()) if (o.ctr && c++ % 40 === 0) console.log(o.V.map((v: any) => v.map((x: number) => x.toFixed(2)).join(',')).join(' | '), '\n   自', B[o.i].poly.map((q: any) => q.map((x: number) => x.toFixed(2)).join(',')).join(' '), B[o.i].kind, '\n   邻', B[o.j].poly.map((q: any) => q.map((x: number) => x.toFixed(2)).join(',')).join(' ')) }
  for (const p of wallHit.values()) hit('房穿院墙', [p[0], p[1]], `(${B[p[2]].kind}${B[p[2]].part ?? ''})`)
  // 树
  const tr = (S: any, low: boolean) => { for (let i = 0; i < S.count; i++) {
    const [x, y, z, r, b0, d0] = S.inst.subarray(i * INST_F, i * INST_F + 6); if (b0 > hist.until || d0 <= hist.until) continue
    const sp = S.attr[i * INST_B] & 15, R = r * CR[sp], nm = SPECIES_NAMES[sp]
    if (nm === 'hedge' || nm === 'vine') continue
    if (!low) n['乔木'] = (n['乔木'] ?? 0) + 1
    for (const j of near(x, z)) { const d = pointInPoly([x, z], B[j].poly) ? -1 : edgeDist([x, z], B[j].poly); if (R * 0.9 - d > (low ? 0.15 : 0.9) && y + r * SPECIES[sp].profile[0][1] < wt[j]) { hit(low ? '灌木进房' : '树冠进房', [x, z], `(${nm} ${(R - d).toFixed(1)}m)`); break } }
    let done = false
    for (const s of nearS(x, z)) if (!done && segDist([x, z], s.a, s.b).d < (low ? Math.min(R * 0.8, 0.9) : 0.35 + r * SPECIES[sp].trunk)) { hit(low ? '灌木压院墙' : '树干压院墙', [x, z], `(${nm})`); done = true }
    done = false
    for (const w of st.walls) if (now(w)) w.loop.forEach((a: any, k: number) => { if (done || !w.solid[k]) return; const d = segDist([x, z], a, w.loop[(k + 1) % w.loop.length]).d - w.thickness / 2; if (R * 0.9 - d > (low ? 0.3 : 0.8)) { hit(low ? '灌木进城墙' : '树冠进城墙', [x, z], `(${nm})`); done = true } })
    for (const l of st.landmarks) if (now(l) && !l.bldg && Math.hypot(l.p[0] - x, l.p[1] - z) < 1.6 + (low ? R : 0.4)) hit('植被压小品', [x, z], `(${l.kind})`)
  } }
  tr(T.trees.trees, false); tr(T.trees.low, true)
  // 院墙与房、院墙与院墙、院墙与路
  for (const s of segs) {
    const m = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2]
    B.forEach((b, j) => { if (!now(b)) return; const q = boxes[j]; if (Math.max(s.a[0], s.b[0]) < q[0] || Math.min(s.a[0], s.b[0]) > q[2] || Math.max(s.a[1], s.b[1]) < q[1] || Math.min(s.a[1], s.b[1]) > q[3]) return
      for (let t = 0.02; t < 1; t += 0.02) { const p: any = [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t]; if (pointInPoly(p, b.poly) && edgeDist(p, b.poly) > 0.35) { if (b.kind !== 'torii' && !/gate/.test(b.part ?? '')) hit('院墙穿房', p, `(${b.kind}${b.part ?? ''}${b.role ?? ''})`); break } } })
    void m
  }
  for (let i = 0; i < segs.length; i++) for (const o of nearS(segs[i].a[0], segs[i].a[1])) if (o.e !== segs[i].e && segs.indexOf(o) > i) { const x = segIntersect(segs[i].a, segs[i].b, o.a, o.b); if (x && x.t > 0 && x.t < 1 && x.u > 0 && x.u < 1) hit('院墙交院墙', segs[i].a) }
  console.log('==', culture, seed, st.width, B.filter(now).length, JSON.stringify(n))
  for (const k in ex) if (!process.env.Q) console.log('  ', k, ex[k].filter((_, i) => i % Math.ceil(ex[k].length / 5) === 0).join('  '))
  for (const k in n) total[k] = (total[k] ?? 0) + n[k]
}
console.log('合计', JSON.stringify(total))
