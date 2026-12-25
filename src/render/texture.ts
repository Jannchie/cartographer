import type { World } from '../gen/types'
import { drawRivers, type SmoothRiver } from './rivers'
import type { TexturePixels } from './texturePixels'

/** 地表贴图像素（见 texturePixels.ts）写进画布，再叠上河谷（主线程）。粗糙度贴图：河流光滑反光 */
export function textureCanvases(world: World, rivers: SmoothRiver[], px: TexturePixels, scale = 2) {
  const canvas = document.createElement('canvas')
  canvas.width = px.width
  canvas.height = px.height
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(px.color as Uint8ClampedArray<ArrayBuffer>, px.width, px.height), 0, 0)
  const rough = document.createElement('canvas')
  rough.width = px.width
  rough.height = px.height
  rough.getContext('2d')!.putImageData(new ImageData(px.roughness as Uint8ClampedArray<ArrayBuffer>, px.width, px.height), 0, 0)
  // 河流：只留一道很淡的湿润河谷，河道本身由 3D 河流几何绘制
  drawRivers(ctx, rivers, world.W, scale, 'rgba(40, 60, 45, 0.25)', 1.4, 2.5)
  return { color: canvas, roughness: rough }
}
