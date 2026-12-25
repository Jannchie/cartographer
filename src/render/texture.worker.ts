import { textureRows, type TextureSource } from './texturePixels'

/** 贴图辅助线程：算生成线程分来的一段像素行（见 texturePool.ts） */
export interface TextureJob {
  id: number
  src: TextureSource
  scale: number
  py0: number
  py1: number
}
export interface TextureDone {
  id: number
  color: Uint8ClampedArray
  roughness: Uint8ClampedArray
}

self.onmessage = (ev: MessageEvent<TextureJob>) => {
  const { id, src, scale, py0, py1 } = ev.data
  const px = textureRows(src, scale, py0, py1)
  const out: TextureDone = { id, ...px }
  ;(self as unknown as Worker).postMessage(out, [px.color.buffer, px.roughness.buffer])
}
