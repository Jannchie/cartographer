import { writeFileSync } from 'node:fs'
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
const { existsSync } = await import('node:fs')
await import('./lib/canvas')
if (process.env.REG) { const m = await import(process.env.REG); m.registerFonts() }
await import('../src/packs/all')
const { generateWorld } = await import('../src/gen/world')
const { DEFAULT_PARAMS } = await import('../src/gen/types')
const { renderAtlas } = await import('../src/render/atlas/index')
const { smoothRivers } = await import('../src/render/rivers')
const { inferAreas } = await import('../src/gen/areas')
const { buildAtlasVector } = await import('../src/render/atlas/svg/vector')
const i18n: any = await import('../src/i18n')
const [seed, styles, langs, out, extra, half] = process.argv.slice(2)
const w = generateWorld({ ...DEFAULT_PARAMS, seed })
const rivers = smoothRivers(w)
const areas = inferAreas(w)
for (const l of langs.split(',')) for (const s of styles.split(',')) {
  await i18n.setLang(l)
  const t = performance.now()
  const c = renderAtlas(w, rivers, s as any, { labels: true, areas, contours: true, graticule: true, ...(extra ? JSON.parse(extra) : {}) }, 2) as any
  const ms = performance.now() - t
  const k = half ? Number(half) : 0.5
  if (process.env.VEC) {
    const V = await buildAtlasVector(w, rivers, s as any, { labels: true, areas, contours: true, graticule: true, ...(extra ? JSON.parse(extra) : {}) } as any, createCanvas(8, 8).getContext('2d') as any, 2)
    const [zx, zy, zk] = (process.env.CROP ?? '0,0,' + k).split(',').map(Number)
    const v = createCanvas(Math.round(c.width * k), Math.round(c.height * k))
    V.render(v.getContext('2d') as any, zk, -zx * zk, -zy * zk)
    writeFileSync(`${out}/${seed}-${s}-${l}-vec.jpg`, v.toBuffer('image/jpeg', 88))
    continue
  }
  const o = createCanvas(Math.round(c.width * k), Math.round(c.height * k))
  o.getContext('2d').drawImage(c, 0, 0, o.width, o.height)
  writeFileSync(`${out}/${seed}-${s}-${l}.jpg`, o.toBuffer('image/jpeg', 88))
  console.log(s, l, ms.toFixed(0), 'ms', o.width, o.height)
}
