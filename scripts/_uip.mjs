import { createRequire } from 'node:module'
const puppeteer = createRequire('E:/code/cartographer/package.json')('puppeteer-core')
const { createServer } = await import('file:///E:/code/cartographer/node_modules/vite/dist/node/index.js')
const S = `${process.env.TEMP}/uip`
const server = await createServer({ root: 'E:/code/cartographer', server: { port: 5199 }, logLevel: 'error' })
await server.listen()
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], defaultViewport: { width: 1400, height: 900 } })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const p = await b.newPage()
const errs = []
p.on('pageerror', (e) => errs.push(String(e)))
p.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
p.on('dialog', (d) => d.accept())
await p.evaluateOnNewDocument(() => { window.msgs = []; const o = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m, t) { if (!this.__t) { this.__t = 1; this.addEventListener('message', (e) => { const d = e.data; if (d?.type === 'done' || d?.type === 'areas') window.msgs.push([d.type, d.id, d.version, d.patch && Object.entries(d.patch.fields).map(([k, f]) => k + ':' + f.r0 + '+' + f.data.length).join(' '), d.tex ? 'tex' : d.texRows ? 'rows' + d.texRows.py0 + '+' + d.texRows.color.length / 8192 : '-', d.areas === undefined ? undefined : d.areas && d.areas.length, Math.round(performance.now())]) }) } if (m?.params) window.msgs.push(['req', m.id, m.have, Math.round(performance.now())]); return o.call(this, m, t) } })
await p.goto(`${server.resolvedUrls.local[0]}#/world?seed=aurelia`)
await p.evaluate(async () => { window.W = await import('/src/ui/world/world.ts') })
const idle = async (l) => { const t = Date.now(); while ((await p.evaluate(() => W.ws.busy || W.ws.loading.show)) && Date.now() - t < 90000) await wait(50); console.log(l, ((Date.now() - t) / 1000).toFixed(1), JSON.stringify(await p.evaluate(() => msgs.splice(0)))) }
await wait(1000); await idle('first')
await p.evaluate(() => { W.setTab('nature'); W.setMode('edit') }); await wait(800)
await p.screenshot({ path: S + '/edit0.png' })
const T = await p.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length).map((b) => (b.innerText || b.title || b.ariaLabel).trim().replace(/\n/g, ' ')).join(' / '))
console.log(T)
const click = (re) => p.evaluate((re) => { const x = [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length).find((b) => new RegExp(re).test(b.innerText + '|' + b.title)); x?.click(); return x?.innerText || x?.title }, re)
console.log(await click(process.argv[2] || '湿润|降水|多雨|气候')); await wait(200)
const stroke = async (x) => { await p.mouse.move(x, 450); await p.mouse.down(); for (let k = 0; k < 12; k++) await p.mouse.move(x + k * 5, 450 + k); await p.mouse.up() }
await stroke(600); await wait(700); await idle('stroke')
await stroke(650); await wait(120); await stroke(750); await wait(900); await idle('two strokes'); await wait(1500)
console.log(JSON.stringify(await p.evaluate(() => msgs.splice(0))))
await p.evaluate(() => { W.setTab('human') }); await wait(300); await click('人文レイヤーを追加'); await wait(300); await idle('human'); await p.evaluate(() => { W.setTab('nature'); W.setMode('edit') }); await wait(600); await click('湿潤'); await wait(200); await stroke(560); await wait(900); await idle('stroke with politics'); await p.screenshot({ path: S + '/human.png' })
// 与整张重算比较
console.log('check', JSON.stringify(await p.evaluate(async () => {
  const { physicalTexturePixels } = await import('/src/render/texturePixels.ts'); const { textureCanvases } = await import('/src/render/texture.ts'); const { smoothRivers } = await import('/src/render/rivers.ts')
  const w = W.getWorld(); const full = textureCanvases(w, smoothRivers(w), physicalTexturePixels(w, 2), 2).color
  W.setMode('3d'); while (W.ws.loading.show) await new Promise((r) => setTimeout(r, 100)); await new Promise((r) => setTimeout(r, 1500))
  let img; window.__scene.scene?.traverse?.((o) => { for (const m of [o.material].flat()) if (m?.map?.image?.width === full.width) img = m.map.image }); const have = img
  if (!have) return 'no canvas ' + Object.keys(window.__scene)
  const d = (c) => c.getContext('2d').getImageData(0, 0, full.width, full.height).data; const x = d(full), y = d(have); let n = 0; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) n++
  return { n, of: x.length, len: [w.elevation.length, w.political?.county.length] }
})))
await p.screenshot({ path: S + '/3d.png' })
await p.evaluate(() => { W.ws.atlasStyle = 'nautical'; W.setMode('2d') }); await wait(500); await idle('nautical')
await p.evaluate(() => W.setTab('look')); await wait(500); await p.screenshot({ path: S + '/naut0.png' })
console.log('toggle', await click('晕滃|Hachure|ケバ')); await wait(500); await idle('hachures'); await wait(1500); await p.screenshot({ path: S + '/naut1.png' })
await p.evaluate(() => W.setMode('areas')); await wait(1500); console.log('areas', await p.evaluate(() => W.ws.areas.length)); await p.screenshot({ path: S + '/areas.png' })
console.log('errors', errs)
await b.close(); await server.close()
