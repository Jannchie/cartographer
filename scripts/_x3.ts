import puppeteer from 'puppeteer-core'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
for (const run of ['冷', '热']) {
  const p = await b.newPage()
  await p.setViewport({ width: 1440, height: 900 })
  await p.evaluateOnNewDocument(`{ const P = WebGL2RenderingContext.prototype; const L = (window.__log = []); for (const k of ['linkProgram', 'getProgramInfoLog', 'getProgramParameter', 'readPixels', 'getUniformLocation', 'drawElements', 'drawElementsInstanced', 'drawArrays']) { const f = P[k]; P[k] = function (...a) { const t = performance.now(); const r = f.apply(this, a); const d = performance.now() - t; if (d > 60) L.push([k, Math.round(t), Math.round(d)]); return r } } }`)
  await p.goto('http://localhost:5190/#/world?seed=saffron&settlements=1')
  await wait(11000)
  const t = await p.evaluate(`(() => { window.__log.length = 0; console.assert(window.__scene); window.__scene.prepare = async () => {}; const t0 = window.__t0 = performance.now(); window.__f = []; let last = t0; const tick = () => { const n = performance.now(); if (n - last > 120) window.__f.push([Math.round(last - t0), Math.round(n - last)]); last = n; if (n - t0 < 30000) requestAnimationFrame(tick) }; tick(); [...document.querySelectorAll('.stage .view-tabs button')].filter((e) => e.offsetParent)[1].click(); return t0 })()`)
  const at: Record<string, number> = {}
  const s = Date.now()
  while (Date.now() - s < 28000) {
    const v = (await p.evaluate(`[!!document.querySelector('.loading'), (window.__scene?.renderer ?? window.__scene3d?.renderer)?.info?.render?.triangles ?? -1]`)) as [boolean, number]
    if (v[0]) at.加载层 = Date.now() - s
    if (v[1] > 1000 && !at.出图) at.出图 = Date.now() - s
    if (Date.now() - s > 16000) break
    await wait(50)
  }
  await p.screenshot({ path: `${process.env.TEMP}/wx.png` })
  console.log(run, at, '卡顿', JSON.stringify(await p.evaluate('window.__f')), 'GL', JSON.stringify(((await p.evaluate('window.__log')) as number[][]).map((x) => [x[0], Math.round(x[1] - (t as number)), x[2]])))
  await p.close()
}
await b.close()
