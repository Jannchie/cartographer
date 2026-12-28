import * as THREE from 'three'
import type { Daylight } from '../../../render/aerial/daylight'
import { FILM } from '../../../render/aerial/post'
import type { TownStyle } from '../../../render/town3d/style'

/** 凹角的线：lo 为 creases 的 y。只取较小的值，轮廓远端的那一道不画，线宽才不会成双 */
const CONCAVE_GLSL = /* glsl */ `
  float concave(float lo) { return smoothstep(1.4, 3.0, lo) * (1.0 - smoothstep(5.0, 9.0, lo)); }`
/** 纸纹：颜料与墨在纸面上深浅不一，amount 为起伏的幅度 */
const paperGrain = (amount: number) => `c *= 1.0 + (vnoise(gl_FragCoord.xy * 0.35) + vnoise(gl_FragCoord.xy * 0.9) - 1.0) * ${amount};`

/** 写实：环境图照明、细部贴图与胶片调色，背景是室外的天空 */
const REALISTIC: TownStyle = {
  id: 'realistic',
  name: '写实',
  desc: '自然光照与材质',
  // 主光比天光占得更多：街巷里明暗分明，影子有分量（世界沙盘看的是大块地形，不必这么硬）
  sun: 0.45,
  sky: -0.08,
  backdrop: 'sky',
  pigment: false,
  post: FILM,
}

/** 彩绘白天的天光：偏紫的淡蓝，影子里透着它 */
const SKY_WASH = new THREE.Color().setRGB(0.8, 0.8, 0.92)

/** 彩绘：墨线勾形、颜料平涂、纸色的背景，与纸图是同一路手绘 */
const PAINTED: TownStyle = {
  id: 'painted',
  name: '彩绘',
  desc: '墨线与水彩的手绘画风',
  // 主光略弱偏暖、天光更足偏紫，影子是透明的冷色而不是黑；越近夜里改得越少，夜色照旧
  light(dl: Daylight): Daylight {
    const day = 1 - dl.night
    return {
      ...dl,
      keyColor: dl.keyColor.clone().multiply(new THREE.Color().setRGB(1, 1 - 0.03 * day, 1 - 0.1 * day)),
      keyIntensity: dl.keyIntensity * (1 - 0.14 * day),
      hemiSky: dl.hemiSky.clone().lerp(SKY_WASH, 0.7 * day * (1 - dl.twilight)),
      hemiIntensity: dl.hemiIntensity * (1 + 0.28 * day),
    }
  },
  backdrop: new THREE.Color().setRGB(0.74, 0.66, 0.51),
  pigment: true,
  post: {
    // 颜料要鲜明：色调映射本身偏灰。夜里收回一些反差，月光背面的屋面、墙面还要看得见
    grade: { saturation: 1.26, contrast: 1.32, exposure: 1.18, nightSoft: 0.2 },
    optics: true,
    scene: {
      pars: /* glsl */ `
  ${CONCAVE_GLSL}
  vec3 paintOver(vec3 col, vec2 suv, vec3 wp) {
    float px;
    vec2 cr = creases(suv, px);
    float hi = cr.x, lo = cr.y;
    float leaf = leafiness(col);
    float ink = max(smoothstep(1.0, 3.2, hi), 0.45 * concave(lo));
    // 草木只勾外轮廓：一丛草、一簇叶不描边
    ink *= mix(1.0, 0.04 + 0.5 * smoothstep(50.0, 180.0, hi), leaf);
    // 一个像素合好几分米时，窗、瓦的线挤在一起：随之变淡
    float m = px / uMetre;
    ink *= 1.0 - 0.6 * smoothstep(0.12, 0.9, m);
    vec2 g = wp.xz / uMetre;
    ink *= 0.72 + 0.5 * vnoise(g * 0.9 + wp.y / uMetre * 1.7);
    // 水彩的浓淡：贴在地面上，不随镜头走；比像素细时退成平均
    float wash = (vnoise(g * 0.07) - 0.5) * 0.12 + (vnoise(g * 0.34 + 7.0) - 0.5) * 0.1 * (1.0 - smoothstep(0.7, 2.0, m));
    col *= 1.0 + wash;
    return mix(col, col * vec3(0.17, 0.12, 0.1), clamp(ink, 0.0, 0.92));
  }`,
      // 只画沙盘本身：底座、桌面不勾线
      code: 'if (board) col = paintOver(col, suv, wp);',
    },
    finish: /* glsl */ `
    // 纸：亮处透出一点纸色，颜料在纸纹里深浅不一
    c = mix(c, vec3(0.9, 0.83, 0.68), (0.03 + 0.09 * smoothstep(0.35, 0.9, l)) * (1.0 - uNight));
    ${paperGrain(0.045)}`,
  },
}

/**
 * 线稿：白纸黑线。形由轮廓、折角与墙面上的门窗、木架勾出，影子排线，不上颜色；入夜翻成深蓝底上的浅线，窗灯是唯一的颜色。
 * 合成时把场景颜色换成（纸的亮度, 纸的亮度, 灯火），最后一步才换成纸与墨的颜色：中间各道照常平滑、累积
 */
