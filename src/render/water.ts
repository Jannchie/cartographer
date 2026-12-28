import * as THREE from 'three'
import { BICUBIC_GLSL, CLOUD_SHADOW_GLSL, NOISE_GLSL } from './aerial/glsl'
import { BAKED_GLSL } from './aerial/bake'
import { CARVE_GLSL } from './aerial/rivers3d'
import { GBUFFER_KEEP, GBUFFER_PARS } from './aerial/gbuffer'

/**
 * 水体着色器（按光学吸收建模）：
 * - 光线穿过水层往返两次，按 Beer–Lambert 定律逐通道衰减（红光最先被吸收），
 *   于是浅滩白沙上是明亮的青绿、陆架是湖蓝、深海是藏青——不需要手调色带
 * - 海底颜色取自地表贴图，并在浅水里叠加珊瑚礁/海草暗斑
 * - 多层动态法线、菲涅尔天空反射、太阳高光带
 * - 碎浪：沿岸推进的白色浪线 + 礁缘碎浪 + 外海零星白浪
 * - 云影、空气透视（雾）、海冰
 * 海洋、湖泊与地图外延伸到地平线的外海共用这一材质。
 */
export function createWaterMaterial(
  heightTex: THREE.Texture,
  tempTex: THREE.Texture,
  colorTex: THREE.Texture,
  vScale: number,
  size: THREE.Vector2,
  hSize: THREE.Vector2,
) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uHeight: { value: heightTex },
      uBaked: { value: null as THREE.Texture | null },
      uGSize: { value: new THREE.Vector2(hSize.x, hSize.y) },
      uBMapSize: { value: size },
      uTemp: { value: tempTex },
      uColor: { value: colorTex },
      uVScale: { value: vScale },
      uSize: { value: size },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.3).normalize() },
      uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
      uSkyTop: { value: new THREE.Color('#3f6fa8') },
      uSkyHorizon: { value: new THREE.Color('#bcd3e6') },
      uDeep: { value: new THREE.Color('#12384a') },
      uLake: { value: new THREE.Color('#2a5358') },
      uLight: { value: 1 },
      uFogColor: { value: new THREE.Color('#bcd3e6') },
      uFogDensity: { value: 0 },
      uCloud: { value: null as THREE.Texture | null },
      uCloudRect: { value: new THREE.Vector4(-100, -100, 200, 200) },
      uCloudY: { value: 3 },
      uCloudOn: { value: 0 },
      uCarve: { value: null as THREE.Texture | null },
      uCarveMap: { value: size },
      uRoads: { value: null as THREE.Texture | null },
      uRoadOn: { value: 0 },
    },
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,

  })
}

