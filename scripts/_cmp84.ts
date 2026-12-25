import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
const { createCanvas } = createRequire('E:/code/cartographer/package.json')('@napi-rs/canvas')
const root = process.argv[2]; const R = 'file:///' + root + '/'
await import(R + 'scripts/lib/canvas.ts'); await import(R + 'src/packs/all.ts')
const { generateHistory } = await import(R + 'src/settlement/generate.ts')
const { snapshot } = await import(R + 'src/settlement/history.ts')
const M = await import(R + 'src/render/settlementMap.ts')
const { DEFAULT_SETTLEMENT } = await import(R + 'src/settlement/types.ts')
const m = createCanvas(10, 10).getContext('2d')
const H = (x: unknown) => createHash('md5').update(JSON.stringify(x, (k, v) => (v instanceof Map ? [...v] : ArrayBuffer.isView(v) ? Array.from(v as any) : typeof v === 'function' ? undefined : k === 'hand' ? undefined : v))).digest('hex').slice(0, 10)
const med = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1].toFixed(1)
for (const [seed, size, population, culture] of [['marlow', 'city', 30000, 'western'], ['42', 'metropolis', 90000, 'western'], ['kyo', 'town', 6000, 'wa'], ['fez', 'town', 6000, 'islamic']] as any) {
  const h = generateHistory({ ...DEFAULT_SETTLEMENT, seed, size, population, culture })
  const g: number[] = [], v: number[] = []; const hs: string[] = [H([h.st.roads, h.st.buildings, h.st.trees, h.st.walls])]
  for (let i = 0; i < 14; i++) {
    const s = snapshot(h, population * (0.35 + i * 0.05))
    let t = performance.now(); const a = M.buildGroundVector(s, 'color', m); g.push(performance.now() - t)
    t = performance.now(); const b = M.buildSettlementVector(s, 'color', { labels: true }, m); v.push(performance.now() - t)
    if (i % 3 === 0) hs.push(H(a), H(b.toSVG()))
  }
  console.log(seed, culture, H(hs), 'ground', med(g), 'map', med(v), 'heap', Math.round(process.memoryUsage().heapUsed / 1e6)); console.error(hs.join(' '))
}
