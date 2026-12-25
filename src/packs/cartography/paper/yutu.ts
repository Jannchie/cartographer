import { Biome } from '../../../gen/types'
import { smoothstep } from '../../../gen/util'
import { Fields, fnoise, hash, line, mix, mixc, paperGrain, set, type Px } from '../../../render/atlas/fields'
import type { Pen } from '../../../render/atlas/glyphBatch'
import { poly, type Glyph, type GlyphColors } from '../../../render/atlas/glyphs'
import { hex, type RGB } from '../../../render/palette'
import { coastInk, FOREST, seaIce } from './pixel'

/**
 * 明清舆图：绢本旧纸，陆地几乎不设色；海面满铺鱼鳞水纹，近岸染一道石绿；
 * 山用笔架山符号（青绿设色、赭石山脚，见 bijia），沿山脊叠成重峦；林地只点几丛树示意。
 */
export const YUTU = {
  land: hex('#e7ddc0'),
  sea: hex('#d5d7b8'),
  wash: hex('#9fb59a'),
  wave: hex('#4c6a64'),
  ink: hex('#2e2a24'),
  lake: hex('#c5cfae'),
}
export const YUTU_TINT: Record<number, RGB> = {}
for (let b = 0; b <= 17; b++) YUTU_TINT[b] = YUTU.land
for (const b of FOREST) YUTU_TINT[b] = hex('#cfd1a4')
YUTU_TINT[Biome.HotDesert] = hex('#ead2a0')
YUTU_TINT[Biome.ColdDesert] = hex('#e2d3ae')
YUTU_TINT[Biome.Wetland] = hex('#d2d4ac')
export const YUTU_GLYPHS: GlyphColors = {
  marks: { mountain: bijia, hill: bijia, trees: 0.22 },
  ink: '#2e2a24',
  paper: 'rgb(232, 218, 180)',
  shadow: 'rgb(196, 150, 98)',
  snow: 'rgb(246, 240, 224)',
  leaf: 'rgb(150, 170, 128)',
  leafDark: 'rgb(104, 128, 96)',
  pine: 'rgb(120, 146, 112)',
  pineDark: 'rgb(84, 110, 88)',
  grass: 'rgb(98, 92, 50)',
}
/** 笔架山：峰顶的石青石绿、山脚的赭石 */
const PEAK = 'rgb(106, 148, 130)'
const FOOT = 'rgb(182, 140, 96)'

/**
 * 笔架山：几座圆润的峰并列，峰与峰之间是尖的谷口（各峰轮廓取最大值），像笔架、像"山"字。
 * 设色按古舆图的青绿法：峰顶石青石绿，往下过渡到赭石山脚；每座峰里勾一两道与轮廓同形的叠嶂皴线，
 * 峰顶点几粒苔点。不分受光、背光，整组山靠前后叠压读出层次。丘陵是两峰的矮笔架。
 */
function bijia(ctx: Pen, g: Glyph, o: GlyphColors, k: number) {
  const { x, y, s, seed } = g
  const t = g.t ?? 0
  const r = (i: number) => hash(seed, i)
  const hill = g.kind === 'hill'
  const w = s * (hill ? 1.05 + r(1) * 0.2 : 0.93 + r(1) * 0.28)
  const H = s * (hill ? 0.5 + 0.22 * t + r(2) * 0.1 : 0.85 + 0.4 * t + r(2) * 0.18)
  // 高峰两旁再添一对矮峰
  const tall = t > 0.7
  // 峰：[中心偏移, 高, 半宽]
  const peaks: [number, number, number][] = hill
    ? [
        [-w * 0.3, H, w * 0.62],
        [w * 0.42, H * (0.7 + r(3) * 0.12), w * 0.5],
      ]
    : [
        [0, H, w * 0.5],
        [-w * 0.5, H * (0.56 + r(3) * 0.14), w * 0.42],
        [w * 0.5, H * (0.56 + r(4) * 0.14), w * 0.42],
      ]
  if (tall) peaks.push([-w * 0.86, H * 0.34, w * 0.3], [w * 0.86, H * 0.36, w * 0.3])
  const bump = (d: number) => Math.pow(Math.cos((d * Math.PI) / 2), 0.85)
  const top = (u: number) => {
    let m = 0
    for (const [c, h, rr] of peaks) {
      const d = Math.abs(u - c) / rr
      if (d < 1) m = Math.max(m, h * bump(d))
    }
    return m
  }
  let u0 = Infinity
  let u1 = -Infinity
  for (const [c, , rr] of peaks) {
    u0 = Math.min(u0, c - rr)
    u1 = Math.max(u1, c + rr)
  }
  const n = 18
  const sil: [number, number][] = []
  for (let j = 0; j <= n; j++) {
    const u = u0 + ((u1 - u0) * j) / n
    sil.push([x + u, y - top(u)])
  }
  const sag = H * 0.07
  const outline = () => {
    poly(ctx, sil, false)
    ctx.quadraticCurveTo(x + (u0 + u1) / 2, y + sag, sil[0][0], sil[0][1])
    ctx.closePath()
  }
  // 青绿峰身
  outline()
  ctx.fillStyle = PEAK
  ctx.fill()
  // 赭石山脚：两档，下浓上淡，像晕开的颜料
  for (const [frac, a] of [
    [0.48, 0.4],
    [0.3, 0.85],
  ] as const) {
    const cap = H * frac
    poly(
      ctx,
      sil.map(([px, py]): [number, number] => [px, Math.max(py, y - cap)]),
      false,
    )
    ctx.quadraticCurveTo(x + (u0 + u1) / 2, y + sag, sil[0][0], Math.max(sil[0][1], y - cap))
    ctx.closePath()
    ctx.fillStyle = FOOT
    ctx.globalAlpha = a
    ctx.fill()
  }
  ctx.globalAlpha = 1
  // 叠嶂皴线：每座峰里一道（高峰两道）与轮廓同形、缩小的弧
  ctx.strokeStyle = o.ink
  ctx.lineWidth = 0.6 * k
  ctx.beginPath()
  for (const [c, h, rr] of peaks) {
    for (const sc of h > 9 * k ? [0.66, 0.36] : [0.6]) {
      const m = 8
      for (let j = 0; j <= m; j++) {
        const d = (j / m) * 2 - 1
        const px = x + c + d * rr * 0.58 * (0.55 + sc * 0.6)
        const py = y - h * (sc * bump(Math.abs(d)) + 0.08)
        if (j) ctx.lineTo(px, py)
        else ctx.moveTo(px, py)
      }
    }
  }
  ctx.globalAlpha = 0.75
  ctx.stroke()
  ctx.globalAlpha = 1
  // 苔点：峰顶两侧几粒墨点
  ctx.lineWidth = 1.1 * k
  ctx.beginPath()
  for (let j = 0; j < peaks.length; j++) {
    const [c, h, rr] = peaks[j]
    if (h < 6 * k || r(30 + j) > 0.7) continue
    for (const side of [-1, 1]) {
      const u = c + side * rr * (0.22 + r(40 + j) * 0.12)
      const py = y - top(u) + 0.9 * k
      ctx.moveTo(x + u, py)
      ctx.lineTo(x + u + 0.15 * k, py + 0.1 * k)
    }
  }
  ctx.stroke()
  // 墨线勾边：只勾峰的轮廓，山脚不封口，靠赭石色收住
  ctx.lineWidth = (tall ? 1.25 : 1) * k
  poly(ctx, sil, false)
  ctx.stroke()
}

