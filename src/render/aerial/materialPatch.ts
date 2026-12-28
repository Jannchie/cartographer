import type * as THREE from 'three'

/**
 * 给已有的标准材质再叠一层着色：接在它自己的 onBeforeCompile 之后。
 * 要在材质自己的 onBeforeCompile 与 customProgramCacheKey 设好之后调用；可以叠多层，按调用次序执行
 */
export interface MaterialPatch {
  /** 接在着色器缓存键之后：内容不同的补丁键也要不同 */
  key: string
  uniforms: Record<string, THREE.IUniform>
  /** 片元着色器的声明 */
  pars: string
  /** 把 code 插在这段 #include 之前 */
  before: string
  code: string
}

export function extendMaterial<T extends THREE.Material>(mat: T, p: MaterialPatch): T {
  const patch = mat.onBeforeCompile
  const key = mat.customProgramCacheKey
  // 没给缓存键的材质以 onBeforeCompile 的源码为键：包了一层之后要用原来那个的
  const own = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey') ? () => key.call(mat) : () => patch.toString()
  const anchor = `#include <${p.before}>`
  mat.onBeforeCompile = (sh, renderer) => {
    patch.call(mat, sh, renderer)
    Object.assign(sh.uniforms, p.uniforms)
    if (!sh.fragmentShader.includes(anchor)) throw new Error(`${p.key}：片元着色器里没有 ${anchor}`)
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', () => `#include <common>\n${p.pars}`).replace(anchor, () => `${p.code}\n${anchor}`)
  }
  mat.customProgramCacheKey = () => `${own()}|${p.key}`
  return mat
}
