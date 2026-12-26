import puppeteer from 'puppeteer-core'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const OUT = process.argv[2]
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
for (const [name, w, h, hash] of [['world', 1440, 900, '#/world?seed=saffron&settlements=1'], ['town', 1440, 900, '#/settlement?seed=birch&population=6000&culture=western'], ['narrow', 820, 1100, '#/settlement?seed=birch&population=6000&culture=western']] as const) {
  const p = await b.newPage()
  p.on('pageerror', (e) => console.log(name, 'PAGEERR', String(e).slice(0, 300)))
  p.on('console', (m) => m.type() === 'error' && console.log(name, 'ERR', m.text().slice(0, 200)))
  await p.setViewport({ width: w, height: h })
  await p.goto('http://localhost:5190/' + hash)
  await wait(9000)
  await p.screenshot({ path: `${OUT}/${name}-1.png` })
  // 各控件：没有名字的、太小的、超出窗口的、被别的东西盖住的
  const audit = `(() => { const out = []; for (const e of document.querySelectorAll('button,input,select,a[href],[role=button],[role=slider]')) { if (!e.offsetParent) continue; const r = e.getBoundingClientRect(); if (!r.width) continue; const n = (e.getAttribute('aria-label') || e.title || e.innerText || e.labels?.[0]?.innerText || '').trim().slice(0, 20); const c = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); const w = []; if (!n) w.push('无名'); if (r.width < 22 || r.height < 22) w.push('小' + r.width.toFixed(0) + 'x' + r.height.toFixed(0)); if (r.right > innerWidth + 1 || r.left < -1) w.push('出界'); if (r.top >= 0 && r.bottom <= innerHeight && c && !e.contains(c) && !c.contains(e) && !e.labels?.[0]?.contains(c)) w.push('被盖:' + c.className); if (w.length) out.push(e.tagName + ' ' + (n || e.className) + ' ' + w.join(' ')) } return out })()`
  console.log(name, 'plan', await p.evaluate(audit))
  if (name !== 'world') {
    await p.evaluate(`[...document.querySelectorAll('.stage .view-tabs button')].filter((e) => e.offsetParent)[2].click()`)
    await wait(6000)
    await p.screenshot({ path: `${OUT}/${name}-2.png` })
    console.log(name, '3d', await p.evaluate(audit))
    await p.mouse.move(w * 0.6, h * 0.5)
    await p.mouse.wheel({ deltaY: -1500 })
    await wait(2500)
    await p.mouse.click(w * 0.6, h * 0.5)
    await wait(1500)
    await p.screenshot({ path: `${OUT}/${name}-3.png` })
  }
  await p.close()
}
await b.close()
