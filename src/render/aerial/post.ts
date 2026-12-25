import * as THREE from 'three'
import { FS_VERT, FullscreenPass } from './fullscreen'
import { NOISE_GLSL } from './glsl'
import type { GpuTimer } from './gpuTimer'
import { whiteBalance, type Look, type Quality } from './looks'

/**
 * 后期管线：
 * 场景（HDR + MSAA + 深度）→ 空气透视与体积云合成 → 景深 → 时间累积 → 泛光 → 色调映射与调色 → 屏幕。
 *
 * 镜头静止时逐帧累积：每帧给投影加亚像素抖动、给景深采样换一个旋转角，
 * 画面在几秒内收敛成超采样、散景柔顺的"成片"；镜头一动就从单帧重新开始。
 *
 * 动态分辨率：镜头移动时场景、云、合成、景深只画到渲染目标左下角的一块（scale 倍），
 * 累积时用 Catmull-Rom 放大到全分辨率；静止时回到 scale 1 重新累积。
 * 渲染目标始终是全尺寸，只改视口，切换缩放不必重新分配显存。
 * 彩绘（构造参数 paint，聚落沙盘用）：合成时按深度勾墨线、铺水彩的浓淡，调色时加反差与纸纹。
 *
 * uSub：(纹理坐标缩放 xy, 可采样的最大纹理坐标 zw)，避免双线性采样读到子区域外的旧像素。
 */

