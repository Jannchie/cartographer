import * as THREE from 'three'
import { FS_VERT, FullscreenPass } from './fullscreen'
import { IGN_GLSL, NOISE_GLSL } from './glsl'
import { GBUFFER_READ, installGBuffer } from './gbuffer'
import type { GpuTimer } from './gpuTimer'
import { LOOKS, whiteBalance, type Look, type Quality } from './looks'

/**
 * 后期管线：
 * 场景（HDR + MSAA + 深度 + 法线与光滑度，见 gbuffer.ts）→ 环境光遮蔽与接触阴影 → 屏幕空间反射、空气透视与体积云合成
 * → 景深 → 时间抗锯齿 → 运动模糊 → 泛光 → 色调映射与调色 → 屏幕。
 *
 * 每帧给投影加亚像素抖动、给景深等的采样换一个旋转角。镜头静止时逐帧累积，画面在几秒内收敛成超采样、散景柔顺的"成片"；
 * 镜头在动时历史按速度重投影过来接着用。
 *
 * 动态分辨率：镜头移动时场景、云、合成、景深只画到渲染目标左下角的一块（scale 倍），
 * 累积时用 Catmull-Rom 放大到全分辨率；静止时回到 scale 1 重新累积。
 * 渲染目标始终是全尺寸，只改视口，切换缩放不必重新分配显存。
 * 画风（setStyle，见 PostStyle）：合成与终合成各留几个插槽，勾线、排线、纸纹这些由画风自己的着色片段填进来。
 *
 * uSub：(纹理坐标缩放 xy, 可采样的最大纹理坐标 zw)，避免双线性采样读到子区域外的旧像素。
 */

/**
 * 一种画风在后期里的部分。着色片段填进两道合成的插槽，能用的量：
 * - scene（遮蔽与反射之后、空气透视之前）改 col。depth、suv（子区域里的纹理坐标）、wp（世界坐标）、board（在沙盘本身上，不是底座、桌面、背景）、
 *   aux（法线、直射光占比、光滑度，见 gbuffer.ts）、P（视空间位置）、s（场景原来的颜色与覆盖度，结果要预乘）；函数 creases、leafiness、auxNormal；
 *   uMetre（一米合多少世界单位）、uInkPx（一线宽的纹理坐标）、uCamWorld（视空间到世界），自己取样时用 uScene、uDepth 与 uSub
 * - tone 代替胶片的曝光与色调映射：由 s 写出显示线性的 c，v 为暗角；finish 在调色之后改 c，l 为亮度
 * 几处都能用 uNight（入夜的程度）、vnoise（值噪声）与 three.js 的 luminance
 */
export interface PostStyle {
  /** 乘在观感（Look）上的倍数；nightSoft：入夜后反差收回几成 */
  grade: { saturation: number; contrast: number; exposure: number; nightSoft: number }
  /** 模拟镜头与空气：景深、运动模糊、泛光、霾。纸面上的画没有这些 */
  optics: boolean
  scene?: { pars: string; code: string }
  tone?: string
  finish?: string
}

/** 照片的拍法：不加任何画法 */
export const FILM: PostStyle = { grade: { saturation: 1, contrast: 1, exposure: 1, nightSoft: 0 }, optics: true }

