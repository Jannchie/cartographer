/** 二维 → [0, 1) 的哈希（Dave Hoskins 的 hash without sine） */
export const HASH12_GLSL = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`

/** 着色器共用的噪声函数 */
export const NOISE_GLSL = /* glsl */ `
${HASH12_GLSL}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm3(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = r * p * 2.03 + 17.1; a *= 0.5; }
  return s / 0.875;
}
float fbm5(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = r * p * 2.03 + 17.1; a *= 0.5; }
  return s / 0.96875;
}
/** 蜂窝噪声：到最近特征点的距离，用来画一团团的树冠 */
float cells(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float d = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = vec2(hash12(i + g), hash12(i + g + 19.19));
    d = min(d, length(g + o - f));
  }
  return d;
}
`

/** 三次 B 样条采样 texBicubic(纹理, uv, 纹素数, uv 的两个屏幕导数) */
export const BICUBIC_GLSL = /* glsl */ `
/** 三次 B 样条采样（4 次双线性采样合成）：放大后没有双线性插值的格子感 */
vec4 texBicubic(sampler2D t, vec2 uv, vec2 size, vec2 gx, vec2 gy) {
  vec2 st = uv * size - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (-f3 + 3.0 * f2 - 3.0 * f + 1.0) / 6.0;
  vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
  vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 1.0 + w1 / g0 + 0.5) / size;
  vec2 h1 = (i + 1.0 + w3 / g1 + 0.5) / size;
  return g0.y * (g0.x * textureGrad(t, h0, gx, gy) + g1.x * textureGrad(t, vec2(h1.x, h0.y), gx, gy))
       + g1.y * (g0.x * textureGrad(t, vec2(h0.x, h1.y), gx, gy) + g1.x * textureGrad(t, h1, gx, gy));
}
`

/** 云影：地形、水面、小模型用同一个式子，影子才接得上 */
export const CLOUD_SHADOW_GLSL = /* glsl */ `
uniform sampler2D uCloud;
uniform vec4 uCloudRect;
uniform float uCloudY;
uniform float uCloudOn;
/** 从 p 朝太阳 L 看过去云有多厚（0 ~ 1），没有云时为 0 */
float cloudCover(vec3 p, vec3 L) {
  if (uCloudOn < 0.5) return 0.0;
  vec2 cp = p.xz + L.xz / max(L.y, 0.08) * (uCloudY - p.y);
  return smoothstep(0.05, 0.6, texture2D(uCloud, (cp - uCloudRect.xy) / uCloudRect.zw).r);
}
`

/** 展厅的背景墙：天空球与桌面的倒影用同一个式子，桌边才没有接缝 */
export const COVE_GLSL = /* glsl */ `
/** 朝 dir（归一化）看到的墙，e 是仰角的正弦；太阳的方位上有一片贴地的暖光，没有日轮 */
vec3 coveWall(vec3 dir, float e, vec3 top, vec3 horizon, float fall, vec3 sun, vec3 sunColor) {
  float az = max(dot(normalize(dir.xz + 1e-5), normalize(sun.xz + 1e-5)), 0.0);
  return mix(top, horizon, exp(-e / fall)) + sunColor * az * az * az * exp(-e / (fall * 1.4));
}
`

/** 交错梯度噪声：逐像素错开步进与旋转取样，相邻像素的取值互补，小范围模糊即可抹平 */
export const IGN_GLSL = /* glsl */ `
float ign(vec2 px) { return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715)))); }
`