/** 空气透视（均匀霾 + 贴海面的高度雾）+ 云（预乘）叠加，输出线性 HDR */
const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D uScene;
  uniform sampler2D uClouds;
  uniform vec4 uCloudSub;
  uniform sampler2D uDepth;
  uniform mat4 uInvProj;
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
  uniform vec4 uSub;
  uniform sampler2D uAO;
  uniform float uAoAmt;
  uniform vec2 uAoPx;
  uniform float uAoKey;
  varying vec2 vUv;
  float aoKey(vec4 c) { return c.g * 65280.0 + c.b * 255.0; }
  #ifdef PAINT
  ${NOISE_GLSL}
  /** 一米合多少世界单位；墨线的取样间隔（纹理坐标，约一线宽） */
  uniform float uMetre;
  uniform vec2 uInkPx;
  float viewDist(vec2 uv) {
    vec4 p = uInvProj * vec4(0.0, 0.0, textureLod(uDepth, clamp(uv, vec2(0.0), uSub.zw), 0.0).r * 2.0 - 1.0, 1.0);
    return -p.z / p.w;
  }
  /**
   * 墨线与水彩。深度的二阶差分除以一个像素的世界尺寸：平面上近于 0（不论多斜），折角约为 1 ~ 3，轮廓处很大。
   * 正值是凸的一侧（轮廓的近端、屋脊、墙角）画实线，负值里只有凹角画淡线——轮廓的远端不画，线宽才不会成双
   */
  vec3 paintOver(vec3 col, vec2 suv, vec3 wp) {
    float z = viewDist(suv);
    float px = 2.0 * z * uInvProj[1][1] * uInkPx.y / uSub.y;
    vec2 h = vec2(uInkPx.x, 0.0), v = vec2(0.0, uInkPx.y);
    float a = viewDist(suv + h) + viewDist(suv - h) - 2.0 * z;
    float b = viewDist(suv + v) + viewDist(suv - v) - 2.0 * z;
    float hi = max(a, b) / px;
    float lo = -min(a, b) / px;
    float leaf = smoothstep(-0.12, 0.06, (col.g - max(col.r, col.b)) / max(col.g, 1e-4));
    float ink = max(smoothstep(1.0, 3.2, hi), 0.45 * smoothstep(1.4, 3.0, lo) * (1.0 - smoothstep(5.0, 9.0, lo)));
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
  }
  #endif
  void main() {
    vec2 suv = min(vUv * uSub.xy, uSub.zw);
    vec4 s = texture2D(uScene, suv);
    vec3 col = s.rgb;
    float depth = texture2D(uDepth, suv).r;
    if (uAoAmt > 0.0 && depth < 0.9999 && s.a > 0.0) {
      // 环境光遮蔽：3×3 的保边模糊（深度相近的邻点才参与），抹掉逐像素旋转取样的噪点
      vec4 c0 = texture2D(uAO, suv);
      float k0 = aoKey(c0);
      float acc = c0.r;
      float wsum = 1.0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        if (i == 0 && j == 0) continue;
        vec4 c = textureLod(uAO, min(suv + vec2(float(i), float(j)) * uAoPx, uSub.zw), 0.0);
        float w = max(0.0, 1.0 - abs(aoKey(c) - k0) * uAoKey);
        acc += c.r * w;
        wsum += w;
      }
      // 遮蔽只该压暗环境光：直射光照亮的地方（亮的像素）少压一些，夜里的窗灯不受影响
      float lum = max(col.r, max(col.g, col.b));
      col *= mix(1.0, acc / wsum, uAoAmt * (1.0 - 0.55 * smoothstep(0.08, 0.7, lum)));
    }
    vec3 wp = vec3(0.0);
    if (depth < 0.9999) {
      // 由深度重建世界坐标
      vec2 ndc = vUv * 2.0 - 1.0;
      vec4 vp = uInvProj * vec4(ndc, depth * 2.0 - 1.0, 1.0);
      vp /= vp.w;
      wp = (uCamWorld * vec4(vp.xyz, 1.0)).xyz;
      #ifdef PAINT
      // 只画沙盘本身：底座、桌面不勾线
      if (wp.x > uBox.x && wp.x < uBox.z && wp.z > uBox.y && wp.z < uBox.w && wp.y > -0.5) col = paintOver(col, suv, wp);
      #endif
    }
    if (depth < 0.9999 && s.a > 0.0 && uHazeDensity + uFogDensity > 0.0) {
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
      // 只有落在沙盘上的像素（地表、水面）才蒙霾；桌面、底座即使视线穿过了空气柱也保持干净
      float inside = step(uBox.x, wp.x) * step(wp.x, uBox.z) * step(uBox.y, wp.z) * step(wp.z, uBox.w) * step(-0.5, wp.y);
      od *= inside;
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
 * 输出：r 为遮蔽（1 = 不遮），gb 为 16 位的对数深度（供合成时的保边模糊比较，不必再读深度图）
 */
const AO_FRAG = /* glsl */ `
  uniform sampler2D uDepth;
  uniform mat4 uInvProj;
  uniform vec4 uSub;
  uniform vec2 uPx;
  uniform float uRadius;
  uniform float uProj;
  uniform float uIntensity;
  uniform float uSeed;
  uniform float uNear;
  uniform float uFar;
  uniform vec2 uPxRange;
  varying vec2 vUv;
  float rawDepth(vec2 uv) { return textureLod(uDepth, min(uv * uSub.xy, uSub.zw), 0.0).r; }
  vec3 viewPos(vec2 uv, float d) {
    vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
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
    float want = uRadius * uProj / z;
    float rpx = clamp(want, uPxRange.x, uPxRange.y);
    float R = rpx * z / uProj;
    // 半径被像素下限放大得越多越弱；深度缓冲的精度不够分辨这个半径时（贴地平视的远处）也淡出
    float k = uIntensity * (1.0 - smoothstep(3.0, 9.0, R / uRadius));
    k *= 1.0 - smoothstep(0.04, 0.25, z * z / (uNear * 8.0e6) / R);
    float ao = 1.0;
    if (k > 0.0) {
      float phi = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) + uSeed) * 6.2831853;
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
    float key = floor(clamp(log2(z / uNear) / log2(uFar / uNear), 0.0, 1.0) * 65535.0 + 0.5);
    float hi = floor(key / 256.0);
    gl_FragColor = vec4(ao, hi / 255.0, (key - hi * 256.0) / 255.0, 1.0);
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

/** 累积；本帧是缩小渲染的（镜头在动）时，用 Catmull-Rom（9 点，由双线性采样合成）放大，比双线性清晰 */
const ACC_FRAG = /* glsl */ `
  uniform sampler2D uPrev;
  uniform sampler2D uCur;
  uniform float uW;
  uniform vec4 uSub;
  uniform vec2 uSize;
  varying vec2 vUv;
  vec4 tap(vec2 p) {
    return texture2D(uCur, clamp(p, vec2(0.0), uSub.zw));
  }
  vec4 catmullRom(vec2 uv) {
    vec2 sp = uv * uSize;
    vec2 t1 = floor(sp - 0.5) + 0.5;
    vec2 f = sp - t1;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    vec2 w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w12 = w1 + w2;
    vec2 p0 = (t1 - 1.0) / uSize;
    vec2 p3 = (t1 + 2.0) / uSize;
    vec2 p12 = (t1 + w2 / w12) / uSize;
    vec4 r = (tap(vec2(p0.x, p0.y)) * w0.x + tap(vec2(p12.x, p0.y)) * w12.x + tap(vec2(p3.x, p0.y)) * w3.x) * w0.y
           + (tap(vec2(p0.x, p12.y)) * w0.x + tap(vec2(p12.x, p12.y)) * w12.x + tap(vec2(p3.x, p12.y)) * w3.x) * w12.y
           + (tap(vec2(p0.x, p3.y)) * w0.x + tap(vec2(p12.x, p3.y)) * w12.x + tap(vec2(p3.x, p3.y)) * w3.x) * w3.y;
    return max(r, 0.0);
  }
  void main() {
    vec4 cur = uSub.x < 0.999 ? catmullRom(vUv * uSub.xy) : texture2D(uCur, vUv);
    gl_FragColor = mix(texture2D(uPrev, vUv), cur, uW);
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
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = l + uSat * (c - l);
    #ifdef PAINT
    // 夜里收回加给彩绘的反差：月光背面的屋面、墙面还要看得见
    c = 0.5 + (c - 0.5) * uContrast * (1.0 - 0.2 * uNight);
    #else
    c = 0.5 + (c - 0.5) * uContrast;
    #endif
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
      float ln = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // 按曝光后的亮度判断明暗
      c = mix(c, vec3(ln) * vec3(0.78, 0.9, 1.2), uNight * 0.4 * (1.0 - smoothstep(0.04, 0.35, ln * uExposure)));
    }
    c = agx(c * uExposure * v);
    // 分离色调：暗部与亮部各自偏色
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c *= mix(uShadowTint, uHighTint, smoothstep(0.02, 0.6, l));
    // 褪色：黑位抬起，高光略压
    c = uFade + c * (1.0 - uFade * 1.4);
    #ifdef PAINT
    // 纸：亮处透出一点纸色，颜料在纸纹里深浅不一
    c = mix(c, vec3(0.9, 0.83, 0.68), (0.03 + 0.09 * smoothstep(0.35, 0.9, l)) * (1.0 - uNight));
    c *= 1.0 + (vnoise(gl_FragCoord.xy * 0.35) + vnoise(gl_FragCoord.xy * 0.9) - 1.0) * 0.045;
    #endif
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

  /** paint：彩绘（墨线、水彩、纸纹） */
  constructor(private paint = false) {
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    this.sceneRT.depthTexture = new THREE.DepthTexture(1, 1)
    this.sceneRT.depthTexture.type = THREE.UnsignedIntType
    this.empty.needsUpdate = true
    const mat = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, defines: paint ? { PAINT: '' } : {} })
    this.comp = mat(COMPOSITE_FRAG, {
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
      uAO: { value: this.empty },
      uAoAmt: { value: 0 },
      uAoPx: { value: new THREE.Vector2() },
      uAoKey: { value: 1 },
      uMetre: { value: 1 },
      uInkPx: { value: new THREE.Vector2() },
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
    this.accMat = mat(ACC_FRAG, { uPrev: { value: null }, uCur: { value: null }, uW: { value: 1 }, uSub: { value: this.sub }, uSize: { value: new THREE.Vector2(1, 1) } })
    this.down = mat(DOWN_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } })
    this.up = mat(UP_FRAG, { uSrc: { value: null }, uBase: { value: null }, uTexel: { value: new THREE.Vector2() } })
    this.final = mat(FINAL_FRAG, {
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
      uNight: { value: 0 },
    })
    this.final.toneMapped = false
  }

  /** 观感只影响终合成，不需要重新累积 */
  setLook(k: Look) {
    const u = this.final.uniforms
    this.ev = k.ev
    u.uExposure.value = this.exposure
    // 彩绘的颜料要鲜明：色调映射本身偏灰，在各种观感上统一加一份
    u.uSat.value = k.saturation * (this.paint ? 1.26 : 1)
    u.uContrast.value = k.contrast * (this.paint ? 1.32 : 1)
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
    // 色差按 1000 像素高归一，换分辨率时观感不变
    this.aberration = k.aberration
    u.uAberration.value = (k.aberration * this.h) / 1000
  }
  /**
   * 环境光遮蔽（默认关：世界沙盘的地表是连续的高度场，不需要；聚落沙盘的房子、树要靠它接地）。
   * radius：取样半径（世界单位）；intensity：强度；amount：压暗的比例 0~1。传 null 关掉并释放渲染目标
   */
  setAO(o: { radius: number; intensity: number; amount: number } | null) {
    if (!o) {
      this.aoRT?.dispose()
      this.aoRT = null
      this.aoMat?.dispose()
      this.aoMat = null
      this.comp.uniforms.uAoAmt.value = 0
      this.comp.uniforms.uAO.value = this.empty
      this.reset()
      return
    }
    if (!this.aoRT) {
      this.aoRT = new THREE.WebGLRenderTarget(this.w, this.h, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
      this.aoMat = new THREE.ShaderMaterial({
        vertexShader: FS_VERT,
        fragmentShader: AO_FRAG,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uDepth: { value: this.sceneRT.depthTexture },
          uInvProj: { value: new THREE.Matrix4() },
          uSub: { value: this.sub },
          uPx: { value: new THREE.Vector2() },
          uRadius: { value: 1 },
          uProj: { value: 1 },
          uIntensity: { value: 1 },
          uSeed: { value: 0 },
          uNear: { value: 0.1 },
          uFar: { value: 1000 },
          uPxRange: { value: new THREE.Vector2(4, 160) },
        },
      })
      this.comp.uniforms.uAO.value = this.aoRT.texture
    }
    this.aoMat!.uniforms.uRadius.value = o.radius
    this.aoMat!.uniforms.uIntensity.value = o.intensity
    this.comp.uniforms.uAoAmt.value = o.amount
    this.reset()
  }
  private aoRT: THREE.WebGLRenderTarget | null = null
  private aoMat: THREE.ShaderMaterial | null = null
  private aberration = 0
  private ev = 0
  /** 曝光补偿（昼夜：夜里提亮），乘在观感的曝光上；只影响终合成，不打断累积 */
  private exposureComp = 1
  private get exposure() {
    return 1.35 * 2 ** this.ev * this.exposureComp * (this.paint ? 1.18 : 1)
  }
  setExposureComp(c: number, night = 0) {
    this.exposureComp = c
    this.final.uniforms.uExposure.value = this.exposure
    this.final.uniforms.uNight.value = night
  }

  /** 画质：MSAA、泛光级数、累积上限（尺寸由调用方随后 setSize） */
  setQuality(q: Quality, maxMsaa: number) {
    const msaa = Math.min(q.msaa, maxMsaa)
    if (this.sceneRT.samples !== msaa) {
      this.sceneRT.samples = msaa
      // 释放旧的 GPU 资源，下次使用时按新的采样数重建
      this.sceneRT.dispose()
    }
    this.maxSamples = q.accumulate
    this.bloomLevels = q.bloomLevels
  }

  setSize(w: number, h: number) {
    if (w === this.w && h === this.h && this.bloomRTs.length === this.bloomLevels) return
    this.w = w
    this.h = h
    this.sceneRT.setSize(w, h)
    for (const rt of [this.hdrRT, this.dofRT, ...this.acc]) rt.setSize(w, h)
    this.aoRT?.setSize(w, h)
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
    this.final.uniforms.uAberration.value = (this.aberration * h) / 1000
    this.reset()
  }

  /**
   * 出第一帧之前把着色器都编译好（驱动在后台并行编译，不占主线程）：场景的材质、后期各道，外加 extra 里的全屏材质。
   * 着色器按画到哪里（线性的中间目标还是画布）分别编译，所以要先换上真正的渲染目标，否则首帧又得同步重编一遍
   */
  async warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, extra: THREE.Material[] = []) {
    const passes = [this.comp, this.dof, this.accMat, this.down, this.up, ...(this.aoMat ? [this.aoMat] : []), ...extra]
    const prev = renderer.getRenderTarget()
    renderer.setRenderTarget(this.sceneRT)
    const jobs = [renderer.compileAsync(scene, camera), ...passes.map((m) => this.fs.compile(renderer, m))]
    renderer.setRenderTarget(null)
    jobs.push(this.fs.compile(renderer, this.final))
    renderer.setRenderTarget(prev)
    await Promise.all(jobs).catch(() => undefined)
  }

  /** 场景、光照或参数变了：丢掉累积的历史 */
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
      if (!rt) continue
      rt.viewport.set(0, 0, sw, sh)
      rt.scissor.set(0, 0, sw, sh)
      rt.scissorTest = scale < 1
    }
    // 焦点或光圈变了也要重新累积（景深关着时焦点怎么变都不影响画面）
    if (aperture !== this.lastAperture || (aperture > 0 && Math.abs(focus - this.lastFocus) > focus * 0.002)) this.samples = 0
    this.lastFocus = focus
    this.lastAperture = aperture
    const n = this.samples
    // 亚像素抖动（Halton 2,3）：只在累积时加，单帧时保持稳定
    if (n > 0) {
      this.jitterIdx = (this.jitterIdx + 1) % 32
      camera.setViewOffset(this.w, this.h, halton(this.jitterIdx + 1, 2) - 0.5, halton(this.jitterIdx + 1, 3) - 0.5, this.w, this.h)
    }

    timer?.begin('场景（含阴影）')
    renderer.setRenderTarget(this.sceneRT)
    renderer.render(scene, camera)

    const cu = this.comp.uniforms
    cu.uInvProj.value.copy(camera.projectionMatrixInverse)
    cu.uCamWorld.value.copy(camera.matrixWorld)
    cu.uCamPos.value.setFromMatrixPosition(camera.matrixWorld)
    // 线宽约一个像素（按 1000 像素高归一），高分屏上同样粗细
    const ink = Math.max(1, (1.15 * sh) / 1000)
    cu.uInkPx.value.set(ink / this.w, ink / this.h)
    if (this.aoRT && this.aoMat) {
      timer?.begin('环境光遮蔽')
      const au = this.aoMat.uniforms
      au.uInvProj.value.copy(camera.projectionMatrixInverse)
      au.uPx.value.set(1 / sw, 1 / sh)
      // 视空间里 z = 1 处一个世界单位占的渲染像素数
      au.uProj.value = (sh / 2) * camera.projectionMatrix.elements[5]
      au.uSeed.value = (n * 0.61803398875) % 1
      au.uNear.value = camera.near
      au.uFar.value = camera.far
      au.uPxRange.value.set(4 * scale * (this.h / 1000), 150 * scale * (this.h / 1000))
      this.fs.render(renderer, this.aoMat, this.aoRT)
      cu.uAoPx.value.set(1 / this.w, 1 / this.h)
      // 保边模糊的深度门限：相对深度差约 3% 时权重降到零（对数深度的 16 位编码）
      cu.uAoKey.value = Math.log2(camera.far / camera.near) / (65535 * Math.log2(1.03))
    }
    timer?.begin('体积云')
    clouds?.render(renderer, camera, n, this.sub)
    cu.uClouds.value = clouds ? clouds.texture : this.empty
    cu.uCloudSub.value.copy(clouds ? clouds.sub : ONE)
    timer?.begin('空气透视合成')
    this.fs.render(renderer, this.comp, this.hdrRT)
    if (n > 0) camera.clearViewOffset()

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
      du.uRot.value = n * 2.39996323 * 0.37 + (n % 2) * 1.3
      timer?.begin('景深')
      this.fs.render(renderer, this.dof, this.dofRT)
      cur = this.dofRT
    }

    timer?.begin('累积')
    // 累积：1/n 的等权平均，上限之后变成指数滑动平均（动的东西不会拖影太久）
    const prev = this.acc[this.accIdx]
    const next = this.acc[1 - this.accIdx]
    this.accMat.uniforms.uPrev.value = prev.texture
    this.accMat.uniforms.uCur.value = cur.texture
    this.accMat.uniforms.uW.value = 1 / Math.min(n + 1, this.maxSamples)
    this.fs.render(renderer, this.accMat, next)
    this.accIdx = 1 - this.accIdx
    this.samples = n + 1

    timer?.begin('泛光')
    let src: THREE.Texture = next.texture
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

    timer?.begin('调色与输出')
    const fu = this.final.uniforms
    fu.uSrc.value = next.texture
    fu.uBloom.value = upSrc
    fu.uSeed.value = (fu.uSeed.value + 1) % 64
    this.fs.render(renderer, this.final, null)
  }

  dispose() {
    for (const rt of [this.sceneRT, this.hdrRT, this.dofRT, ...this.acc, ...this.bloomRTs, ...this.bloomUp]) rt.dispose()
    this.aoRT?.dispose()
    this.aoMat?.dispose()
    for (const m of [this.comp, this.dof, this.accMat, this.down, this.up, this.final]) m.dispose()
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
