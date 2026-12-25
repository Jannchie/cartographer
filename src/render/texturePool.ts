import type { World } from '../gen/types'
import { TEXTURE_FIELDS, textureRows, textureSource, textureSourceRows, type TexturePixels, type TextureWorld } from './texturePixels'
import type { TextureDone, TextureJob } from './texture.worker'

/**
 * 贴图辅助线程池（在生成线程里用）：贴图按像素行分段，几段交给辅助线程，本线程算剩下的一段。
 * 每段只带它取样要用的格行（textureSourceRows），结果与整张图一起算逐字节相同。
 * 起不了线程（环境不支持嵌套 Worker）或某个辅助线程出错时，那一段由本线程自己算，结果不变
 */

/** 一段至少这么多像素行：再短的话分段与传递的开销比省下的时间多 */
const MIN_BAND = 96

/** 交出去还没回来的段；worker 是接手的线程（线程出错时找出要改由本线程算的段） */
type Pending = { worker: Worker; resolve: (d: TextureDone) => void; reject: (e: Error) => void }

let helpers: Worker[] | null = null
const pending = new Map<number, Pending>()
let nextId = 0

/** 建线程池（生成线程启动时先建好，等到要用时模块已经加载完） */
export function warmTexturePool() {
  if (helpers) return helpers
  helpers = []
  if (typeof Worker === 'undefined') return helpers
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2
  // 留出主线程与生成线程本身
  const size = Math.max(0, Math.min(4, cores - 2))
  for (let k = 0; k < size; k++) {
    let w: Worker
    try {
      w = new Worker(new URL('./texture.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      break
    }
    w.onmessage = (e: MessageEvent<TextureDone>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      p.resolve(e.data)
    }
    // 出错的线程不再用；正在等它的段改由本线程算
    w.onerror = (e) => {
      e.preventDefault()
      helpers = helpers!.filter((h) => h !== w)
      w.terminate()
      for (const [id, p] of [...pending]) {
        if (p.worker !== w) continue
        pending.delete(id)
        p.reject(new Error(e.message))
      }
    }
    helpers.push(w)
  }
  return helpers
}

/** 一段像素行 */
export type Px = { color: Uint8ClampedArray; roughness: Uint8ClampedArray }

/** 像素行 [py0, py1) 由本线程算 */
const rowsHere = (world: TextureWorld, scale: number, py0: number, py1: number): Px =>
  textureRows(textureSource(world, ...textureSourceRows(world.W, world.H, scale, py0, py1), false), scale, py0, py1)

/** 像素行 [py0, py1) 交给辅助线程，失败时本线程算 */
function band(w: Worker, world: TextureWorld, scale: number, py0: number, py1: number): Promise<Px> {
  const id = ++nextId
  const src = textureSource(world, ...textureSourceRows(world.W, world.H, scale, py0, py1))
  const job: TextureJob = { id, src, scale, py0, py1 }
  return new Promise<Px>((resolve, reject) => {
    pending.set(id, { worker: w, resolve, reject })
    w.postMessage(
      job,
      TEXTURE_FIELDS.map((k) => src[k].buffer),
    )
  }).catch(() => rowsHere(world, scale, py0, py1))
}

/** 贴图像素行 [py0, py1)（整行宽），分段并行 */
export async function textureRowsParallel(world: TextureWorld, scale: number, py0: number, py1: number): Promise<Px> {
  const pool = warmTexturePool()
  const parts = Math.max(1, Math.min(pool.length + 1, Math.floor((py1 - py0) / MIN_BAND)))
  if (parts === 1) return rowsHere(world, scale, py0, py1)
  const cuts = Array.from({ length: parts + 1 }, (_, k) => py0 + Math.round(((py1 - py0) * k) / parts))
  // 先把各段发出去，最后一段本线程算
  const jobs = cuts.slice(0, -1).map((a, k) => k < parts - 1 ? band(pool[k], world, scale, a, cuts[k + 1]) : rowsHere(world, scale, a, cuts[k + 1]))
  const done = await Promise.all(jobs)
  const row = world.W * scale * 4
  const color = new Uint8ClampedArray(row * (py1 - py0))
  const roughness = new Uint8ClampedArray(row * (py1 - py0))
  done.forEach((d, k) => {
    color.set(d.color, (cuts[k] - py0) * row)
    roughness.set(d.roughness, (cuts[k] - py0) * row)
  })
  return { color, roughness }
}

/** 整张贴图，分段并行（physicalTexturePixels 的并行版，结果相同） */
export async function physicalTexturePixelsParallel(world: World, scale = 2): Promise<TexturePixels> {
  const px = await textureRowsParallel(world, scale, 0, world.H * scale)
  return { width: world.W * scale, height: world.H * scale, ...px }
}
