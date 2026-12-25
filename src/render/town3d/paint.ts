import * as THREE from 'three'
import type { Daylight } from '../aerial/daylight'

/**
 * 彩绘：聚落沙盘的画风——墨线勾形、颜料平涂、纸色的背景，与纸图是同一路手绘。
 * 建筑与草木都是概括过的形体，按写实的贴图与光照画只显得简陋；按插画画，概括就是画法本身。
 *
 * 三处合起来：
 * - 固有色（painted）：各材质算完自己的颜色之后，把散乱的绿、红、灰各收拢到一个颜料色附近，压缩深浅，减弱表面的凹凸
 * - 光（paintLight）：主光略弱偏暖、天光更足偏紫，影子是透明的冷色而不是黑
 * - 墨线、水彩的浓淡与纸纹：后期的 paint 开关（见 aerial/post.ts）
 */

/** 颜料色（线性）：草木、赤陶、灰泥与石 */
const PIGMENT = { leaf: [0.4, 0.46, 0.2], clay: [0.6, 0.315, 0.215], stone: [0.6, 0.56, 0.47] }
const vec = (c: number[]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`

const PAINT_GLSL = /* glsl */ `
  {
    vec3 pc = max(diffuseColor.rgb, vec3(1e-4));
    const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
    float pl = dot(pc, LUM);
    float mx = max(pc.r, max(pc.g, pc.b));
    float sat = (mx - min(pc.r, min(pc.g, pc.b))) / mx;
    // 三族颜色各向自己的颜料靠，保住原来的明暗；不属于这三族的（蓝瓦、朱漆、金、枫叶）留着本色
    float leaf = smoothstep(-0.04, 0.14, (pc.g - max(pc.r, pc.b)) / pc.g) * smoothstep(0.12, 0.35, sat);
    float clay = smoothstep(0.3, 0.55, (pc.r - max(pc.g, pc.b)) / pc.r) * (1.0 - smoothstep(0.84, 0.95, sat));
    float stone = 1.0 - smoothstep(0.08, 0.3, sat);
    pc = mix(pc, ${vec(PIGMENT.leaf)} * (pl / dot(${vec(PIGMENT.leaf)}, LUM)), leaf * 0.8);
    pc = mix(pc, ${vec(PIGMENT.clay)} * (pl / dot(${vec(PIGMENT.clay)}, LUM)), clay * 0.8);
    pc = mix(pc, ${vec(PIGMENT.stone)} * (pl / dot(${vec(PIGMENT.stone)}, LUM)), stone * 0.6);
    // 深浅压向中间调：贴图的斑驳退下去，明暗交给光与墨线
    pc *= 0.4 * pow(pl / 0.3, 0.62) / pl;
    diffuseColor.rgb = clamp(pc, 0.0, 0.9);
    // 表面的凹凸只留一点（叶簇卡片的背面朝向相反，不动）
    if (dot(normal, nonPerturbedNormal) > 0.3) normal = normalize(mix(normal, nonPerturbedNormal, 0.8));
  }
`

/** 让一种材质按彩绘着色。要在它自己的 onBeforeCompile 与 customProgramCacheKey 设好之后调用 */
export function painted<T extends THREE.MeshStandardMaterial>(mat: T): T {
  const patch = mat.onBeforeCompile
  const key = mat.customProgramCacheKey
  // 没给缓存键的材质以 onBeforeCompile 的源码为键：包了一层之后要用原来那个的
  const own = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey') ? () => key.call(mat) : () => patch.toString()
  mat.onBeforeCompile = (sh, renderer) => {
    patch.call(mat, sh, renderer)
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_fragment>', `${PAINT_GLSL}\n#include <lights_physical_fragment>`)
  }
  mat.customProgramCacheKey = () => `${own()}|paint`
  return mat
}

/** 白天的天光：偏紫的淡蓝，影子里透着它 */
const SKY_WASH = new THREE.Color().setRGB(0.8, 0.8, 0.92)
/** 纸色（线性）：白天展台的背景 */
export const PAPER = new THREE.Color().setRGB(0.74, 0.66, 0.51)

/** 彩绘的光：越近夜里改得越少，夜色照旧 */
export function paintLight(dl: Daylight): Daylight {
  const day = 1 - dl.night
  return {
    ...dl,
    keyColor: dl.keyColor.clone().multiply(new THREE.Color().setRGB(1, 1 - 0.03 * day, 1 - 0.1 * day)),
    keyIntensity: dl.keyIntensity * (1 - 0.14 * day),
    hemiSky: dl.hemiSky.clone().lerp(SKY_WASH, 0.7 * day * (1 - dl.twilight)),
    hemiIntensity: dl.hemiIntensity * (1 + 0.28 * day),
  }
}
