import puppeteer from 'puppeteer-core'
import { writeFileSync } from 'node:fs'
const S = process.argv[2]
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
const FR = `(() => { window.__f = []; let l = performance.now(); const t = () => { const n = performance.now(); window.__f.push(n - l); l = n; requestAnimationFrame(t) }; t() })()`
async function meas(p: any, name: string, act: () => Promise<unknown>, after = 3000) {
  await p.evaluate('window.__f.length = 0')
  await act()
  await wait(after)
  const f = (await p.evaluate('window.__f')) as number[]
  const long = f.filter((x) => x > 50)
  console.log(name.padEnd(26), '最长帧', Math.max(...f).toFixed(0).padStart(5), 'ms  超 50ms', String(long.length).padStart(3), '次 共', long.reduce((a, c) => a + c, 0).toFixed(0), 'ms')
}
async function open(hash: string, i: number) {
  const p = await b.newPage()
  p.on('pageerror', (e) => console.log('PAGEERR', String(e).slice(0, 300)))
  await p.setViewport({ width: 1440, height: 900 })
  await p.goto('http://localhost:5190/' + hash)
  await wait(11000)
  await p.evaluate(FR)
  await p.evaluate(`[...document.querySelectorAll('.stage .view-tabs button')].filter((e) => e.offsetParent)[${i}].click()`)
  await wait(14000)
  return p
}
const drag = async (p: any, x0: number, y0: number, x1: number, y1: number, n = 40) => { await p.mouse.move(x0, y0); await p.mouse.down(); for (let k = 1; k <= n; k++) { await p.mouse.move(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n); await wait(16) } await p.mouse.up() }
const p = await open('#/settlement?seed=aldmoor&population=20000&culture=western', 2)
await p.screenshot({ path: S + '/tl.png' })
const cdp = await p.createCDPSession(); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 300 }); await cdp.send('Profiler.start')
await meas(p, '拖回', () => drag(p, 1217, 843, 700, 843, 60))
console.log('人口', await p.evaluate(`window.__town.u.uPop.value`), '地面重画', await p.evaluate(`window.__town.paint.cost`))
await meas(p, '拖去', () => drag(p, 700, 843, 1217, 843, 60))
await meas(p, '播放', async () => { await p.mouse.click(376, 843); await wait(6000) })
writeFileSync(S + '/a3.cpuprofile', JSON.stringify((await cdp.send('Profiler.stop')).profile))
await wait(1500); console.log('停下后贴图宽', await p.evaluate('window.__town.ground.base.width')); await b.close()
