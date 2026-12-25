import './lib/canvas'
import '../src/packs/all'
const { generateWorld } = await import('../src/gen/world')
const { DEFAULT_PARAMS } = await import('../src/gen/types')
const { smoothRivers } = await import('../src/render/rivers')
const { buildAtlasVector } = await import('../src/render/atlas/svg/vector')
const { inferAreas } = await import('../src/gen/areas')
const i18n: any = await import('../src/i18n')
const { createCanvas } = await import('@napi-rs/canvas')
const labels: any = await import('../src/render/atlas/labels')
const all = labels.LabelLayer.prototype.all
let t = 0
labels.LabelLayer.prototype.all = function () { const a = performance.now(); all.call(this); t = performance.now() - a }
const w = generateWorld({ ...DEFAULT_PARAMS, seed: 'aurelia' })
const areas = inferAreas(w)
for (const l of ['zh', 'en']) for (const political of [undefined, 'realms'] as any[]) for (let k = 0; k < 2; k++) {
  await i18n.setLang(l)
  await buildAtlasVector(w, smoothRivers(w), 'physical', { labels: true, areas, political } as any, createCanvas(8, 8).getContext('2d') as any, 2)
  console.log(l, political, t.toFixed(0))
}
