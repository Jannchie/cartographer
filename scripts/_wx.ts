import '../src/packs/all'
import { createHash } from 'node:crypto'
const { generateWorld } = await import('../src/gen/world')
const { DEFAULT_PARAMS } = await import('../src/gen/types')
const { physicalTexturePixels } = await import('../src/render/texturePixels')
const w: any = generateWorld({ ...DEFAULT_PARAMS, seed: 'azure' })
const h = createHash('sha1'); for (const k of Object.keys(w).sort()) if (ArrayBuffer.isView(w[k])) h.update(Buffer.from((w[k] as any).buffer))
console.log('world', h.digest('hex')); const p = physicalTexturePixels(w, 2)
console.log('tex', createHash('sha1').update(p.color).update(p.roughness).digest('hex'))
