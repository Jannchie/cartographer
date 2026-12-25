import '../src/packs/all'
const { generateWorld } = await import('../src/gen/world')
const { DEFAULT_PARAMS } = await import('../src/gen/types')
const { physicalTexturePixels, textureRows, textureSource, textureSourceRows } = await import('../src/render/texturePixels')
const { maskedBlur, ecotoneRadius } = await import('../src/render/atlas/fields')
const { inferAreas } = await import('../src/gen/areas')
const { createHash } = await import('node:crypto')
for (const [seed, width, height] of [['aurelia', DEFAULT_PARAMS.width, DEFAULT_PARAMS.height], ['orion', 1536, 960]] as any[]) {
  const w = generateWorld({ ...DEFAULT_PARAMS, seed, width, height })
  let t = performance.now()
  const p = physicalTexturePixels(w, 2)
  const a = performance.now() - t
  t = performance.now(); const p2 = physicalTexturePixels(w, 2); const b = performance.now() - t
  const ch = [0, 1, 2].map(() => new Float32Array(w.W * w.H)); const m = new Float32Array(w.W * w.H).fill(1)
  t = performance.now(); maskedBlur(ch, m, w.W, w.H, ecotoneRadius(w.W)); maskedBlur(ch, m, w.W, w.H, ecotoneRadius(w.W)); const c = performance.now() - t
  t = performance.now(); inferAreas(w); const d = performance.now() - t
  { const {W,H}=w; let bad=0; for (const [a0,b0] of [[0,97],[97,400],[400,401],[401,H*2-3],[H*2-3,H*2]]) { const q=textureRows(textureSource(w,...textureSourceRows(W,H,2,a0,b0)),2,a0,b0); for(let i=0;i<q.color.length;i++) if(q.color[i]!==p.color[a0*W*8+i]||q.roughness[i]!==p.roughness[a0*W*8+i]) bad++ } console.log('band diffs',bad)
    const { writeFileSync, readFileSync, existsSync } = await import('node:fs'); const f=process.env.TEMP+'/'+seed+'.tex'; void f
    const o=(await import('file:///'+process.env.OLD+'/src/render/texture.ts')).physicalTexturePixels(w,2); let n=0,mx=0; for(let i=0;i<o.color.length;i++){const e=Math.abs(o.color[i]-p.color[i]); if(e){n++;mx=Math.max(mx,e)}} console.log('vs main',n,'of',o.color.length,'max',mx) }
  console.log(seed, w.W, w.H, a | 0, b | 0, 'blur', c | 0, 'areas', d | 0, createHash('sha1').update(p.color).update(p.roughness).digest('hex'))
}
