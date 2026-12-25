import puppeteer from 'puppeteer-core'
const S = process.argv[2]
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--lang=zh-CN'] })
for (const [n, h] of [['world', '#/world?seed=saffron&settlements=1'], ['town', '#/settlement?seed=birch&population=3000&culture=western&river=1']] as const) {
  const p = await b.newPage(); p.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 300)))
  let dialogs = 0; let accept = true
  p.on('dialog', (d) => { dialogs++; console.log('  问', d.message().slice(0, 30)); void (accept ? d.accept() : d.dismiss()) })
  await p.setViewport({ width: 1200, height: 760 })
  await p.goto('http://localhost:5190/' + h); await wait(12000)
  const st = async (k: string) => console.log(n, k, await p.evaluate(`JSON.stringify([location.hash.slice(0, 90), [...document.querySelectorAll('.dice-pair button')].filter((e) => e.offsetParent).map((e) => e.disabled), [...document.querySelectorAll('.loading')].some((e) => e.offsetParent)])`))
  await st('初')
  await p.keyboard.press('r'); await wait(9000); await st('R')
  await p.keyboard.press('r'); await wait(200); await p.keyboard.press('r'); await wait(12000); await st('连按两次R')
  await p.keyboard.down('Shift'); await p.keyboard.press('R'); await p.keyboard.up('Shift'); await wait(9000); await st('Shift+R')
  await p.screenshot({ path: `${S}/pb/${n}-dice.png` })
  await p.evaluate(`[...document.querySelectorAll('.dice-pair button')].filter((e) => e.offsetParent)[0].click()`); await wait(9000); await st('点退回')
  await p.close()
}
await b.close()
