/**
 * 世界沙盘截图：用本机的 Chrome（GPU 渲染）打开应用本身，收起界面，按机位逐张截图。
 *
 *   pnpm tsx scripts/world3d.ts <输出目录> [世界参数 key=value ...] [--view=机位 ...] [--times=8,14.5,22] [--size=1600x1000] [--opt=clouds:false ...]
 *
 * 世界参数同世界模块的地址参数（seed、width、settlements=1、landRatio …）。
 * 机位：预设 overview / north / east / south / west / top / low / peak / peaklow / coast / river / plain / corner / city / cap#i，
 * 或 x,z,dist,azimuth,pitch[:名字]（场景单位，沙盘宽 100；azimuth 0 为从南向北看，pitch 90 为正俯视）。
 * --opt 覆盖三维选项（View3DOptions）：布尔、数字按值解析。--eval=<脚本> 在截图前于页面里执行（window.__scene 为场景）。
 * --ui 保留界面。--perf 另外实测每个机位转动中各渲染阶段的 GPU 耗时，以及平移、缩放中整帧的 GPU 耗时（均值 / 95 分位 / 最大：
 * 转动不换视点，平移与缩放才会触发近处阴影的重拟合、重画）。
 */
import { existsSync, mkdirSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'

const args = process.argv.slice(2)
const flags = args.filter((a) => a.startsWith('--'))
const rest = args.filter((a) => !a.startsWith('--'))
const flag = (k: string) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const OUT = rest[0]
if (!OUT) throw new Error('用法：tsx scripts/world3d.ts <输出目录> [key=value ...] [--view=…]')
const query = new URLSearchParams(rest.slice(1).join('&'))
if (!query.has('seed')) query.set('seed', 'aurelia')
const [VW, VH] = (flag('size') ?? '1600x1000').split('x').map(Number)
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync)
if (!CHROME) throw new Error('找不到 Chrome')

