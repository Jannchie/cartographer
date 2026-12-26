import puppeteer from 'puppeteer-core'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
const p = await b.newPage(); p.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 200)))
await p.setViewport({ width: 1200, height: 700 })
await p.goto('http://localhost:5190/#/world?seed=saffron&settlements=1'); await wait(11000)
await p.evaluate(`[...document.querySelectorAll('.stage .view-tabs button')].filter((e) => e.offsetParent)[1].click()`); await wait(12000)
console.log(await p.evaluate(`(() => { const s = window.__scene, e = s.world.elevation, W = s.world.W, H = s.world.H; const a = []; const r = s.relief; let big = 0
 const sk = s.group.children.filter((c) => c.userData.skirt); 
 // 地表网格沿边高度与剖面顶边之差
 const f = (x, y) => [e[y * W + x], r[y * W + x]]
 for (let y = 0; y < H; y++) { const [p1, p2] = f(0, y); if (Math.abs(p1 - p2) > 0.02) big++; if (y > 2 && (e[y * W] < 0) !== (e[(y - 1) * W] < 0)) a.push([y, e[(y - 1) * W], e[y * W], r[(y - 1) * W], r[y * W]].map((v) => +v.toFixed(3))) }
 return JSON.stringify({ W, H, vs: s.vScale, big, a, sk: sk.length }) })()`))
await b.close()
