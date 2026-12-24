import * as THREE from 'three'

/**
 * 单盏平行光的软阴影随累积帧收敛。
 * three.js 的 PCF 每个像素把 5 个取样点转一个固定角度，半影里是一片不动的网点，累积多少帧都抹不平。
 * 这里让角度每帧再转一次：借 shadowIntensity 传旋转量——大于 1 的部分是旋转，强度仍按 1 算；
 * 不超过 1 时与原来完全相同，别的场景不受影响。
 */
let installed = false

export function installShadowRotation() {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk
  const phi = 'interleavedGradientNoise( gl_FragCoord.xy ) * PI2;'
  const mix = 'return mix( 1.0, shadow, shadowIntensity );'
  const a = C.shadowmap_pars_fragment.indexOf(phi)
  const b = C.shadowmap_pars_fragment.indexOf(mix, a)
  if (a < 0 || b < 0) {
    // three.js 改了这段片段的写法：保持原样，只是半影里留着网点
    console.warn('softShadow: shadowmap_pars_fragment 的结构变了，取样旋转没有装上')
    return
  }
  const s = C.shadowmap_pars_fragment
  C.shadowmap_pars_fragment =
    s.slice(0, a) +
    '( interleavedGradientNoise( gl_FragCoord.xy ) + max( 0.0, shadowIntensity - 1.0 ) ) * PI2;' +
    s.slice(a + phi.length, b) +
    'return mix( 1.0, shadow, min( shadowIntensity, 1.0 ) );' +
    s.slice(b + mix.length)
}

/** 第 n 个累积帧的取样旋转 */
export function rotateShadow(l: THREE.DirectionalLight, n: number) {
  l.shadow.intensity = 1 + ((n * 0.61803398875) % 1)
}