/** 把画风的片段填进插槽 */
const styled = (frag: string, slots: Record<string, string | undefined>) => frag.replace(/\/\*@(\w+)\*\//g, (_, k: string) => slots[k] ?? '')
const compositeFrag = (s: PostStyle) => styled(COMPOSITE_FRAG, { scenePars: s.scene?.pars, scene: s.scene?.code })
const finalFrag = (s: PostStyle) => styled(FINAL_FRAG, { tone: s.tone ?? 'c = agx(c * uExposure * v);', finish: s.finish })

/** 场景深度图的读法：uv 为画面坐标（0 ~ 1），换到实际渲染的子区域 */
const DEPTH_GLSL = /* glsl */ `
  uniform sampler2D uDepth;
  uniform vec4 uSub;
  float rawDepth(vec2 uv) { return textureLod(uDepth, min(uv * uSub.xy, uSub.zw), 0.0).r; }
`
/** 由深度重建视空间的位置；只要远近时用 viewZ（透视投影的逆矩阵里 z 只与深度有关），不必整个矩阵相乘 */
const VIEW_GLSL = /* glsl */ `
  ${DEPTH_GLSL}
  uniform mat4 uInvProj;
  vec3 viewPos(vec2 uv, float d) {
    vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  float viewZ(float d) { return -1.0 / (uInvProj[2][3] * (d * 2.0 - 1.0) + uInvProj[3][3]); }
`

/** 环境光遮蔽与接触阴影、屏幕空间反射、空气透视（均匀霾 + 贴海面的高度雾）、云（预乘）依次叠加，输出线性 HDR */
const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D uScene;
  uniform sampler2D uClouds;
  uniform vec4 uCloudSub;
  uniform mat4 uCamWorld;
  uniform vec3 uCamPos;
  uniform vec3 uSun;
  uniform vec3 uSunColor;
  uniform vec3 uHaze;
  uniform float uHazeDensity;
  uniform float uFogDensity;
  uniform float uFogHeight;
  uniform vec4 uBox;
  uniform float uBoxTop;
  uniform sampler2D uAO;
  uniform float uAoAmt;
  uniform vec2 uAoPx;
  uniform float uAoKey;
  varying vec2 vUv;
  uniform sampler2D uAux;
  uniform mat4 uProj;
  uniform int uSsrSteps;
  uniform float uSeed;
  ${VIEW_GLSL}
  ${IGN_GLSL}
  ${NOISE_GLSL}
  ${GBUFFER_READ}
  /** 接触阴影最多减去直射光的这个比例 */
  const float CONTACT = 0.85;
  float aoKey(vec4 c) { return c.g * 65280.0 + c.b * 255.0; }
  /**
   * 屏幕空间反射：沿反射方向在深度图上步进（步长渐增），碰到表面后二分收紧。rgb 为反射到的颜色，a 为可信度——
   * 出画、朝镜头反射回来、走到尽头都渐隐，那里留着环境图的反射
   */
  vec4 screenReflect(vec3 P, vec3 N) {
    vec3 R = reflect(normalize(P), N);
    float conf = 1.0 - smoothstep(0.1, 0.5, R.z);
    if (conf <= 0.0) return vec4(0.0);
    float st = -P.z * 0.008;
    float t = st * (0.4 + fract(ign(gl_FragCoord.xy) + uSeed));
    // 射线投到裁剪空间仍是直线：起点与方向各乘一次矩阵即可
    vec4 c0 = uProj * vec4(P, 1.0);
    vec4 c1 = uProj * vec4(R, 0.0);
    for (int i = 0; i < 48; i++) {
      if (i >= uSsrSteps) break;
      vec4 c = c0 + c1 * t;
      if (c.w <= 0.0) break;
      vec2 uv = c.xy / c.w * 0.5 + 0.5;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      float dz = viewZ(rawDepth(uv)) - (P.z + R.z * t);
      if (dz > 0.0 && dz < st * 2.5) {
        float a = t - st, b = t;
        for (int k = 0; k < 5; k++) {
          float m = (a + b) * 0.5;
          c = c0 + c1 * m;
          uv = c.xy / c.w * 0.5 + 0.5;
          if (viewZ(rawDepth(uv)) > P.z + R.z * m) b = m; else a = m;
        }
        vec2 e = min(uv, 1.0 - uv);
        conf *= smoothstep(0.0, 0.08, min(e.x, e.y)) * (1.0 - smoothstep(0.7, 1.0, float(i) / float(uSsrSteps)));
        return vec4(min(textureLod(uScene, min(uv * uSub.xy, uSub.zw), 0.0).rgb, vec3(6.0)), conf);
      }
      t += st;
      st *= 1.16;
    }
    return vec4(0.0);
  }
  // —— 供画风用（见 PostStyle）：一米合多少世界单位；一线宽在子区域里的纹理坐标 ——
  uniform float uMetre;
  uniform vec2 uInkPx;
  uniform float uNight;
  /** uv 已在子区域里 */
  float viewDist(vec2 uv) { return -viewZ(textureLod(uDepth, clamp(uv, vec2(0.0), uSub.zw), 0.0).r); }
  /**
   * 轮廓与折角：深度的二阶差分除以一个线宽的世界尺寸 px。平面上近于 0（不论多斜），折角约为 1 ~ 3，轮廓处很大。
   * x 是凸的一侧（轮廓的近端、屋脊、墙角），y 是凹的一侧——轮廓的远端也在 y 里，只取其中较小的值画凹角，线宽才不会成双
   */
  vec2 creases(vec2 suv, out float px) {
    float z = viewDist(suv);
    px = 2.0 * z * uInvProj[1][1] * uInkPx.y / uSub.y;
    vec2 h = vec2(uInkPx.x, 0.0), v = vec2(0.0, uInkPx.y);
    float a = viewDist(suv + h) + viewDist(suv - h) - 2.0 * z;
    float b = viewDist(suv + v) + viewDist(suv - v) - 2.0 * z;
    return vec2(max(a, b), -min(a, b)) / px;
  }
  /** 像不像草木（偏绿的程度） */
  float leafiness(vec3 col) { return smoothstep(-0.12, 0.06, (col.g - max(col.r, col.b)) / max(col.g, 1e-4)); }
  /*@scenePars*/
  void main() {
    vec2 suv = min(vUv * uSub.xy, uSub.zw);
    vec4 s = texture2D(uScene, suv);
    vec3 col = s.rgb;
    float depth = texture2D(uDepth, suv).r;
    vec4 aux = texture2D(uAux, suv);
    vec3 P = viewPos(vUv, depth);
    if (depth < 0.9999 && s.a > 0.0) {
      // 环境光遮蔽与接触阴影：3×3 的保边模糊（深度相近的邻点才参与），抹掉逐像素旋转取样的噪点
      vec4 c0 = texture2D(uAO, suv);
      float k0 = aoKey(c0);
      vec2 acc = c0.ra;
      float wsum = 1.0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        if (i == 0 && j == 0) continue;
        vec4 c = textureLod(uAO, min(suv + vec2(float(i), float(j)) * uAoPx, uSub.zw), 0.0);
        float w = max(0.0, 1.0 - abs(aoKey(c) - k0) * uAoKey);
        acc += c.ra * w;
        wsum += w;
      }
      acc /= wsum;
      // 遮蔽只减环境光那一份，接触阴影只减直射光那一份；窗灯这类过亮的像素少压一些
      float lum = max(col.r, max(col.g, col.b));
      col *= mix(1.0, acc.x, uAoAmt * (1.0 - 0.8 * aux.b) * (1.0 - 0.55 * smoothstep(1.0, 3.0, lum)));
      col *= 1.0 - aux.b * CONTACT * (1.0 - acc.y);
    }
    if (uSsrSteps > 0 && depth < 0.9999 && aux.a > 0.55) {
      vec3 N = auxNormal(aux);
      float F = 0.03 + 0.97 * pow(1.0 - clamp(dot(N, -normalize(P)), 0.0, 1.0), 5.0);
      float k = F * smoothstep(0.55, 0.85, aux.a);
      if (k > 0.02) {
        vec4 r = screenReflect(P, N);
        col = mix(col, r.rgb, r.a * k);
      }
    }
    vec3 wp = depth < 0.9999 ? (uCamWorld * vec4(P, 1.0)).xyz : vec3(0.0);
    bool board = depth < 0.9999 && wp.x > uBox.x && wp.x < uBox.z && wp.z > uBox.y && wp.z < uBox.w && wp.y > -0.5;
    /*@scene*/
    // 只有沙盘上的像素（地表、水面）才蒙霾；桌面、底座即使视线穿过了空气柱也保持干净
    if (board && s.a > 0.0 && uHazeDensity + uFogDensity > 0.0) {
      vec3 rd = wp - uCamPos;
      float t = length(rd);
      rd /= t;
      // 空气只在沙盘上方的方柱里：视线与方柱求交，只积分这一段（桌面、底座不被染成天色）。
      // 方柱有顶：从高处俯视时视线只穿过薄薄一层，画面通透；平视时穿过整层，远处才蒙霾
      vec3 inv = 1.0 / mix(rd, vec3(1e-6), vec3(lessThan(abs(rd), vec3(1e-6))));
      vec3 b0 = (vec3(uBox.x, -1.0, uBox.y) - uCamPos) * inv;
      vec3 b1 = (vec3(uBox.z, uBoxTop, uBox.w) - uCamPos) * inv;
      vec3 tn = min(b0, b1);
      vec3 tf = max(b0, b1);
      float ta = max(max(max(tn.x, tn.y), tn.z), 0.0);
      float tb = min(min(min(tf.x, tf.y), tf.z), t);
      float seg = max(tb - ta, 0.0);
      // 光学厚度：均匀霾 + 贴近海面的高度雾（沿视线解析积分 ∫exp(-y/H)dt）
      float ya = max(uCamPos.y + rd.y * ta, 0.0);
      float yb = max(uCamPos.y + rd.y * tb, 0.0);
      float dy = rd.y;
      float H = uFogHeight;
      float hInt = seg <= 0.0 ? 0.0 : abs(dy) > 1e-3 ? H / dy * (exp(-ya / H) - exp(-yb / H)) : seg * exp(-ya / H);
      float od = uHazeDensity * seg + uFogDensity * max(hInt, 0.0);
      // 蓝光散射得更多：远处偏蓝
      vec3 T = exp(-od * vec3(0.62, 0.8, 1.0));
      float mu = max(dot(rd, normalize(uSun)), 0.0);
      vec3 inscatter = uHaze * (0.85 + 0.15 * rd.y) + uSunColor * (pow(mu, 8.0) * 0.55 + pow(mu, 32.0) * 0.6);
      col = col * T + inscatter * (1.0 - T) * s.a;
    }
    // 云（预乘，没有云时绑定的是透射率为 1 的空纹理）叠在最上面；背景保持透明
    vec4 c = texture2D(uClouds, min(vUv * uCloudSub.xy, uCloudSub.zw));
    gl_FragColor = vec4(col * c.a + c.rgb, 1.0 - (1.0 - s.a) * c.a);
  }
