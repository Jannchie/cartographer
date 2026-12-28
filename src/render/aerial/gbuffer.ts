import * as THREE from 'three'

/**
 * 场景目标的第二个附件：每个像素的法线、直射光占比与光滑度，供后期只作用在该作用的地方——
 * 接触阴影只减直射光、环境光遮蔽只减环境光、屏幕空间反射只落在光滑的表面上。
 *
 * 通道：rg 为视空间法线的 xy（0 ~ 1），b 为直射光占出射光的比例，a 为光滑度（1 − 粗糙度）。
 * 半透明的表面与颜色用同一套混合，a 只能写不透明度：水面因此按"光滑"处理，正合用；
 * 贴在别的表面上的薄层（影子、光斑）写 KEEP，不改底下的值。
 *
 * three.js 自带材质由 installGBuffer 改着色器片段写出；画进场景的 ShaderMaterial 要自己写：
 * 声明处放 GBUFFER_PARS，main 里给 gAux 赋值（packAux 或 KEEP）。WebGL2 要求每个附件都有着色器输出，漏写会报错、什么都画不出来
 */
export const GBUFFER_PARS = /* glsl */ `
layout(location = 1) out highp vec4 gAux;
vec4 packAux(vec3 viewNormal, float directShare, float smoothness) { return vec4(viewNormal.xy * 0.5 + 0.5, directShare, smoothness); }
`
/** 读的一侧：还原视空间法线（看得见的表面都朝着镜头，z 取正） */
export const GBUFFER_READ = /* glsl */ `
vec3 auxNormal(vec4 aux) {
  vec2 n = aux.rg * 2.0 - 1.0;
  return vec3(n, sqrt(max(1.0 - dot(n, n), 0.0)));
}
`
/** 不改底下的值（普通混合、预乘混合、相加混合） */
export const GBUFFER_KEEP = 'gAux = vec4(0.0);'

let installed = false

/** 让 three.js 自带的材质写出第二个附件（幂等）。画到只有一个附件的目标上时多出来的输出被忽略 */
export function installGBuffer() {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk
  C.dithering_pars_fragment += GBUFFER_PARS
  C.opaque_fragment += /* glsl */ `
#if defined( STANDARD )
{
  vec3 gDirect = reflectedLight.directDiffuse + reflectedLight.directSpecular;
  float gShare = clamp(dot(gDirect, vec3(1.0)) / max(dot(outgoingLight, vec3(1.0)), 1e-5), 0.0, 1.0);
  #ifdef OPAQUE
  gAux = packAux(normal, gShare, 1.0 - roughnessFactor);
  #else
  gAux = packAux(normal, gShare, diffuseColor.a);
  #endif
}
#else
  gAux = vec4(0.0);
#endif
`
}