/** 鱼鳞纹的鳞片半径（S = 2 时的像素） */
export const YUTU_SCALE = 7

/**
 * 鱼鳞水纹：一行行圆形鳞片，下一行错开半个鳞片、盖住上一行的下半；
 * 返回该像素到所在鳞片中心的距离（像素；不在任何鳞片里时为 R），用来画鳞片的外弧与内弧
 */
function scaleAt(px: number, py: number, R: number) {
  const row = Math.floor(py / R)
  // 后画的行（行号大）盖住先画的：从下往上找第一个包含该像素的鳞片
  for (let rr = row + 1; rr >= row - 1; rr--) {
    const off = rr & 1 ? R : 0
    const cx = Math.round((px - off) / (2 * R)) * 2 * R + off
    const d = Math.hypot(px - cx, py - rr * R)
    if (d < R) return d
  }
  return R
}

export function yutuPixel(p: Px, o: Float32Array, f: Fields) {
  const { px, py } = p
  const S = f.S
  if (p.h <= 0) {
    const d = -p.coast
    set(o, YUTU.sea)
    mixc(o, YUTU.wash, 0.5 * Math.exp(-d / (5 * S)) + 0.14 * Math.exp(-d / (24 * S)))
    const R = YUTU_SCALE * (S / 2)
    const sd = scaleAt(px, py, R)
    const w = 0.42 * (S / 2)
    mixc(o, YUTU.wave, line(Math.abs(sd - R + w), w) * 0.42 + line(Math.abs(sd - R * 0.55), w * 0.8) * 0.22)
    seaIce(p, o, [238, 232, 214])
  } else {
    set(o, YUTU.land)
    const [cr, cg, cb] = f.biomeColors('yutu', YUTU_TINT)
    mix(o, f.sample(cr, p.gx, p.gy), f.sample(cg, p.gx, p.gy), f.sample(cb, p.gx, p.gy), 0.7)
    // 山区淡淡一层赭石，与笔架山的山脚连成一片
    mixc(o, hex('#cdb48c'), smoothstep(0.9, 2.4, p.h) * 0.14)
    if (p.lake > 0.5) {
      set(o, YUTU.lake)
      const R = YUTU_SCALE * 0.7 * (S / 2)
      mixc(o, YUTU.wave, line(Math.abs(scaleAt(px, py, R) - R), 0.35 * (S / 2)) * 0.35)
    }
    if (p.lake > 0.05) mixc(o, YUTU.ink, line(p.lakeSd, 0.8) * 0.85)
  }
  coastInk(p, o, YUTU.ink, 1.25, 0.95)
  // 绢纹：经纬细丝 + 旧纸的晕黄
  const weave = (hash(px >> 1, py) - 0.5) * 5 + (hash(px, py >> 1) - 0.5) * 5
  o[0] += weave
  o[1] += weave
  o[2] += weave * 0.8
  mix(o, 160, 120, 70, smoothstep(0.55, 0.9, fnoise(px, py, 130)) * 0.1)
  paperGrain(o, px, py, 0.7)
}