`

/**
 * 环境光遮蔽（McGuire 的 Scalable Ambient Obscurance）：由深度重建视空间位置与法线，
 * 在屏幕上沿螺线取若干点，按"邻点高出切平面多少、离得多近"累加遮蔽。
 * 螺线每像素转一个角度、每个累积帧再转一次：单帧靠合成时的保边模糊，静止后由时间累积收敛。
 * 取样半径按世界尺寸给，换算到屏幕后有上下限：远看时半径不足几个像素，就按像素下限放大（并随之减弱），
 * 成片的房子之间仍有一层淡淡的压暗；贴近时不超过上限，取样不至于太散。
 * 接触阴影在同一遍里算：由表面朝主光在深度图上步进一小段，补上阴影贴图的纹素与偏移照顾不到的贴地暗影。
 * 输出：r 为遮蔽（1 = 不遮），gb 为 16 位的对数深度（供合成时的保边模糊比较，不必再读深度图），a 为接触阴影（1 = 受光）
 */
const AO_FRAG = /* glsl */ `
  ${VIEW_GLSL}
  ${IGN_GLSL}
  uniform vec2 uPx;
  uniform float uRadius;
  /** 视空间里 z = 1 处一个世界单位占的渲染像素数 */
  uniform float uPxPerUnit;
  uniform float uIntensity;
  uniform float uSeed;
  uniform float uNear;
  uniform float uFar;
  uniform vec2 uPxRange;
  uniform mat4 uProj;
  uniform sampler2D uAux;
  uniform vec3 uSunV;
  uniform float uContact;
  uniform int uContactSteps;
  varying vec2 vUv;
  vec3 viewAt(vec2 uv) { return viewPos(uv, rawDepth(uv)); }
  void main() {
    float d0 = rawDepth(vUv);
    if (d0 >= 0.99999) { gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0); return; }
    vec3 P = viewPos(vUv, d0);
    float z = -P.z;
    // 法线：每个方向取深度更接近的那一侧求差分，边缘上不会跨到别的表面
    vec3 l = viewAt(vUv - vec2(uPx.x, 0.0));
    vec3 r = viewAt(vUv + vec2(uPx.x, 0.0));
    vec3 b = viewAt(vUv - vec2(0.0, uPx.y));
    vec3 t = viewAt(vUv + vec2(0.0, uPx.y));
    vec3 dx = abs(l.z - P.z) < abs(r.z - P.z) ? P - l : r - P;
    vec3 dy = abs(b.z - P.z) < abs(t.z - P.z) ? P - b : t - P;
    vec3 N = normalize(cross(dx, dy));
    float want = uRadius * uPxPerUnit / z;
    float rpx = clamp(want, uPxRange.x, uPxRange.y);
    float R = rpx * z / uPxPerUnit;
    // 半径被像素下限放大得越多越弱；深度缓冲的精度不够分辨这个半径时（贴地平视的远处）也淡出
    float k = uIntensity * (1.0 - smoothstep(3.0, 9.0, R / uRadius));
    k *= 1.0 - smoothstep(0.04, 0.25, z * z / (uNear * 8.0e6) / R);
    float ao = 1.0;
    if (k > 0.0) {
      float phi = (ign(gl_FragCoord.xy) + uSeed) * 6.2831853;
      float sum = 0.0;
      float R2 = R * R;
      for (int i = 0; i < 10; i++) {
        float a = (float(i) + 0.5) / 10.0;
        float ang = phi + a * 6.2831853 * 3.0;
        vec3 v = viewAt(vUv + vec2(cos(ang), sin(ang)) * (a * rpx) * uPx) - P;
        float vv = dot(v, v);
        float f = max(R2 - vv, 0.0);
        sum += f * f * f * max((dot(v, N) - 0.03 * R) / (vv + 0.01 * R2), 0.0);
      }
      ao = max(0.0, 1.0 - k * 0.5 * sum * R / (R2 * R2 * R2));
    }
    // 接触阴影：长度按世界尺寸给，远到只剩两三个像素时淡出。本来就不受直射光的地方（影子里、水面）不必算
    float lit = 1.0;
    float ck = smoothstep(2.0, 6.0, uContact * uPxPerUnit / z);
    if (uContactSteps > 0 && ck > 0.0 && dot(N, uSunV) > 0.0 && textureLod(uAux, min(vUv * uSub.xy, uSub.zw), 0.0).b > 0.01) {
      float j = fract(ign(gl_FragCoord.xy) + uSeed);
      vec3 O = P + N * (uContact * 0.03 + z * 4.0e-4);
      vec4 c0 = uProj * vec4(O, 1.0);
      vec4 c1 = uProj * vec4(uSunV * uContact, 0.0);
      for (int i = 0; i < 24; i++) {
        if (i >= uContactSteps) break;
        float t = (float(i) + j) / float(uContactSteps);
        vec4 c = c0 + c1 * t;
        float gap = viewZ(rawDepth(clamp(c.xy / c.w * 0.5 + 0.5, 0.0, 1.0))) - (O.z + uSunV.z * uContact * t);
        // 比射线近、又不是近得多的（远处的物体挡在画面前面）才算挡住
        if (gap > z * 3.0e-4 && gap < uContact * 0.6) { lit = 1.0 - ck * (1.0 - t * t); break; }
      }
    }
    float key = floor(clamp(log2(z / uNear) / log2(uFar / uNear), 0.0, 1.0) * 65535.0 + 0.5);
    float hi = floor(key / 256.0);
    gl_FragColor = vec4(ao, hi / 255.0, (key - hi * 256.0) / 255.0, lit);
  }
`

/**
 * 景深（单遍散射式聚集，Gustafsson 2018）：沿黄金角螺线取样，
 * 每个样本按自己的弥散圆半径决定是否"溅"到当前像素；
 * 背景样本的弥散圆不超过当前像素的两倍，避免清晰前景被背景糊掉。
 */
const DOF_FRAG = /* glsl */ `
  #include <packing>
  uniform sampler2D uColor;
  uniform sampler2D uDepth;
  uniform vec2 uTexel;
  uniform float uNear;
  uniform float uFar;
  uniform float uFocus;
  uniform float uAperture;
  uniform float uMaxCoc;
  uniform float uRot;
  uniform vec4 uSub;
  varying vec2 vUv;
  const float GOLDEN = 2.39996323;
  float viewZ(vec2 uv) {
    float d = texture2D(uDepth, uv).r;
    // 没有几何体的地方当作远景
    return d >= 1.0 ? uFar : -perspectiveDepthToViewZ(d, uNear, uFar);
  }
  // 焦点前后留一段清晰带，再平滑过渡到虚化（真实镜头的焦深极浅，沙盘上只剩一条线是清楚的）。
  // 天空不虚化：它是一片平滑的渐变，糊不糊看不出来，夜里的星星却会被摊成一个个大光斑
  float coc(float z) {
    if (z >= uFar) return 0.0;
    float d = abs(1.0 - uFocus / z);
    return min(uMaxCoc, uAperture * max(0.0, d - 0.07) * smoothstep(0.07, 0.2, d));
  }
  void main() {
    vec2 uv = min(vUv * uSub.xy, uSub.zw);
    vec4 center = texture2D(uColor, uv);
    float cz = viewZ(uv);
    float cs = coc(cz);
    vec4 acc = center;
    float tot = 1.0;
    float radius = 1.1;
    float ang = uRot;
    for (int i = 0; i < 120; i++) {
      if (radius >= uMaxCoc) break;
      vec2 tc = clamp(uv + vec2(cos(ang), sin(ang)) * uTexel * radius, vec2(0.0), uSub.zw);
      vec4 sc = texture2D(uColor, tc);
      float sz = viewZ(tc);
      float ss = coc(sz);
      if (sz > cz) ss = clamp(ss, 0.0, cs * 2.0);
      float m = smoothstep(radius - 0.5, radius + 0.5, ss);
      acc += mix(acc / tot, sc, m);
      tot += 1.0;
      ang += GOLDEN;
      radius += 1.6 / radius;
    }
    gl_FragColor = acc / tot;
  }