const LINE: TownStyle = {
  id: 'line',
  name: '线稿',
  desc: '白纸黑线，影子排线，不上色',
  backdrop: new THREE.Color(1, 1, 1),
  pigment: false,
  inkLabels: true,
  post: {
    grade: FILM.grade,
    optics: false,
    scene: {
      pars: /* glsl */ `
  ${CONCAVE_GLSL}
  float logLum(vec2 uv) { return log(luminance(textureLod(uScene, clamp(uv, vec2(0.0), uSub.zw), 0.0).rgb) + 0.02); }
  /** 一道排线：u 以周期计，period 为周期合多少个线宽 */
  float stroke(float u, float period) { return 1.0 - smoothstep(0.3, 0.95, abs(fract(u + 0.5) - 0.5) * period); }
  /**
   * 排线：q 为世界坐标沿某个方向的投影，线因此贴在物体上、不随镜头滑动；g 为它在一个线宽里的变化。
   * 疏密按二倍一级随远近切换，相邻两级渐变（粗一级的线都在细一级里），画面上总是七到十四个线宽一道
   */
  float hatch(float q, float g) {
    float f = log2(max(g, 1e-7) * 7.0);
    float k = fract(f);
    float P = exp2(floor(f));
    float fine = 7.0 / exp2(k);
    return mix(stroke(q / P, fine), stroke(q / (2.0 * P), 2.0 * fine), k);
  }
  vec3 lineArt(vec3 col, vec2 suv, vec3 P, vec3 wp, vec4 aux, bool board) {
    float lum = luminance(col);
    float px;
    vec2 cr = creases(suv, px);
    float leaf = leafiness(col);
    float m = px / uMetre;
    // 轮廓最重，折角次之，凹角最轻；草木只勾外缘
    float ink = max(smoothstep(1.0, 3.0, cr.x) * mix(0.75, 1.0, smoothstep(6.0, 30.0, cr.x)), 0.5 * concave(cr.y));
    ink *= mix(1.0, 0.1 + 0.6 * smoothstep(30.0, 140.0, cr.x), leaf) * (1.0 - 0.35 * smoothstep(0.15, 1.2, m));
    // 桌面一直铺到天边，尽头那道沿不画
    if (!board) ink *= 1.0 - smoothstep(200.0, 400.0, -P.z);
    else {
      // 墙与屋面上的门窗、木架、瓦垄是着色器画的，没有几何：由明暗的突变勾出。地面上不勾，草和土的斑驳会变成一片噪点
      vec3 N = mat3(uCamWorld) * auxNormal(aux);
      float steep = 1.0 - smoothstep(0.8, 0.93, N.y);
      float detail = steep * (1.0 - leaf) * (1.0 - smoothstep(0.12, 0.6, m));
      if (detail > 0.0) {
        vec2 h = vec2(uInkPx.x, 0.0), v = vec2(0.0, uInkPx.y);
        float e = length(vec2(logLum(suv + h) - logLum(suv - h), logLum(suv + v) - logLum(suv - v)));
        ink = max(ink, smoothstep(0.32, 0.95, e) * detail * 0.85);
      }
      // 排线：不受直射光的地方一层，再暗的叠一层交叉的（夜里到处都暗，不叠）。墙面上疏淡些，让门窗看得出来；水面留白
      float ip = uInkPx.y * float(textureSize(uDepth, 0).y);
      float q1 = dot(wp, vec3(0.62, 0.9, 0.45));
      float q2 = dot(wp, vec3(-0.5, 0.75, 0.72));
      float h1 = hatch(q1, length(vec2(dFdx(q1), dFdy(q1))) * ip);
      float h2 = hatch(q2, length(vec2(dFdx(q2), dFdy(q2))) * ip);
      float water = smoothstep(0.7, 0.85, aux.a) * smoothstep(0.9, 0.97, N.y);
      float shade = (1.0 - smoothstep(0.12, 0.5, aux.b)) * (1.0 - water) * (1.0 - 0.35 * steep) * (1.0 - 0.45 * uNight);
      ink = max(ink, h1 * shade * 0.62);
      ink = max(ink, h2 * shade * (1.0 - smoothstep(0.012, 0.06, lum)) * (1.0 - uNight) * 0.45);
    }
    // 灯火：过亮的像素（只在夜里显出来，见 tone）；固有色的深浅只留一层很淡的灰
    float glow = smoothstep(0.8, 2.2, lum);
    float paper = board ? 1.0 - 0.12 * (1.0 - smoothstep(0.04, 0.35, lum)) * (1.0 - uNight) : 1.0;
    return vec3(vec2(paper * (1.0 - clamp(ink, 0.0, 0.95))), glow);
  }`,
      code: 'col = depth < 0.9999 ? lineArt(col, suv, P, wp, aux, board) : vec3(1.0, 1.0, 0.0);\n    col *= s.a;',
    },
    tone: /* glsl */ `
    {
      vec2 k = clamp(s.rb / max(s.a, 1e-3), 0.0, 1.0);
      // 一个像素宽的线平滑之后发灰：把墨压实
      k.x = pow(k.x, 1.9);
      vec3 paper = mix(vec3(0.93, 0.905, 0.84), vec3(0.012, 0.022, 0.05), uNight);
      vec3 pen = mix(vec3(0.03, 0.032, 0.045), vec3(0.42, 0.52, 0.68), uNight);
      c = mix(pen, paper, k.x) * v + vec3(1.0, 0.56, 0.2) * k.y * uNight * 0.85;
      ${paperGrain(0.03)}
    }`,
  },
}

/** 内置的画风，登记顺序即界面上的顺序；第一种是默认的 */
export const TOWN_STYLES: TownStyle[] = [REALISTIC, PAINTED, LINE]
