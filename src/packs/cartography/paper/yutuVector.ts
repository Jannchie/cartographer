import type { World } from '../../../gen/types'
import { biomeLayers, type Layers, type VectorFields } from '../../../render/atlas/svg/layers'
import { rgb, type RGB } from '../../../render/palette'
import { YUTU, YUTU_SCALE, YUTU_TINT } from './yutu'

/** 古舆图的矢量底图，与 ./yutu.ts 的位图着色对应 */

/** 鱼鳞水纹图案：两行错开的圆形鳞片（先上后下，下一行盖住上一行的下半），外弧加一道内弧 */
function scalePattern(L: Layers, id: string, R: number, fill: RGB, wave: RGB, width: number, alpha: number) {
  const T = 2 * R
  // 行 0（y = 0）与行 2（y = 2R）在 x = 0、2R，行 1（y = R）在 x = R；各行左右多画一个，保证平铺无缝
  const rows: [number, number[]][] = [
    [0, [-T, 0, T, 2 * T]],
    [R, [-R, R, 3 * R]],
    [T, [-T, 0, T, 2 * T]],
  ]
  const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}A${r} ${r} 0 1 1 ${cx + r} ${cy}A${r} ${r} 0 1 1 ${cx - r} ${cy}Z`
  const arc = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}A${r} ${r} 0 0 1 ${cx + r} ${cy}`
  const items = rows.flatMap(([cy, xs]) => xs.map((cx) => ({ disc: circle(cx, cy, R - width / 2), inner: arc(cx, cy, R * 0.55) })))
  const col = rgb(fill)
  const ink = rgb(wave)
  L.list.patterns.set(id, {
    w: T,
    h: T,
    svg: items
      .map((it) => `<path d="${it.disc}" fill="${col}" stroke="${ink}" stroke-width="${width}" stroke-opacity="${alpha}"/><path d="${it.inner}" fill="none" stroke="${ink}" stroke-width="${width * 0.8}" stroke-opacity="${alpha * 0.55}"/>`)
      .join(''),
    tile: () => {
      const c = document.createElement('canvas')
      c.width = c.height = Math.round(T * 4)
      const g = c.getContext('2d')!
      g.scale(4, 4)
      for (const it of items) {
        g.fillStyle = col
        g.globalAlpha = 1
        g.fill(new Path2D(it.disc))
        g.strokeStyle = ink
        g.lineWidth = width
        g.globalAlpha = alpha
        g.stroke(new Path2D(it.disc))
        g.lineWidth = width * 0.8
        g.globalAlpha = alpha * 0.55
        g.stroke(new Path2D(it.inner))
      }
      return c
    },
  })
}

export function yutu(L: Layers, world: World, F: VectorFields, S: number) {
  const k = S / 2
  const INK = rgb(YUTU.ink)
  L.rect(rgb(YUTU.sea))
  scalePattern(L, 'scales', YUTU_SCALE * k, YUTU.sea, YUTU.wave, 0.85 * k, 0.42)
  L.fill(F.depth, 0, 'url(#scales)')
  // 近岸一道石绿
  for (const [d, a] of [[24, 0.08], [10, 0.14], [5, 0.2], [2.5, 0.22]] as const) L.fill(world.coastDist, -d, rgb(YUTU.wash), a)
  L.fill(F.ice, 0, 'rgb(238,232,214)')
  L.fill(F.land, 0, rgb(YUTU.land))
  biomeLayers(L, world, YUTU_TINT, 0.7)
  for (const lv of [1.2, 1.8]) L.fill(F.land, lv, 'rgb(205,180,140)', 0.08)
  L.fill(F.lake, 0.5, rgb(YUTU.lake), 1, { stroke: { color: INK, width: 1.5, alpha: 0.9 } })
  L.line(F.land, 0, INK, 2.5, 0.95)
}