`

/**
 * 屏幕速度：这一帧的画面坐标与深度，换到本帧与上一帧（都不带抖动）的画面上，两者之差。
 * 场景里没有移动的刚体，速度全部来自镜头。uToCur、uToPrev 是"还原到世界再投影"合成的一个矩阵
 */
const VELOCITY_GLSL = /* glsl */ `
  ${DEPTH_GLSL}
  uniform mat4 uToCur;
  uniform mat4 uToPrev;
  vec2 velocityAt(vec2 uv, float d) {
    vec4 p = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    vec4 a = uToCur * p;
    vec4 b = uToPrev * p;
    // 上一帧在镜头背后的点没有历史：给一个必定出画的速度
    return b.w <= 0.0 ? vec2(9.0) : (a.xy / a.w - b.xy / b.w) * 0.5;
  }
`

/**
 * 时间抗锯齿与累积。镜头静止时是等权平均（收敛成超采样的成片）；镜头在动时把历史按速度重投影过来，
 * 夹进当前邻域的颜色分布（YCoCg 里的均值 ± 方差）再混合，揭露出来的地方历史自然失效，不留拖影。
 * 本帧是缩小渲染的时，用 Catmull-Rom（9 点，由双线性采样合成）放大，比双线性清晰；逐帧抖动又给历史补回亚像素的细节
 */
const ACC_FRAG = /* glsl */ `
  uniform sampler2D uPrev;
  uniform sampler2D uCur;
  uniform float uW;
  uniform float uMove;
  uniform vec2 uSize;
  varying vec2 vUv;
  ${VELOCITY_GLSL}
  vec4 catmullRom(sampler2D t, vec2 uv, vec2 hi) {
    vec2 sp = uv * uSize;
    vec2 t1 = floor(sp - 0.5) + 0.5;
    vec2 f = sp - t1;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    vec2 w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w12 = w1 + w2;
    vec2 p0 = clamp((t1 - 1.0) / uSize, vec2(0.0), hi);
    vec2 p3 = clamp((t1 + 2.0) / uSize, vec2(0.0), hi);
    vec2 p12 = clamp((t1 + w2 / w12) / uSize, vec2(0.0), hi);
    vec4 r = (textureLod(t, vec2(p0.x, p0.y), 0.0) * w0.x + textureLod(t, vec2(p12.x, p0.y), 0.0) * w12.x + textureLod(t, vec2(p3.x, p0.y), 0.0) * w3.x) * w0.y
           + (textureLod(t, vec2(p0.x, p12.y), 0.0) * w0.x + textureLod(t, vec2(p12.x, p12.y), 0.0) * w12.x + textureLod(t, vec2(p3.x, p12.y), 0.0) * w3.x) * w12.y
           + (textureLod(t, vec2(p0.x, p3.y), 0.0) * w0.x + textureLod(t, vec2(p12.x, p3.y), 0.0) * w12.x + textureLod(t, vec2(p3.x, p3.y), 0.0) * w3.x) * w3.y;
    return max(r, 0.0);
  }
  // 在压缩过亮度的 YCoCg 里比较与混合：过亮的像素不会独占平均，色度的范围也收得更紧
  vec3 enc(vec3 c) {
    c /= 1.0 + max(c.r, max(c.g, c.b));
    return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
  }
  vec3 dec(vec3 c) {
    vec3 r = max(vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z), 0.0);
    return r / max(1.0 - max(r.r, max(r.g, r.b)), 1e-3);
  }
  void main() {
    vec4 cur = uSub.x < 0.999 ? catmullRom(uCur, vUv * uSub.xy, uSub.zw) : textureLod(uCur, vUv, 0.0);
    if (uMove < 0.5) {
      gl_FragColor = mix(textureLod(uPrev, vUv, 0.0), cur, uW);
      return;
    }
    vec2 px = 1.0 / uSize;
    vec3 m1 = vec3(0.0);
    vec3 m2 = vec3(0.0);
    vec2 al = vec2(1.0, 0.0);
    // 速度取邻域里最近的那一点：轮廓外沿的一圈像素跟着前景走，边缘的抗锯齿才不会丢
    float near = 1.0;
    vec2 at = vUv;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j)) * px;
      vec2 suv = clamp(vUv * uSub.xy + o, vec2(0.0), uSub.zw);
      vec4 c = textureLod(uCur, suv, 0.0);
      vec3 e = enc(c.rgb);
      m1 += e;
      m2 += e * e;
      al = vec2(min(al.x, c.a), max(al.y, c.a));
      float d = textureLod(uDepth, suv, 0.0).r;
      if (d < near) { near = d; at = suv / uSub.xy; }
    }
    m1 /= 9.0;
    vec3 sig = sqrt(max(m2 / 9.0 - m1 * m1, 0.0)) * 1.25 + 1e-4;
    vec2 h = vUv - velocityAt(at, near);
    if (any(lessThan(h, vec2(0.0))) || any(greaterThan(h, vec2(1.0)))) { gl_FragColor = cur; return; }
    vec4 hist = catmullRom(uPrev, h, vec2(1.0));
    // 历史朝均值方向裁到盒子表面（不是逐分量夹住，色相不会跑）
    vec3 dv = enc(hist.rgb) - m1;
    vec3 q = abs(dv / sig);
    vec3 hc = m1 + dv / max(1.0, max(q.x, max(q.y, q.z)));
    gl_FragColor = vec4(dec(mix(hc, enc(cur.rgb), uW)), mix(clamp(hist.a, al.x, al.y), cur.a, uW));
  }
`

/** 运动模糊：沿屏幕速度取样，长度相当于快门打开的时间（与帧率无关）。只在镜头动时画 */
const BLUR_FRAG = /* glsl */ `
  uniform sampler2D uSrc;
  uniform vec2 uSize;
  uniform float uShutter;
  uniform int uTaps;
  uniform float uSeed;
  varying vec2 vUv;
  ${VELOCITY_GLSL}
  ${IGN_GLSL}
  void main() {
    vec4 c0 = textureLod(uSrc, vUv, 0.0);
    float d0 = rawDepth(vUv);
    vec2 v = velocityAt(vUv, d0) * uShutter;
    // 最长不过画面高度的 3%：快速甩动时仍看得清走到了哪里
    float l = length(v * uSize) / uSize.y;
    if (l > 1.0) v = vec2(0.0);
    v *= min(1.0, 0.03 / max(l, 1e-6));
    if (length(v * uSize) < 0.75) { gl_FragColor = c0; return; }
    float j = fract(ign(gl_FragCoord.xy) + uSeed) - 0.5;
    vec4 acc = c0;
    float w = 1.0;
    for (int i = 0; i < 16; i++) {
      if (i >= uTaps) break;
      vec2 uv = vUv + v * ((float(i) + 0.5 + j) / float(uTaps) - 0.5);
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
      // 近得多的物体不溅到它后面静得多的地方上
      float k = smoothstep(0.35, 0.8, (1.0 - d0) / max(1.0 - rawDepth(uv), 1e-7));
      acc += textureLod(uSrc, uv, 0.0) * k;
      w += k;
    }
    gl_FragColor = acc / w;
  }
