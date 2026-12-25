import { Biome } from '../../../gen/types'
import { smoothstep } from '../../../gen/util'
import { Fields, fnoise, hash, line, mix, mixc, paperGrain, set, type Px } from '../../../render/atlas/fields'
import type { GlyphColors } from '../../../render/atlas/glyphs'
import { hex, type RGB } from '../../../render/palette'
import { coastInk, FOREST, seaIce } from './pixel'

/**
 * 明清舆图：绢本旧纸，陆地几乎不设色；海面满铺鱼鳞水纹，近岸染一道石绿；
 * 山用笔架山符号（青绿设色、赭石山脚，见 glyphs.ts 的 bijia），沿山脊叠成重峦。
 */
export const YUTU = {
  silk: hex('#e2d2a6'),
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
  form: 'bijia',
  ink: '#2e2a24',
  paper: 'rgb(232, 218, 180)',
  shadow: 'rgb(196, 150, 98)',
  snow: 'rgb(246, 240, 224)',
  leaf: 'rgb(150, 170, 128)',
  leafDark: 'rgb(104, 128, 96)',
  pine: 'rgb(120, 146, 112)',
  pineDark: 'rgb(84, 110, 88)',
  grass: 'rgb(98, 92, 50)',
  top: 'rgb(106, 148, 130)',
  base: 'rgb(182, 140, 96)',
}
/** 鱼鳞纹的鳞片半径（S = 2 时的像素） */
export const YUTU_SCALE = 7

/**
 * 鱼鳞水纹：一行行圆形鳞片，下一行错开半个鳞片、盖住上一行的下半；
 * 返回该像素所在鳞片中心的距离与半径（像素），用来画鳞片的外弧与内弧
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
