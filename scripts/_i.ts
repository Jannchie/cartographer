import puppeteer from 'puppeteer-core'
const S = process.argv[2]
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
for (const [n, h, i] of [['world', '#/world?seed=saffron&settlements=1', 1], ['town', '#/settlement?seed=birch&population=3000&culture=western', 2]] as const) {
  const p = await b.newPage(); p.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 200)))
  await p.setViewport({ width: 1000, height: 640 })
  await p.goto('http://localhost:5190/' + h); await wait(11000)
  await p.evaluate(`[...document.querySelectorAll('.stage .view-tabs button')].filter((e) => e.offsetParent)[${i}].click()`); await wait(12000)
  const st = async (k: string) => { await wait(500); console.log(n, k, await p.evaluate(`JSON.stringify([...document.querySelectorAll('.probe')].filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return [e.className, Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] }))`)) }
  await p.mouse.move(600, 300); await st('远处')
  await p.mouse.move(740, 400); await st('移到卡下'); await p.screenshot({ path: `${S}/pb/${n}.png` })
  await p.mouse.move(735, 405); await st('仍在卡下')
  await p.mouse.move(520, 330); await st('移到左边')
  await p.mouse.down(); await p.mouse.move(560, 340, { steps: 5 }); await st('拖动中'); await p.mouse.up(); await p.mouse.move(480, 400); await st('松手')
  await p.close()
}
await b.close()