`

/** 泛光：逐级 4 点双线性降采样（首级带柔和阈值），再 9 点帐篷滤波逐级升采样叠加 */
const DOWN_FRAG = /* glsl */ `
  uniform sampler2D uSrc;
  uniform vec2 uTexel;
  uniform float uFirst;
  varying vec2 vUv;
  void main() {
    vec2 o = uTexel;
    vec4 a = texture2D(uSrc, vUv + vec2(-o.x, -o.y));
    vec4 b = texture2D(uSrc, vUv + vec2(o.x, -o.y));
    vec4 d = texture2D(uSrc, vUv + vec2(-o.x, o.y));
    vec4 e = texture2D(uSrc, vUv + vec2(o.x, o.y));
    vec4 c = (a + b + d + e) * 0.25;
    if (uFirst > 0.5) {
      // Karis 平均：按 1/(1+亮度) 加权，单个过亮的像素（水面闪点）不会炸成逐帧跳动的光斑
      vec4 w = 1.0 / (1.0 + vec4(max(a.r, max(a.g, a.b)), max(b.r, max(b.g, b.b)), max(d.r, max(d.g, d.b)), max(e.r, max(e.g, e.b))));
      c = (a * w.x + b * w.y + d * w.z + e * w.w) / (w.x + w.y + w.z + w.w);
      // 柔和阈值：只让偏亮的部分进入泛光，暗部不发雾
      float l = max(c.r, max(c.g, c.b));
      float k = clamp((l - 0.55) / 0.6, 0.0, 1.0);
      c.rgb *= k * k;
    }
    gl_FragColor = c;
  }
`

const UP_FRAG = /* glsl */ `
  uniform sampler2D uSrc;
  uniform sampler2D uBase;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec2 o = uTexel;
    vec4 s = texture2D(uSrc, vUv) * 4.0;
    s += (texture2D(uSrc, vUv + vec2(-o.x, 0.0)) + texture2D(uSrc, vUv + vec2(o.x, 0.0))
        + texture2D(uSrc, vUv + vec2(0.0, -o.y)) + texture2D(uSrc, vUv + vec2(0.0, o.y))) * 2.0;
    s += texture2D(uSrc, vUv + vec2(-o.x, -o.y)) + texture2D(uSrc, vUv + vec2(o.x, -o.y))
       + texture2D(uSrc, vUv + vec2(-o.x, o.y)) + texture2D(uSrc, vUv + vec2(o.x, o.y));
    gl_FragColor = s / 16.0 + texture2D(uBase, vUv);
  }
