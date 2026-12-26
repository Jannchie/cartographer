import puppeteer from 'puppeteer-core'
const S = process.argv[2]
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
for (const [name, hash, i] of [['town', '#/settlement?seed=birch&population=3000&culture=western', 2], ['world', '#/world?seed=saffron&settlements=1', 1]] as const) {
  const p = await b.newPage()
  p.on('pageerror', (e) => console.log('PAGEERR', String(e).slice(0, 300)))
  await p.setViewport({ width: 1000, height: 640 })
  if (process.argv[3]) await p.evaluateOnNewDocument(`(() => { const P = WebGL2RenderingContext.prototype, g = P.getParameter, x = P.getExtension; P.getParameter = function (k) { return k === 37446 ? 'Weak GPU' : g.call(this, k) }; P.getExtension = function (n) { return /timer/.test(n) ? null : x.call(this, n) } })()`)
  await p.goto('http://localhost:5190/' + hash)
  await wait(12000)
  await p.evaluate(`window.__f = []; (() => { let l = performance.now(); const t = () => { const n = performance.now(); window.__f.push([n, n - l]); l = n; requestAnimationFrame(t) }; t() })()`)
  await p.evaluate(`[...document.querySelectorAll('.stage .view-tabs button')].filter((e) => e.offsetParent)[${i}].click()`)
  const t0 = Date.now()
  for (let k = 0; k < 60; k++) {
    await wait(1500)
    const r = await p.evaluate(`[...document.querySelectorAll('.loading')].map((e) => [e.offsetParent !== null, e.className, e.innerText.replace(/\\n/g, ' ')].join('|')).join(' ; ')`)
    if (k % 5 === 0 || !r) console.log(name, Date.now() - t0, r || '无', await p.evaluate(`JSON.stringify({ ready: window.__town?.ready, det: window.__town?.detailed, warming: window.__scene?.warming })`))
    if (!String(r).includes('true|')) break
  }
  console.log(name, '出图', Date.now() - t0, 'ms')
  for (let k = 0; k < 4; k++) {
    await p.evaluate('window.__f.length = 0')
    await p.mouse.move(700, 300); await p.mouse.down(); for (let j = 0; j < 15; j++) { await p.mouse.move(700 - j * 6, 300); await wait(150) } await p.mouse.up()
    console.log(name, '转动第', k + 1, '次 中位帧', await p.evaluate(`(() => { const a = window.__f.map((x) => x[1]).sort((x, y) => x - y); return Math.round(a[a.length >> 1]) + ' ms 共 ' + a.length })()`), await p.evaluate(`(() => { const T = window.__town?.hist ? window.__town : window.__scene; return JSON.stringify({ q: T.opts.quality, scale: T.motionScale }) })()`))
  }
  for (const s of [3, 6, 12]) { await wait(s * 1000); console.log(name, '停下', s, await p.evaluate(`(() => { const T = window.__town?.hist ? window.__town : window.__scene; return JSON.stringify({ samples: T.post.samples, q: T.opts.quality }) })()`)) }
  await p.screenshot({ path: `${S}/${name}.png` })
  await p.close()
}
await b.close()
