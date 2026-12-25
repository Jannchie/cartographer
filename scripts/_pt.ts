import '../src/packs/all'
import { generateWorld } from '../src/gen/world'
import { DEFAULT_PARAMS } from '../src/gen/types'
import { physicalTexturePixels, textureRows, textureSource, textureSourceRows } from '../src/render/texturePixels'
const w = generateWorld({ ...DEFAULT_PARAMS, seed: 'aurelia' })
for (let k = 0; k < 6; k++) { const t = performance.now(); physicalTexturePixels(w, 2); const a = performance.now() - t; const u = performance.now(); textureRows(textureSource(w, ...textureSourceRows(w.W, w.H, 2, 0, 256)), 2, 0, 256); console.log(a | 0, (performance.now() - u) | 0) }