`

/**
 * 终合成：色差 → 泛光与胶片光晕 → 白平衡、曝光 → 黑白转换 → AgX（饱和度、反差）
 * → 分离色调（暗部/亮部偏色）→ 褪色 → 暗角 → 胶片颗粒。参数见 looks.ts。
 * 全程预乘 alpha：沙盘浮在页面上，色调映射前先除掉 alpha。
 */
const FINAL_FRAG = /* glsl */ `
  uniform sampler2D uSrc;
  uniform sampler2D uBloom;
  uniform float uBloomAmt;
  uniform float uExposure;
  uniform float uSat;
  uniform float uContrast;
  uniform vec3 uShadowTint;
  uniform vec3 uHighTint;
  uniform float uVignette;
  uniform float uGrain;
  uniform float uGrainSize;
  uniform float uSeed;
  uniform vec2 uRes;
  uniform vec3 uWB;
  uniform float uFade;
  uniform float uMono;
  uniform vec3 uMonoMix;
  uniform float uHalation;
  uniform float uAberration;
  uniform float uNight;
  varying vec2 vUv;
  ${NOISE_GLSL}

  const mat3 LIN_SRGB_TO_REC2020 = mat3(
    vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  const mat3 REC2020_TO_LIN_SRGB = mat3(
    vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const mat3 AGX_IN = mat3(
    vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 AGX_OUT = mat3(
    vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  vec3 agxContrast(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  }
  vec3 agx(vec3 c) {
    c = AGX_IN * (LIN_SRGB_TO_REC2020 * c);
    c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
    c = agxContrast(c);
    // 观感（在 AgX 的显示编码空间里调）：饱和度与反差
    float l = luminance(c);
    c = l + uSat * (c - l);
    c = 0.5 + (c - 0.5) * uContrast;
    c = AGX_OUT * c;
    c = pow(max(c, 0.0), vec3(2.2));
    return clamp(REC2020_TO_LIN_SRGB * c, 0.0, 1.0);
  }
  void main() {
    vec4 s = texture2D(uSrc, vUv);
    // 色差：越往边角红、蓝两通道沿径向错开越多
    if (uAberration > 0.0) {
      vec2 off = (vUv - 0.5) * 2.0 * uAberration / uRes;
      s.r = texture2D(uSrc, vUv - off).r;
      s.b = texture2D(uSrc, vUv + off).b;
    }
    vec3 b = texture2D(uBloom, vUv).rgb;
    // 光晕：亮处穿过乳剂、被片基反射回来，只曝红层（和部分绿层）
    vec3 glow = b * uBloomAmt + dot(b, vec3(0.333)) * uHalation * vec3(0.9, 0.22, 0.06);
    float a = s.a;
    vec3 c = s.rgb + glow;
    a = clamp(a + dot(glow, vec3(0.333)), 0.0, 1.0);
    if (a <= 0.0005) { gl_FragColor = vec4(0.0); return; }
    c /= a;
    // 暗角：边角稍压曝光
    vec2 q = vUv - 0.5;
    q.x *= uRes.x / uRes.y;
    float v = 1.0 - uVignette * smoothstep(0.35, 1.05, length(q));
    c *= uWB;
    // 黑白：在场景线性空间按通道权重转灰（相当于镜头前加滤色镜）
    c = mix(c, vec3(dot(c, uMonoMix)), uMono);
    // 夜视（Purkinje）：暗处色彩褪去、偏蓝；灯火这类亮处保持原色
    if (uNight > 0.0) {
      float ln = luminance(c);
      // 按曝光后的亮度判断明暗
      c = mix(c, vec3(ln) * vec3(0.78, 0.9, 1.2), uNight * 0.4 * (1.0 - smoothstep(0.04, 0.35, ln * uExposure)));
    }
    /*@tone*/
    // 分离色调：暗部与亮部各自偏色
    float l = luminance(c);
    c *= mix(uShadowTint, uHighTint, smoothstep(0.02, 0.6, l));
    // 褪色：黑位抬起，高光略压
    c = uFade + c * (1.0 - uFade * 1.4);
    /*@finish*/
    // 胶片颗粒（中间调最明显），兼做去色带抖动；颗粒大于 1 像素时用平滑值噪声
    vec2 gp = gl_FragCoord.xy / uGrainSize;
    float n = uGrainSize > 1.01
      ? (vnoise(gp + uSeed * 17.3) + vnoise(gp * 1.37 + uSeed * 5.1) - 1.0) * 1.6
      : hash12(gl_FragCoord.xy + uSeed * 97.0) + hash12(gl_FragCoord.xy * 1.37 + uSeed * 31.0) - 1.0;
    c += n * (uGrain * (0.25 + l * (1.0 - l) * 3.0) + 1.0 / 255.0) * sqrt(max(c, 0.0));
    gl_FragColor = vec4(max(c, 0.0) * a, a);
    #include <colorspace_fragment>
  }
`

const ONE = new THREE.Vector4(1, 1, 1, 1)

/** 云层：半分辨率步进到自己的目标里（预乘），合成时叠加 */
export interface CloudLayer {
  readonly texture: THREE.Texture
  /** 本帧实际画到的子区域（同 uSub 的格式） */
  readonly sub: THREE.Vector4
  /** frame：累积帧序号（0 表示镜头刚动），用来逐帧错开步进抖动 */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, frame: number, sub: THREE.Vector4): void
}

const hdr = (w = 1, h = 1) =>
  new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })

const near = (a: THREE.Matrix4, b: THREE.Matrix4) => a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 1e-5)

export class PostPipeline {
  readonly sceneRT: THREE.WebGLRenderTarget
  private hdrRT = hdr()
  private dofRT = hdr()
  private acc = [hdr(), hdr()]
  private accIdx = 0
  private bloomRTs: THREE.WebGLRenderTarget[] = []
  private bloomUp: THREE.WebGLRenderTarget[] = []
  readonly comp: THREE.ShaderMaterial
  private dof: THREE.ShaderMaterial
  private accMat: THREE.ShaderMaterial
  private down: THREE.ShaderMaterial
  private up: THREE.ShaderMaterial
  private final: THREE.ShaderMaterial
  private fs = new FullscreenPass()
  /** 空纹理：rgb 0、alpha 1（没有云时透射率为 1；当泛光输入时只读 rgb） */
  private empty = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  /** 已累积的帧数（0 表示下一帧从头开始） */
  samples = 0
  private w = 1
  private h = 1
  private lastView = new THREE.Matrix4()
  private lastProj = new THREE.Matrix4()
  private lastFocus = 0
  private lastAperture = 0
  private jitterIdx = 0
  /** 累积上限：水面、云在动，历史只保留最近这么多帧 */
  private maxSamples = 12
  private bloomLevels = 6
  /** 上一帧的渲染缩放：变了就重新累积（不把低清帧混进成片） */
  private lastScale = 1
  /** 上一帧实际渲染的子区域（uSub 的格式）：在场景深度图上取样的外部 pass（自动对焦）要用 */
  readonly sub = new THREE.Vector4(1, 1, 1, 1)

  private style: PostStyle = FILM
  /** 镜头这一帧、上一帧在动 */
  private moving = false
  private wasMoving = false
  private frame = 0
  private lastTime = 0
  private curVP = new THREE.Matrix4()
  private prevVP = new THREE.Matrix4()
  private blur: THREE.ShaderMaterial
  private ao: THREE.ShaderMaterial
  private aoRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  private look: Look = LOOKS[0].look
  /** 系统设了"减少动态效果"：不加运动模糊 */
  private calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor() {
    installGBuffer()
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, count: 2 })
    this.sceneRT.textures[1].type = THREE.UnsignedByteType
    this.sceneRT.depthTexture = new THREE.DepthTexture(1, 1)
    this.sceneRT.depthTexture.type = THREE.UnsignedIntType
    this.empty.needsUpdate = true
    const mat = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false })
    this.comp = mat(compositeFrag(FILM), {
      uScene: { value: this.sceneRT.texture },
      uClouds: { value: this.empty },
      uCloudSub: { value: new THREE.Vector4(1, 1, 1, 1) },
      uDepth: { value: this.sceneRT.depthTexture },
      uInvProj: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uHaze: { value: new THREE.Color('#a9c6e4') },
      uHazeDensity: { value: 0.0026 },
      uFogDensity: { value: 0.035 },
      uFogHeight: { value: 0.5 },
      uBox: { value: new THREE.Vector4(-1e4, -1e4, 1e4, 1e4) },
      uBoxTop: { value: 10 },
      uSub: { value: this.sub },
      uAO: { value: this.aoRT.texture },
      uAoAmt: { value: 0 },
      uAoPx: { value: new THREE.Vector2() },
      uAoKey: { value: 1 },
      uMetre: { value: 1 },
      uInkPx: { value: new THREE.Vector2() },
      uNight: { value: 0 },
      uAux: { value: this.sceneRT.textures[1] },
      uProj: { value: new THREE.Matrix4() },
      uSsrSteps: { value: 0 },
      uSeed: { value: 0 },
    })
    // 读场景深度、逐帧错开取样的几道共用合成的那几个 uniform（同一个对象，只写一次）
    const { uDepth, uSub, uInvProj, uProj, uAux, uSeed } = this.comp.uniforms
    this.ao = mat(AO_FRAG, {
      uDepth, uSub, uInvProj, uProj, uAux, uSeed,
      uPx: { value: new THREE.Vector2() },
      uRadius: { value: 1 },
      uPxPerUnit: { value: 1 },
      uIntensity: { value: 1 },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uPxRange: { value: new THREE.Vector2(4, 160) },
      uSunV: { value: new THREE.Vector3() },
      uContact: { value: 0 },
      uContactSteps: { value: 0 },
    })
    this.dof = mat(DOF_FRAG, {
      uColor: { value: this.hdrRT.texture },
      uDepth: { value: this.sceneRT.depthTexture },
      uTexel: { value: new THREE.Vector2() },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uFocus: { value: 50 },
      uAperture: { value: 0 },
      uMaxCoc: { value: 16 },
      uRot: { value: 0 },
      uSub: { value: this.sub },
    })
    // 重投影用的一组 uniform，时间抗锯齿与运动模糊共用
    const velocity = { uDepth, uSub, uToCur: { value: new THREE.Matrix4() }, uToPrev: { value: new THREE.Matrix4() }, uSize: { value: new THREE.Vector2(1, 1) } }
    this.accMat = mat(ACC_FRAG, { ...velocity, uPrev: { value: null }, uCur: { value: null }, uW: { value: 1 }, uMove: { value: 0 } })
    this.blur = mat(BLUR_FRAG, { ...velocity, uSrc: { value: null }, uShutter: { value: 0 }, uTaps: { value: 0 }, uSeed })
    this.down = mat(DOWN_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } })
    this.up = mat(UP_FRAG, { uSrc: { value: null }, uBase: { value: null }, uTexel: { value: new THREE.Vector2() } })
    this.final = mat(finalFrag(FILM), {
      uSrc: { value: null },
      uBloom: { value: this.empty },
      uBloomAmt: { value: 0.08 },
      uExposure: { value: 1.35 },
      uSat: { value: 1.12 },
      uContrast: { value: 1.22 },
      uShadowTint: { value: new THREE.Color(0.97, 0.99, 1.04) },
      uHighTint: { value: new THREE.Color(1.03, 1.0, 0.96) },
      uVignette: { value: 0.28 },
      uGrain: { value: 0.035 },
      uGrainSize: { value: 1 },
      uSeed: { value: 0 },
      uRes: { value: new THREE.Vector2(1, 1) },
      uWB: { value: new THREE.Vector3(1, 1, 1) },
      uFade: { value: 0 },
      uMono: { value: 0 },
      uMonoMix: { value: new THREE.Vector3(0.2126, 0.7152, 0.0722) },
      uHalation: { value: 0 },
      uAberration: { value: 0 },
      uNight: this.comp.uniforms.uNight,
    })
    this.final.toneMapped = false
  }

  /** 换画风：合成与终合成换上它的着色片段，观感里的鲜明度也随画风 */
  setStyle(style: PostStyle) {
    if (style === this.style) return
    this.style = style
    this.comp.fragmentShader = compositeFrag(style)
    this.final.fragmentShader = finalFrag(style)
    this.comp.needsUpdate = this.final.needsUpdate = true
    this.setLook(this.look)
    this.reset()
  }

  /** 观感只影响终合成，不需要重新累积 */
  setLook(k: Look) {
    const u = this.final.uniforms
    this.look = k
    u.uExposure.value = this.exposure
    u.uSat.value = k.saturation * this.style.grade.saturation
    u.uContrast.value = this.contrast
    u.uShadowTint.value.setRGB(...k.shadowTint)
    u.uHighTint.value.setRGB(...k.highTint)
    u.uVignette.value = k.vignette
    u.uGrain.value = k.grain
    u.uGrainSize.value = k.grainSize
    u.uBloomAmt.value = k.bloom
    u.uWB.value.set(...whiteBalance(k.temp))
    u.uFade.value = k.fade
    u.uMono.value = k.mono
    u.uMonoMix.value.set(...k.monoMix)
    u.uHalation.value = k.halation
    this.applyAberration()
  }
  /** 色差按 1000 像素高归一，换分辨率时观感不变 */
  private applyAberration() {
    this.final.uniforms.uAberration.value = (this.look.aberration * this.h) / 1000
  }
  /**
   * 环境光遮蔽与接触阴影。radius：遮蔽的取样半径（世界单位）；intensity：强度；amount：压暗的比例 0~1；
   * contact：接触阴影的长度（世界单位）
   */
  setAO(o: { radius: number; intensity: number; amount: number; contact: number }) {
    const u = this.ao.uniforms
    u.uRadius.value = o.radius
    u.uIntensity.value = o.intensity
    u.uContact.value = o.contact
    this.comp.uniforms.uAoAmt.value = o.amount
    this.reset()
  }
  /** 曝光补偿（昼夜：夜里提亮），乘在观感的曝光上；只影响终合成，不打断累积 */
  private exposureComp = 1
  private get exposure() {
    return 1.35 * 2 ** this.look.ev * this.exposureComp * this.style.grade.exposure
  }
  private get contrast() {
    const g = this.style.grade
    return this.look.contrast * g.contrast * (1 - g.nightSoft * this.final.uniforms.uNight.value)
  }
  setExposureComp(c: number, night = 0) {
    this.exposureComp = c
    this.final.uniforms.uExposure.value = this.exposure
    this.final.uniforms.uNight.value = night
    this.final.uniforms.uContrast.value = this.contrast
  }

  /** 画质：MSAA、泛光级数、累积上限、反射与接触阴影的步数、运动模糊的取样数（尺寸由调用方随后 setSize） */
  setQuality(q: Quality, maxMsaa: number) {
    const msaa = Math.min(q.msaa, maxMsaa)
    if (this.sceneRT.samples !== msaa) {
      this.sceneRT.samples = msaa
      // 释放旧的 GPU 资源，下次使用时按新的采样数重建
      this.sceneRT.dispose()
    }
    this.maxSamples = q.accumulate
    this.bloomLevels = q.bloomLevels
    this.comp.uniforms.uSsrSteps.value = q.reflectSteps
    this.ao.uniforms.uContactSteps.value = q.contactSteps
    this.blur.uniforms.uTaps.value = q.blurTaps
  }

  setSize(w: number, h: number) {
    if (w === this.w && h === this.h && this.bloomRTs.length === this.bloomLevels) return
    this.w = w
    this.h = h
    this.sceneRT.setSize(w, h)
    for (const rt of [this.hdrRT, this.dofRT, this.aoRT, ...this.acc]) rt.setSize(w, h)
    for (const rt of [...this.bloomRTs, ...this.bloomUp]) rt.dispose()
    this.bloomRTs = []
    this.bloomUp = []
    let bw = w
    let bh = h
    for (let i = 0; i < this.bloomLevels; i++) {
      bw = Math.max(1, bw >> 1)
      bh = Math.max(1, bh >> 1)
      this.bloomRTs.push(hdr(bw, bh))
      this.bloomUp.push(hdr(bw, bh))
    }
    this.final.uniforms.uRes.value.set(w, h)
    this.dof.uniforms.uTexel.value.set(1 / w, 1 / h)
    this.accMat.uniforms.uSize.value.set(w, h)
    this.applyAberration()
    this.reset()
  }

  /**
   * 出第一帧之前把着色器都编译好（驱动在后台并行编译，不占主线程）：场景的材质、后期各道，外加 extra 里的全屏材质。
   * 着色器按画到哪里（线性的中间目标还是画布）分别编译，所以要先换上真正的渲染目标，否则首帧又得同步重编一遍
   */
  async warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, extra: THREE.Material[] = []) {
    const passes = [this.comp, this.dof, this.accMat, this.blur, this.down, this.up, this.ao, ...extra]
    const prev = renderer.getRenderTarget()
    renderer.setRenderTarget(this.sceneRT)
    const jobs = [renderer.compileAsync(scene, camera), ...passes.map((m) => this.fs.compile(renderer, m))]
    renderer.setRenderTarget(null)
    jobs.push(this.fs.compile(renderer, this.final))
    renderer.setRenderTarget(prev)
    await Promise.all(jobs).catch(() => undefined)
  }

  /** 场景、光照或参数变了：静止的画面丢掉累积的历史从头来；镜头在动时历史照用，变化由时间抗锯齿的裁剪吸收 */
  reset() {
    this.samples = 0
  }

  /**
   * 镜头（位置、朝向、投影）是否变了；变了就重新累积。
   * 位置与朝向留 1e-5 的容差（约百分之几个像素）：停住的镜头每帧仍要过一遍落地约束，末几位小数会来回跳，
   * 逐位比较会把它一直当成在动，画面就停在低分辨率、不累积的状态。比的是上次认定的位置，慢慢挪也不会漏。
   */
  cameraChanged(camera: THREE.PerspectiveCamera) {
    camera.updateMatrixWorld()
    if (near(this.lastView, camera.matrixWorld) && this.lastProj.equals(camera.projectionMatrix)) return false
    this.lastView.copy(camera.matrixWorld)
    this.lastProj.copy(camera.projectionMatrix)
    this.samples = 0
    this.moving = true
    return true
  }

  /**
   * 渲染一帧（先调用 cameraChanged）。云在场景渲染之后、合成之前步进（它要读场景深度）。
   * `focus`：对焦点的视空间深度；`aperture`：弥散圆强度（像素，按 1000 像素高归一）；
   * `scale`：渲染缩放（动态分辨率，镜头移动时小于 1）。
   */
  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    focus: number,
    aperture: number,
    clouds: CloudLayer | null,
    timer?: GpuTimer,
    scale = 1,
  ) {
    // 缩放变了（开始移动 / 停下）：从头累积
    if (scale !== this.lastScale) this.samples = 0
    this.lastScale = scale
    const sw = Math.max(1, Math.round(this.w * scale))
    const sh = Math.max(1, Math.round(this.h * scale))
    this.sub.set(sw / this.w, sh / this.h, (sw - 0.5) / this.w, (sh - 0.5) / this.h)
    for (const rt of [this.sceneRT, this.hdrRT, this.dofRT, this.aoRT]) {
      rt.viewport.set(0, 0, sw, sh)
      rt.scissor.set(0, 0, sw, sh)
      rt.scissorTest = scale < 1
    }
    // 焦点或光圈变了也要重新累积（景深关着时焦点怎么变都不影响画面）
    if (aperture !== this.lastAperture || (aperture > 0 && Math.abs(focus - this.lastFocus) > focus * 0.002)) this.samples = 0
    this.lastFocus = focus
    this.lastAperture = aperture
    const n = this.samples
    // 重投影：镜头在动，或刚停下的第一帧（把移动中攒下的历史接过来，停下的一刻不闪）
    const reproject = this.moving || (this.wasMoving && n === 0)
    // 逐帧错开取样的序号：移动中 samples 总是 0，另数
    const seq = this.moving ? ++this.frame % 64 : n
    const now = performance.now()
    const dt = Math.min(0.1, Math.max(1 / 240, (now - this.lastTime) / 1000))
    this.lastTime = now
    this.prevVP.copy(this.curVP)
    this.curVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse.copy(camera.matrixWorld).invert())
    // 亚像素抖动（Halton 2,3），以实际渲染的像素计；静止的第一帧不加，拖动滑块时每帧都是第一帧，画面才稳
    if (n > 0 || reproject) {
      this.jitterIdx = (this.jitterIdx + 1) % 32
      camera.setViewOffset(this.w, this.h, (halton(this.jitterIdx + 1, 2) - 0.5) / scale, (halton(this.jitterIdx + 1, 3) - 0.5) / scale, this.w, this.h)
    }

    timer?.begin('场景（含阴影）')
    renderer.setRenderTarget(this.sceneRT)
    renderer.render(scene, camera)

    const cu = this.comp.uniforms
    cu.uInvProj.value.copy(camera.projectionMatrixInverse)
    cu.uCamWorld.value.copy(camera.matrixWorld)
    cu.uCamPos.value.setFromMatrixPosition(camera.matrixWorld)
    cu.uProj.value.copy(camera.projectionMatrix)
    cu.uSeed.value = (seq * 0.61803398875) % 1
    // 线宽约一个像素（按 1000 像素高归一），高分屏上同样粗细
    const ink = Math.max(1, (1.15 * sh) / 1000)
    cu.uInkPx.value.set(ink / this.w, ink / this.h)
    timer?.begin('遮蔽与接触阴影')
    const au = this.ao.uniforms
    au.uPx.value.set(1 / sw, 1 / sh)
    au.uPxPerUnit.value = (sh / 2) * camera.projectionMatrix.elements[5]
    au.uSunV.value.copy(cu.uSun.value).transformDirection(camera.matrixWorldInverse)
    au.uNear.value = camera.near
    au.uFar.value = camera.far
    au.uPxRange.value.set(4 * scale * (this.h / 1000), 150 * scale * (this.h / 1000))
    this.fs.render(renderer, this.ao, this.aoRT)
    cu.uAoPx.value.set(1 / this.w, 1 / this.h)
    // 保边模糊的深度门限：相对深度差约 3% 时权重降到零（对数深度的 16 位编码）
    cu.uAoKey.value = Math.log2(camera.far / camera.near) / (65535 * Math.log2(1.03))
    timer?.begin('体积云')
    clouds?.render(renderer, camera, n, this.sub)
    cu.uClouds.value = clouds ? clouds.texture : this.empty
    cu.uCloudSub.value.copy(clouds ? clouds.sub : ONE)
    timer?.begin('反射与空气透视')
    this.fs.render(renderer, this.comp, this.hdrRT)
    if (camera.view?.enabled) camera.clearViewOffset()

    // 景深关着时直接累积合成结果
    let cur = this.hdrRT
    if (aperture > 0) {
      const du = this.dof.uniforms
      du.uNear.value = camera.near
      du.uFar.value = camera.far
      du.uFocus.value = focus
      // 弥散圆以实际渲染的像素计：缩小渲染时半径同比缩小（景深的开销随缩放四次方下降）
      const k = (this.h / 1000) * scale
      du.uAperture.value = aperture * k
      du.uMaxCoc.value = Math.max(1.5, 18 * k)
      du.uRot.value = seq * 2.39996323 * 0.37 + (seq % 2) * 1.3
      timer?.begin('景深')
      this.fs.render(renderer, this.dof, this.dofRT)
      cur = this.dofRT
    }

    timer?.begin('时间抗锯齿')
    // 静止时是 1/n 的等权平均，上限之后变成指数滑动平均（动的东西不会拖影太久）；移动中新的一帧占一成多
    const prev = this.acc[this.accIdx]
    const next = this.acc[1 - this.accIdx]
    this.accMat.uniforms.uPrev.value = prev.texture
    this.accMat.uniforms.uCur.value = cur.texture
    this.accMat.uniforms.uMove.value = reproject ? 1 : 0
    if (reproject) {
      const { uToCur, uToPrev } = this.accMat.uniforms
      uToCur.value.multiplyMatrices(cu.uCamWorld.value, cu.uInvProj.value)
      uToPrev.value.multiplyMatrices(this.prevVP, uToCur.value)
      uToCur.value.premultiply(this.curVP)
    }
    this.accMat.uniforms.uW.value = this.moving ? 0.12 : reproject ? 0.4 : 1 / Math.min(n + 1, this.maxSamples)
    this.fs.render(renderer, this.accMat, next)
    this.accIdx = 1 - this.accIdx
    this.samples = n + 1

    // 运动模糊：快门 1/120 秒（60 帧下半开）。结果写进 hdrRT——它的内容到这里已经用完
    let image = next.texture
    if (this.moving && this.blur.uniforms.uTaps.value > 0 && this.style.optics && !this.calm) {
      timer?.begin('运动模糊')
      this.hdrRT.viewport.set(0, 0, this.w, this.h)
      this.hdrRT.scissorTest = false
      const bu = this.blur.uniforms
      bu.uSrc.value = image
      bu.uShutter.value = 1 / 120 / dt
      this.fs.render(renderer, this.blur, this.hdrRT)
      image = this.hdrRT.texture
    }
    this.wasMoving = this.moving
    this.moving = false

    let bloom: THREE.Texture = this.empty
    if (this.style.optics) {
      timer?.begin('泛光')
      bloom = this.renderBloom(renderer, image)
    }

    timer?.begin('调色与输出')
    const fu = this.final.uniforms
    fu.uSrc.value = image
    fu.uBloom.value = bloom
    fu.uSeed.value = (fu.uSeed.value + 1) % 64
    this.fs.render(renderer, this.final, null)
  }

  /** 泛光：逐级缩小再逐级放大相加，返回最大的一级 */
  private renderBloom(renderer: THREE.WebGLRenderer, image: THREE.Texture): THREE.Texture {
    let src: THREE.Texture = image
    for (let i = 0; i < this.bloomRTs.length; i++) {
      const rt = this.bloomRTs[i]
      this.down.uniforms.uSrc.value = src
      this.down.uniforms.uTexel.value.set(0.5 / rt.width, 0.5 / rt.height)
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0
      this.fs.render(renderer, this.down, rt)
      src = rt.texture
    }
    let upSrc = this.bloomRTs[this.bloomRTs.length - 1].texture
    for (let i = this.bloomRTs.length - 2; i >= 0; i--) {
      const rt = this.bloomUp[i]
      this.up.uniforms.uSrc.value = upSrc
      this.up.uniforms.uBase.value = this.bloomRTs[i].texture
      this.up.uniforms.uTexel.value.set(1 / this.bloomRTs[i + 1].width, 1 / this.bloomRTs[i + 1].height)
      this.fs.render(renderer, this.up, rt)
      upSrc = rt.texture
    }
    return upSrc
  }

  dispose() {
    for (const rt of [this.sceneRT, this.hdrRT, this.dofRT, this.aoRT, ...this.acc, ...this.bloomRTs, ...this.bloomUp]) rt.dispose()
    for (const m of [this.comp, this.ao, this.dof, this.accMat, this.blur, this.down, this.up, this.final]) m.dispose()
    this.fs.dispose()
    this.empty.dispose()
  }
}

function halton(i: number, b: number) {
  let f = 1
  let r = 0
  while (i > 0) {
    f /= b
    r += f * (i % b)
    i = Math.floor(i / b)
  }
  return r
}
