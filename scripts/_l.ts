import puppeteer from 'puppeteer-core'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
const p = await b.newPage(); p.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 300)))
let accept = false
p.on('dialog', (d) => { console.log('  问', d.message().slice(0, 40), accept ? '确定' : '取消'); void (accept ? d.accept() : d.dismiss()) })
await p.setViewport({ width: 1200, height: 760 })
await p.goto('http://localhost:5190/#/world?seed=saffron&settlements=1'); await wait(12000)
const st = async (k: string) => console.log(k, await p.evaluate(`JSON.stringify([location.hash, [...document.querySelectorAll('.dice-pair button')].filter((e) => e.offsetParent).map((e) => e.disabled), window.__m.ws.params.settlements, window.__m.getWorld()?.labels.length, window.__m.getWorld()?.elevation.reduce((a, c) => a + c, 0).toFixed(3)])`))
await p.evaluate(`(async () => { const u = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /ui\\/world\\/world\\.ts/.test(n)); window.__m = await import(u) })()`)
await st('初')
// 进编辑，用抬升画笔画一笔
await p.evaluate(`[...document.querySelectorAll('.stage .view-tabs button')].filter((e) => e.offsetParent)[3].click()`); await wait(2500)
await p.evaluate(`window.__m.setTool('raise')`); await wait(500)
await p.mouse.move(700, 350); await p.mouse.down(); await p.mouse.move(800, 380, { steps: 12 }); await p.mouse.up(); await wait(9000)
await st('画过一笔')
await p.keyboard.press('r'); await wait(3000); await st('R 取消')
accept = true
await p.keyboard.press('r'); await wait(9000); await st('R 确定')
await p.evaluate('window.__m.rollBack()'); await wait(9000); await st('退回')
await b.close()
