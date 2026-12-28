import type * as THREE from 'three'
import { extendMaterial } from '../aerial/materialPatch'

/**
 * 颜料的固有色（画风的 pigment，见 style.ts）：各材质算完自己的颜色之后，把散乱的绿、红、灰各收拢到一个颜料色附近，
 * 压缩深浅，减弱表面的凹凸。建筑与草木都是概括过的形体，按插画画，概括就是画法本身
 */

/** 颜料色（线性）：草木、赤陶、灰泥与石 */
const PIGMENT = { leaf: [0.4, 0.46, 0.2], clay: [0.6, 0.315, 0.215], stone: [0.6, 0.56, 0.47] }
const vec = (c: number[]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`

const PAINT_GLSL = /* glsl */ `
  if (uPaint > 0.5) {
    vec3 pc = max(diffuseColor.rgb, vec3(1e-4));
    float pl = luminance(pc);
    float mx = max(pc.r, max(pc.g, pc.b));
    float sat = (mx - min(pc.r, min(pc.g, pc.b))) / mx;
    // 三族颜色各向自己的颜料靠，保住原来的明暗；不属于这三族的（蓝瓦、朱漆、金、枫叶）留着本色
    float leaf = smoothstep(-0.04, 0.14, (pc.g - max(pc.r, pc.b)) / pc.g) * smoothstep(0.12, 0.35, sat);
    float clay = smoothstep(0.3, 0.55, (pc.r - max(pc.g, pc.b)) / pc.r) * (1.0 - smoothstep(0.84, 0.95, sat));
    float stone = 1.0 - smoothstep(0.08, 0.3, sat);
    pc = mix(pc, ${vec(PIGMENT.leaf)} * (pl / luminance(${vec(PIGMENT.leaf)})), leaf * 0.8);
    pc = mix(pc, ${vec(PIGMENT.clay)} * (pl / luminance(${vec(PIGMENT.clay)})), clay * 0.8);
    pc = mix(pc, ${vec(PIGMENT.stone)} * (pl / luminance(${vec(PIGMENT.stone)})), stone * 0.6);
    // 深浅压向中间调：贴图的斑驳退下去，明暗交给光与墨线
    pc *= 0.4 * pow(pl / 0.3, 0.62) / pl;
    diffuseColor.rgb = clamp(pc, 0.0, 0.9);
    // 表面的凹凸只留一点（叶簇卡片的背面朝向相反，不动）
    if (dot(normal, nonPerturbedNormal) > 0.3) normal = normalize(mix(normal, nonPerturbedNormal, 0.8));
  }
`

/** 让一种材质可以按颜料着色（调用次序见 extendMaterial）。uPaint 为 1 时生效：是 uniform，切换时不必重编着色器 */
export const painted = <T extends THREE.MeshStandardMaterial>(mat: T, uPaint: THREE.IUniform<number>): T =>
  extendMaterial(mat, { key: 'paint', uniforms: { uPaint }, pars: 'uniform float uPaint;', before: 'lights_physical_fragment', code: PAINT_GLSL })
