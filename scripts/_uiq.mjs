import { createRequire } from 'node:module'
const puppeteer = createRequire('E:/code/cartographer/package.json')('puppeteer-core')
const { createServer } = await import('file:///E:/code/cartographer/node_modules/vite/dist/node/index.js')
const S = `${process.env.TEMP}/uip`
const server = await createServer({ root: 'E:/code/cartographer', server: { port: 5201 }, logLevel: 'error' })
await server.listen()
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], defaultViewport: { width: 1400, height: 900 } })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const p = await b.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => m.type() === 'error' && errs.push(m.text())); p.on('dialog', (d) => d.accept())
await p.goto(`${server.resolvedUrls.local[0]}#/world?seed=aurelia&lang=zh`)
await p.evaluate(async () => { window.W = await import('/src/ui/world/world.ts'); window.I = await import('/src/i18n.ts') })
const idle = async (l) => { const t = Date.now(); while ((await p.evaluate(() => W.ws.busy || W.ws.loading.show)) && Date.now() - t < 120000) await wait(50); await wait(1500); console.log(l, ((Date.now() - t) / 1000).toFixed(1)) }
await wait(1000); await idle('first')
await p.evaluate(() => I.setLang('zh')); await wait(300); await idle('zh')
for (const s of ['teyvat', 'yutu', 'fantasy']) { await p.evaluate((s) => W.setAtlasStyle(s), s); await wait(300); await idle(s); await p.screenshot({ path: `${S}/zh-${s}.png` }) }
await p.evaluate(() => { W.ws.params.earthReal = true; W.ws.params.earth = true; W.generate() }); await wait(300); await idle('earth')
console.log(await p.evaluate(() => JSON.stringify([W.getWorld().W, W.getWorld().H, W.getWorld().params.earthReal])))
await p.screenshot({ path: `${S}/zh-earth.png` })
await p.evaluate(() => W.setMode('3d')); await wait(300); await idle('earth3d'); await p.screenshot({ path: `${S}/zh-earth3d.png` })
console.log('errors', errs); await b.close(); await server.close()
