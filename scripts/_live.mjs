import { chromium } from 'playwright'
const b = await chromium.launch(); const p = await b.newPage(); const errs = []
p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (r) => r.status() >= 400 && errs.push(r.status() + ' ' + r.url()))
await p.goto('https://jannchie.github.io/cartographer/'); await p.waitForTimeout(8000)
console.log(await p.title(), JSON.stringify((await p.innerText('body')).slice(0, 200)), 'errors', errs); await b.close()