const WATER_VERT = /* glsl */ `
  attribute float aCover;
  varying float vCover;
  varying vec3 vWorld;
  void main() {
    vCover = aCover;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

/** 河流：带状网格贴在烘焙地形上（或湖面、海面上）略高一点，水深即为这段高差 */
const RIVER_VERT = /* glsl */ `
  uniform float uVScale;
  attribute float side;
  attribute float aMouth;
  attribute float aFloor;
  attribute float aAlong;
  attribute vec2 aCenter;
  ${BAKED_GLSL}
  ${CARVE_GLSL}
  varying vec3 vWorld;
  varying float vSide;
  varying float vMouth;
  varying float vAlong;
  void main() {
    // 水面：中线处原地面（烘焙高度 + 下切）往下 55% 的下切深度；横向水平，两岸由地形决定
    float c = carveAt(aCenter);
    float h = bakedAt(aCenter).x + c * 0.45;
    vec3 p = vec3(position.x, max(h, aFloor) * uVScale + 0.0008, position.z);
    vSide = side;
    vAlong = aAlong;
    vMouth = aMouth;
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`

const WATER_FRAG = /* glsl */ `
      ${GBUFFER_PARS}
      uniform sampler2D uTemp;
      uniform sampler2D uColor;
      uniform float uVScale;
      uniform vec2 uSize;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyHorizon;
      uniform vec3 uDeep;
      uniform vec3 uLake;
      uniform float uLight;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      ${CLOUD_SHADOW_GLSL}
      uniform sampler2D uRoads;
      uniform float uRoadOn;
      varying vec3 vWorld;
      #ifdef RIVER
      varying float vSide;
      varying float vMouth;
      varying float vAlong;
      #endif
      #ifdef LAKE
      varying float vCover;
      #endif
      ${NOISE_GLSL}
      ${BICUBIC_GLSL}
      ${BAKED_GLSL}

      float waves(vec2 p, float lod) {
        float t = uTime;
        float h = 0.0;
        h += vnoise(p * 1.3 + vec2(t * 0.12, t * 0.07)) * 0.5;
        h += vnoise(p * 3.1 - vec2(t * 0.2, -t * 0.13)) * 0.25;
        // 远处 lod 为 0：高频两个八度不参与，直接跳过
        if (lod > 0.0) {
          h += vnoise(p * 7.7 + vec2(-t * 0.33, t * 0.27)) * 0.14 * lod;
          h += vnoise(p * 17.0 + vec2(t * 0.5, t * 0.41)) * 0.07 * lod;
        }
        return h;
      }

      void main() {
        vec2 uv = vec2(vWorld.x / uSize.x + 0.5, vWorld.z / uSize.y + 0.5);
        bool outside = uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0;
        float terrain = outside ? -4.5 : bakedAt(vWorld.xz).x;
        float level = vWorld.y / uVScale;
        float depth = level - terrain;
        // 陆地上方：透明提前返回。不用 discard——着色器里有 discard 又写深度时 GPU 无法做提前深度测试，
        // 整张水面（铺满全图，陆地下面也有）的每个像素都会先跑完这段很重的着色再被地形挡掉
        #ifdef LAKE
        // 湖面网格比湖大一圈：出湖口下游的地面低于湖面，多出来的水在这里淡出（湖很小，用 discard 不碍事，也不挡住底下的河）
        float cover = smoothstep(0.02, 0.38, vCover + (vnoise(vWorld.xz * 9.0) - 0.5) * 0.25);
        if (depth < 0.0 || (level > 0.002 && cover < 0.02)) discard;
        #endif
        if (depth < 0.0) { gl_FragColor = vec4(0.0); ${GBUFFER_KEEP} return; }
        #ifdef RIVER
        // 河道：按海水的算法着色，只是水更浑；越近河口越接近海水
        bool lake = false;
        float dm = depth * 1000.0 * mix(1.0, 0.42, vMouth);
        #else
        bool lake = level > 0.002;
        // 米；颜色用的视觉水深压缩了陆架，让环礁浅滩呈现青绿
        float dm = depth * 1000.0 * (lake ? 1.0 : 0.42);
        #endif

        vec2 P = vWorld.xz;
        float fw = length(fwidth(P));
        float lod = 1.0 - smoothstep(0.01, 0.05, fw);

        // 涟漪法线
        vec2 p = P * 2.2;
        float e = 0.03;
        float h0 = waves(p, lod);
        float hx = waves(p + vec2(e, 0.0), lod);
        float hz = waves(p + vec2(0.0, e), lod);
        // 远看时涟漪比像素还细：把起伏收平，散开的反光由下面放宽的高光瓣承担，否则海面是一片颗粒噪点
        float fine = smoothstep(0.02, 0.12, fw);
        float slope = 0.05 * (1.0 - 0.9 * fine);
        vec3 n = normalize(vec3(-(hx - h0) / e * slope, 1.0, -(hz - h0) / e * slope));

        vec3 V = normalize(cameraPosition - vWorld);
        vec3 L = normalize(uSunDir);
        float sunUp = smoothstep(-0.05, 0.25, L.y);

        // 云影
        float cs = 1.0 - mix(0.6, 0.38, fine) * cloudCover(vWorld, L);

        // —— 水体：海底经吸收后的颜色 + 水的散射色 ——
        vec3 bed = outside ? vec3(0.0) : texture2D(uColor, uv).rgb;
        // 海底细节只在浅水里看得见（水深 60 米外海底已被吸收殆尽），深水跳过这几组噪声
        float reef = 0.0;
        if (dm < 60.0) {
          // 浅水里的礁盘与海草：大块暗斑，边缘破碎
          if (dm < 45.0 && dm > 1.5) reef = smoothstep(0.52, 0.62, fbm5(P * 2.4 + 3.0)) * (1.0 - smoothstep(4.0, 45.0, dm)) * smoothstep(1.5, 4.0, dm);
          bed = mix(bed, bed * vec3(0.35, 0.42, 0.36), reef * 0.85);
          if (dm > 6.0) {
            float grass = smoothstep(0.55, 0.7, fbm3(P * 6.0 - 9.0)) * smoothstep(6.0, 15.0, dm) * (1.0 - smoothstep(25.0, 60.0, dm));
            bed = mix(bed, bed * vec3(0.45, 0.55, 0.42), grass * 0.5);
          }
          // 极浅处是湿沙，偏暗
          bed *= mix(0.72, 1.0, smoothstep(0.0, 2.5, dm));
        }
        // 沙滩只在部分岸段出现（低频，蓝光穿透深，200 米外海底才完全看不见）
        float beachy = dm < 200.0 ? smoothstep(0.35, 0.6, fbm3(P * 1.7 + 11.0)) : 0.5;
        bed = mix(bed * vec3(0.8, 0.85, 0.82), bed, beachy);
        // 光在水中往返的衰减（每米）
        vec3 absorb = lake ? vec3(0.16, 0.07, 0.06) : vec3(0.1, 0.03, 0.016);
        vec3 scatter = lake ? uLake : uDeep;
        #ifdef RIVER
        absorb = mix(vec3(0.3, 0.16, 0.12), absorb, vMouth);
        scatter = mix(uLake * 0.9, scatter, vMouth);
        #endif
        vec3 T = exp(-absorb * dm * 2.0);
        float diff = (max(L.y, 0.0) * 0.8 + 0.2) * cs;
        vec3 body = bed * T * diff * 1.08 + scatter * (1.0 - T) * (0.6 + 0.4 * cs);
        // 浅水的阳光焦散
        // 两层缓缓错动的噪声脊线相叠，成一张连着的光网
        float caust = 0.0;
        if (dm < 8.0 && lod > 0.0) {
          // 光网要比房子细得多，疏了像在水底乱画的线圈；细过像素时淡出
          vec2 q = P * 44.0 + (vec2(vnoise(P * 21.0), vnoise(P * 21.0 + 31.0)) - 0.5) * 1.8;
          float fine = 1.0 - smoothstep(0.2, 0.55, length(fwidth(q)));
          float c1 = 1.0 - abs(vnoise(q + vec2(uTime * 0.16, uTime * 0.09)) * 2.0 - 1.0);
          float c2 = 1.0 - abs(vnoise(q * 1.37 - vec2(uTime * 0.12, uTime * 0.15) + 7.0) * 2.0 - 1.0);
          caust = pow(max(c1, c2 * 0.92), 6.0) * (0.35 + 0.65 * c1 * c2) * fine * (1.0 - smoothstep(1.0, 8.0, dm)) * smoothstep(0.2, 1.2, dm) * lod * 0.7;
        }
        body += vec3(0.9, 1.0, 0.95) * caust * 0.12 * cs;
        body *= uLight;

        #ifdef RIVER
        // 近看河面：顺流拉长的水纹往下游走，中流深、两边浅而透；入海前隐去
        float flowK = (1.0 - smoothstep(0.004, 0.02, fw)) * (1.0 - vMouth);
        if (flowK > 0.0) {
          vec2 fq = vec2(vAlong, vSide);
          float st = vnoise(fq * vec2(13.0, 3.0) - vec2(uTime * 0.45, 0.0)) * 0.6 + vnoise(fq * vec2(34.0, 6.5) - vec2(uTime * 0.9, 4.0)) * 0.4;
          float shoal = smoothstep(0.35, 0.8, abs(vSide) + (st - 0.5) * 0.25);
          body *= 1.0 + ((st - 0.5) * 0.7 - 0.12) * flowK;
          body = mix(body, body * vec3(1.25, 1.2, 0.95) + bed * diff * uLight * 0.16, shoal * 0.7 * flowK);
          n = normalize(n + vec3(st - 0.5, 0.0, 0.5 - st) * 0.22 * flowK);
          // 水面上零星的亮纹
          body += vec3(0.75, 0.88, 0.9) * uLight * diff * smoothstep(0.66, 0.82, st) * 0.16 * flowK;
        }
        #endif

        // —— 反射 ——
        vec3 R = reflect(-V, n);
        vec3 sky = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.5, R.y));
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
        float refl = 0.85;
        #ifdef RIVER
        // 河道窄、两岸有遮挡，天光反射弱一些（入海后与海水一致）
        refl = mix(0.55, 0.85, vMouth);
        #endif
        vec3 col = mix(body, sky * uLight, fres * refl);
        vec3 Hh = normalize(L + V);
        float nh = max(dot(n, Hh), 0.0);
        // 高光抗锯齿：法线在一个像素内变化越大，高光瓣放得越宽（按能量归一，总亮度不变），
        // 否则亚像素的闪点会在镜头移动时逐帧跳动
        vec3 dn = fwidth(n);
        float nv = min(dot(dn, dn) * 4.0 + 0.008 * fine, 1.0);
        float e1 = 900.0 / (1.0 + 900.0 * nv);
        float e2 = 120.0 / (1.0 + 120.0 * nv);
        float spec = pow(nh, e1) * 3.5 * (e1 + 2.0) / 902.0 + pow(nh, e2) * 0.35 * (e2 + 2.0) / 122.0 + pow(nh, 14.0) * 0.04 * (1.0 - 0.8 * fine);
        #ifdef RIVER
        // 窄河的反光收着些：整段河面一齐过曝就成了一条白带
        spec = spec * 0.45 / (1.0 + spec * 1.2);
        #endif
        col += uSunColor * spec * sunUp * cs;

        // —— 碎浪 ——
        float shoreFoam = 0.0;
        #ifdef RIVER
        if (false) {
        #else
        if (!outside) {
        #endif
          // 沿岸：一道道向岸推进的浪线（碎浪带与礁缘之外为 0，跳过这组噪声）
          float breakZone = 1.0 - smoothstep(0.0, lake ? 0.8 : 2.2, dm);
          float reefEdge = reef * (1.0 - smoothstep(2.0, 8.0, dm));
          if (breakZone > 0.0 || reefEdge > 0.0) {
            if (breakZone > 0.0) {
              float band = sin(dm * 1.4 - uTime * 1.3 + fbm3(P * 3.0) * 8.0);
              shoreFoam = breakZone * (smoothstep(0.6, 0.95, band) * 0.6 + (1.0 - smoothstep(0.0, 0.5, dm)) * 0.6);
              shoreFoam *= smoothstep(0.35, 0.65, fbm3(P * 7.0 + vec2(uTime * 0.08, 0.0)));
              // 迎浪岸段碎浪强、背风湾里几乎没有
              shoreFoam *= smoothstep(0.3, 0.7, fbm3(P * 0.9 - 5.0));
            }
            // 礁缘碎浪
            if (reefEdge > 0.0) shoreFoam += reefEdge * smoothstep(0.7, 0.85, fbm3(P * 5.0 + uTime * 0.1)) * 0.2;
            shoreFoam *= 0.55 + 0.45 * fbm3(P * 26.0 + vec2(uTime * 0.3, 0.0));
            if (lake) shoreFoam *= 0.25;
          }
        }
        // 外海白浪
        float caps = 0.0;
        float foam = clamp(shoreFoam + caps, 0.0, 1.0);
        col = mix(col, vec3(0.95, 0.97, 0.98) * uLight * (0.6 + 0.4 * cs), foam * 0.9);
        #ifndef RIVER
        // 航线：海面上一道淡白虚线
        if (uRoadOn > 0.5 && !lake && !outside) {
          float route = min(texBicubic(uRoads, uv, vec2(textureSize(uRoads, 0)), dFdx(uv), dFdy(uv)).g * 1.45, 1.0);
          // 拉近时只留条带正中的细线，也更淡：不然一段虚线比城还粗
          float close = 1.0 - smoothstep(0.004, 0.03, fw);
          route = mix(route, smoothstep(0.78, 1.0, route) * 0.4, close);
          col = mix(col, vec3(0.92, 0.96, 0.97) * uLight, route * 0.55);
        }
        #endif

        // 海冰
        if (!outside) {
          // 海冰：浮冰噪声最多让气温偏移 ±2.5°，高于 -4° 的海域不可能结冰，跳过
          float Tc = texture2D(uTemp, uv).r;
          if (Tc < -4.0) {
            float floe = vnoise(P * 3.0) * 0.6 + vnoise(P * 9.0) * 0.4;
            float ice = smoothstep(-6.5, -9.5, Tc + (floe - 0.5) * 5.0);
            vec3 iceCol = mix(vec3(0.78, 0.86, 0.9), vec3(0.95, 0.97, 0.98), floe) * (max(L.y, 0.0) * 0.6 + 0.45) * uLight;
            col = mix(col, iceCol, ice);
          }
        }

        // 岸边与沙滩柔和衔接
        float alpha = smoothstep(0.0, 0.6, dm);
        alpha = max(alpha, foam);
        #ifdef RIVER
        // 河岸柔边；入海后与下面的海水叠在一起，逐渐隐去
        alpha *= 1.0 - smoothstep(0.85, 1.0, abs(vSide));
        alpha *= 1.0 - smoothstep(0.1, 0.8, vMouth);
        #endif

        #ifdef LAKE
        if (lake) alpha *= cover;
        #endif

        // 空气透视
        float dist = length(cameraPosition - vWorld);
        float fog = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
        col = mix(col, uFogColor, fog);

        gl_FragColor = vec4(col, alpha);
        // 光滑度随不透明度写出（见 gbuffer.ts）：屏幕空间反射映出山影与岸上的城；浪沫、海冰没有倒影，法线朝镜头即不反射
        gAux = packAux(normalize((viewMatrix * vec4(mix(n, V, foam), 0.0)).xyz), 0.0, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `

/** 湖泊材质：同一个水体着色器，另按离湖的远近淡出（uniform 与海水共用） */
export function createLakeMaterial(water: THREE.ShaderMaterial) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    defines: { LAKE: 1 },
    uniforms: water.uniforms,
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
  })
}

/**
 * 河流材质：与海水、湖水同一个水体着色器（#define RIVER），共用全部 uniform，
 * 于是河口处河水与海水是同一种水——只在河道里用更浑的水色，按 vMouth 逐渐过渡到海水参数。
 */
export function createRiverWaterMaterial(water: THREE.ShaderMaterial) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    defines: { RIVER: 1 },
    uniforms: water.uniforms,
    vertexShader: RIVER_VERT,
    fragmentShader: WATER_FRAG,
  })
}
