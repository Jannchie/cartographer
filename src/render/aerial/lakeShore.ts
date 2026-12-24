import type { World } from '../../gen/types'

/** 湖岸缓坡的宽度（格） */
const REACH = 8

/**
 * 沙盘用的高度：把直壁一样的湖岸削成缓坡。
 * 生成时雨滴沉积会垫高湖盆四周，湖底随后恢复原高，湖岸于是可能在一格之内落差几百米；
 * 平面图上看不出，立体里就是一串方坑。世界数据不改（同一种子的结果要保持不变），只改这里画的高度。
 * 没有这种湖岸时直接返回原数组。
 */
export function shoreRelief(w: World): Float32Array {
  const { W, H, elevation: e, water } = w
  const lakeAt = (i: number) => e[i] > 0 && water[i] > 0.002
  // 从陡岸的湖格出发一圈圈往外找，每个陆地格记下离得最近的那个湖格
  const from = new Map<number, number>()
  const steep = new Map<number, number>()
  let ring: number[] = []
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x
      if (!lakeAt(i)) continue
      let jump = 0
      for (const j of [i - 1, i + 1, i - W, i + W]) if (!lakeAt(j)) jump = Math.max(jump, e[j] - water[i])
      const k = Math.min(1, Math.max(0, (jump - 0.04) / 0.1))
      if (k <= 0) continue
      steep.set(i, k)
      from.set(i, i)
      ring.push(i)
    }
  if (!ring.length) return e
  const dist = (i: number, s: number) => Math.hypot((i % W) - (s % W), Math.floor(i / W) - Math.floor(s / W))
  for (let step = 0; step <= REACH + 2 && ring.length; step++) {
    const next: number[] = []
    for (const i of ring) {
      const s = from.get(i)!
      const x = i % W
      const y = (i - x) / W
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          if (x + ox < 0 || y + oy < 0 || x + ox >= W || y + oy >= H) continue
          const j = i + oy * W + ox
          if (lakeAt(j) || !(e[j] > 0)) continue
          const d = dist(j, s)
          if (d >= REACH) continue
          const old = from.get(j)
          if (old !== undefined && dist(j, old) <= d) continue
          from.set(j, s)
          next.push(j)
        }
    }
    ring = next
  }
  const out = Float32Array.from(e)
  const land: number[] = []
  for (const [i, s] of from) {
    if (i === s) continue
    const level = water[s]
    if (e[i] <= level) continue
    const t = dist(i, s) / REACH
    const rise = t * t * (3 - 2 * t)
    out[i] = e[i] + (level + (e[i] - level) * Math.max(0.03, rise) - e[i]) * steep.get(s)!
    land.push(i)
  }
  // 相邻两格可能归不同的湖格，抹两遍去掉折痕
  for (let pass = 0; pass < 2; pass++) {
    const src = Float32Array.from(land, (i) => {
      let sum = 0
      let n = 0
      for (const j of [i, i - 1, i + 1, i - W, i + W]) if (j >= 0 && j < e.length && !lakeAt(j)) { sum += out[j]; n++ }
      return sum / n
    })
    land.forEach((i, k) => (out[i] = src[k]))
  }
  return out
}