const server = await createServer({ server: { port: Number(flag('port') ?? 5192), strictPort: false }, logLevel: 'error' })
await server.listen()
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', `--window-size=${VW},${VH}`],
  defaultViewport: { width: VW, height: VH, deviceScaleFactor: 1 },
  protocolTimeout: 600_000,
})
let code = 0
try {
  const page = await browser.newPage()
  page.on('console', (m) => m.type() === 'error' && console.error('[page error]', m.text()))
  page.on('pageerror', (e) => console.error('[page error]', e))
  await page.evaluateOnNewDocument(() => localStorage.setItem('lang', 'zh'))
  await page.goto(`${server.resolvedUrls!.local[0]}#/world?${query}`, { waitUntil: 'load' })
  // 世界模块默认停在纸图：切到沙盘，场景这时才装入世界
  await page.waitForSelector('.view-tabs button:nth-child(2)')
  await page.waitForFunction("!document.querySelector('.stage .loading')", { timeout: 120_000, polling: 300 })
  await new Promise((r) => setTimeout(r, 500))
  await page.waitForFunction("!document.querySelector('.stage .loading')", { timeout: 120_000, polling: 300 })
  await page.evaluate("document.querySelector('.stage .view-tabs button:nth-child(2)').click()")
  await page.waitForFunction('window.__scene?.world', { timeout: 120_000, polling: 300 })
  await page.evaluate('window.__scene.warm')
  if (!flags.includes('--ui'))
    await page.addStyleTag({ content: '.stage{position:fixed!important;inset:0!important;z-index:9999;width:100vw!important;height:100vh!important}.stage>:not(.view),.tour-fade{display:none!important}' })
  for (const o of flags.filter((a) => a.startsWith('--opt='))) {
    const [k, v] = o.slice(6).split(':')
    await page.evaluate((k, v) => (window as any).__scene.setOptions({ [k]: v === 'true' ? true : v === 'false' ? false : Number(v) }), k, v)
  }
  for (const e of flags.filter((a) => a.startsWith('--eval='))) await page.evaluate(e.slice(7))
  // 预设机位要用的地点：最高峰、最大的河口、海岸、都城
  // tsx 给具名的箭头函数包一层 __name，页面里没有这个辅助函数
  await page.evaluate('window.__name = (f) => f')
  const spots = (await page.evaluate(() => {
    const s = (window as any).__scene
    const w = s.world
    const at = (i: number) => [((i % w.W) / (w.W - 1) - 0.5) * 100, (Math.floor(i / w.W) / (w.H - 1) - 0.5) * s.SZ]
    const best = (f: (i: number, x: number, y: number) => number) => {
      let b = -Infinity
      let k = 0
      for (let y = (w.H * 0.12) | 0; y < w.H * 0.88; y += 2)
        for (let x = (w.W * 0.12) | 0; x < w.W * 0.88; x += 2) {
          const v = f(y * w.W + x, x, y)
          if (v > b) [b, k] = [v, y * w.W + x]
        }
      return at(k)
    }
    const e = w.elevation
    const caps = w.labels.filter((l: any) => l.kind === 'capital').map((l: any) => [(l.x / (w.W - 1) - 0.5) * 100, (l.y / (w.H - 1) - 0.5) * s.SZ])
    const cap = w.labels.find((l: any) => l.kind === 'capital') ?? w.labels.find((l: any) => l.kind === 'city')
    const step = 8
    return {
      peak: best((i) => e[i]),
      river: best((i) => (e[i] > 0.02 ? w.flow[i] : -1)),
      plain: best((i) => (e[i] > 0 && e[i] < 0.12 && e[i + step] > 0 && e[i - step] > 0 && e[i + step * w.W] > 0 && e[i - step * w.W] > 0 ? 1 - e[i] : -1)),
      coast: best((i, x, y) => {
        let land = 0
        for (let dy = -24; dy <= 24; dy += 6) for (let dx = -24; dx <= 24; dx += 6) land += e[Math.min(w.H - 1, Math.max(0, y + dy)) * w.W + Math.min(w.W - 1, Math.max(0, x + dx))] > 0 ? 1 : 0
        return -Math.abs(land - 40) + e[i] * 4
      }),
      city: cap ? [(cap.x / (w.W - 1) - 0.5) * 100, (cap.y / (w.H - 1) - 0.5) * s.SZ] : [0, 0],
      caps,
      half: s.SZ / 2,
    }
  })) as Record<'peak' | 'river' | 'plain' | 'coast' | 'city', number[]> & { half: number; caps: number[][] }
  type V = [number, number, number, number, number]
  const at = (p: number[], d: number, a: number, e: number): V => [p[0], p[1], d, a, e]
  const O = [0, 0]
  const PRESET: Record<string, V> = {
    overview: at(O, 105, 20, 42),
    north: at(O, 85, 180, 18),
    east: at(O, 85, 90, 18),
    south: at(O, 85, 0, 18),
    west: at(O, 85, 270, 18),
    top: at(O, 105, 0, 89),
    low: at(O, 80, 335, 7),
    peak: at(spots.peak, 16, 30, 24),
    peaklow: at(spots.peak, 9, 140, 9),
    coast: at(spots.coast, 14, 200, 28),
    river: at(spots.river, 10, 40, 32),
    plain: at(spots.plain, 5, 0, 20),
    corner: at([48, spots.half - 2], 26, 38, 14),
    city: at(spots.city, 8, 330, 26),
  }
  const wanted = flags.filter((a) => a.startsWith('--view=')).map((a) => a.slice(7))
  mkdirSync(OUT, { recursive: true })
  for (const time of (flag('times') ?? '14.5').split(',').map(Number)) {
    await page.evaluate((h) => (window as any).__scene.setTimeOfDay(h), time)
    for (const name of wanted.length ? wanted : Object.keys(PRESET)) {
      const [nums, label] = name.split(':')
      // cap#i：第 i 座都城的近景
      const v = (name.startsWith('cap#') ? at(spots.caps[Number(name.slice(4))] ?? O, 3.4, 330, 30) : PRESET[name]) ?? (nums.split(',').map(Number) as V)
      if (v.length !== 5 || !v.every(Number.isFinite)) throw new Error(`机位不对：${name}`)
      await page.evaluate(([x, z, d, a, e]) => {
        const s = (window as any).__scene
        const y = Math.max(0, s.heightAt(x, z))
        const [ar, er] = [(a * Math.PI) / 180, (e * Math.PI) / 180]
        s.controls.enableDamping = false
        s.controls.target.set(x, y, z)
        s.camera.position.set(x + d * Math.cos(er) * Math.sin(ar), y + d * Math.sin(er), z + d * Math.cos(er) * Math.cos(ar))
        s.controls.update()
      }, v)
      await new Promise((r) => setTimeout(r, 2600))
      const file = `${OUT}/${query.get('seed')}-${(label ?? name).replace('#', '')}${flag('times') ? `-t${time}` : ''}.png`
      await page.screenshot({ path: file as `${string}.png` })
      console.log(file)
      if (flags.includes('--perf')) {
        const ms = await page.evaluate(async () => {
          const s = (window as any).__scene
          s.timer.detail = true
          s.timer.ms.clear()
          s.motion.value = 1
          s.adaptScale = () => {}
          for (let i = 0; i < 90; i++) {
            const p = s.camera.position.clone().sub(s.controls.target).applyAxisAngle(s.camera.up, 0.004)
            s.camera.position.copy(p.add(s.controls.target))
            s.lastInteract = performance.now()
            await new Promise((r) => requestAnimationFrame(r))
          }
          await new Promise((r) => setTimeout(r, 200))
          s.timer.detail = false
          return [...s.timer.ms] as [string, number][]
        })
        console.log(`    ${ms.map(([k, x]) => `${k} ${x.toFixed(2)}`).join(' · ')}`)
        // 平移（每帧挪视距的 1.2%，共 120 帧）与缩放（先推近到 0.4 倍再拉回）：逐帧记整帧的 GPU 耗时
        const moving = (await page.evaluate(async () => {
          const s = (window as any).__scene
          const frames: number[] = []
          const old = s.timer.onFrame
          s.timer.onFrame = (ms: number) => frames.push(ms)
          const run = async (n: number, step: (i: number) => void) => {
            frames.length = 0
            for (let i = 0; i < n; i++) {
              step(i)
              s.controls.update()
              s.lastInteract = performance.now()
              await new Promise((r) => requestAnimationFrame(r))
            }
            await new Promise((r) => setTimeout(r, 200))
            const a = [...frames].sort((x, y) => x - y)
            return [a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), a[Math.floor(a.length * 0.95)] ?? 0, a[a.length - 1] ?? 0]
          }
          const t0 = s.controls.target.clone()
          const c0 = s.camera.position.clone()
          const d = c0.distanceTo(t0)
          const pan = await run(120, (i) => {
            const dx = (i < 60 ? 1 : -1) * d * 0.012
            s.controls.target.x += dx
            s.camera.position.x += dx
          })
          s.controls.target.copy(t0)
          s.camera.position.copy(c0)
          const zoom = await run(120, (i) => {
            const k = i < 60 ? 0.985 : 1 / 0.985
            s.camera.position.sub(s.controls.target).multiplyScalar(k).add(s.controls.target)
          })
          s.controls.target.copy(t0)
          s.camera.position.copy(c0)
          s.controls.update()
          s.timer.onFrame = old
          return { pan, zoom }
        })) as { pan: number[]; zoom: number[] }
        const f3 = (a: number[]) => a.map((x) => x.toFixed(2)).join(' / ')
        console.log(`    平移 ${f3(moving.pan)} · 缩放 ${f3(moving.zoom)}（整帧 GPU 毫秒：均值 / 95 分位 / 最大）`)
      }
    }
  }
} catch (e) {
  console.error(e)
  code = 1
} finally {
  await browser.close()
  await server.close()
}
process.exit(code)
