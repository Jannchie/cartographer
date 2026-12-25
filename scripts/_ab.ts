const R = process.argv[2]
await import(`file:///${R}/src/packs/all.ts`)
const { generateWorld } = await import(`file:///${R}/src/gen/world.ts`)
const { DEFAULT_PARAMS } = await import(`file:///${R}/src/gen/types.ts`)
const o: number[] = []
for (let k = 0; k < 4; k++) { const t = performance.now(); generateWorld({ ...DEFAULT_PARAMS, seed: 'aurelia', width: 512, height: 320 }); o.push(Math.round(performance.now() - t)) }
console.log(R.slice(-12), o.join(' '))
