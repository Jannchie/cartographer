/**
 * 建筑的风化：建得越早越旧，同龄的房子因修缮勤惰各不相同；新建的一批是干净的，拖动时间轴时随之变旧。
 * 建筑（buildingShader.ts）与近景细节（detailLayer.ts）共用
 */

/** 顶点：一栋房子旧到什么程度（0 ~ 1）。life 为 (出生, 消亡) 人口；城墙这类一开始就有的算最老 */
export const WEAR_VERTEX = /* glsl */ `
  uniform float uWear;
  /** ruined：荒废的房子不论年头，都按最旧的算 */
  float wearOf(vec2 life, float seed, bool ruined) {
    if (ruined) return min(uWear * 1.6, 1.0);
    float age = 1.0 - clamp(life.x / max(uPop, 1.0), 0.0, 1.0);
    float upkeep = fract(seed * 37.3 + 0.17);
    return clamp(uWear * (0.25 + 1.25 * age) * mix(0.3, 1.4, upkeep), 0.0, 1.0);
  }
`

/**
 * 片元：两层共用的屋面与木料的旧。近景的瓦淡出后露出底下画的那一层，颜色须一致；坐标、按像素足迹的淡出由各自给
 */
export const WEAR_GLSL = /* glsl */ `
  /** 晒得发灰的木料 */
  vec3 greyWood(vec3 col, float k) { return mix(col, vec3(1.08, 1.03, 0.95) * (dot(col, vec3(0.3, 0.5, 0.2)) * 0.9 + 0.035), k); }
  /**
   * 一片瓦的伤：x 为 1 时缺了，y 为 1 时是后来补的新瓦（颜色鲜些）。cell 为（列, 排），
   * 列、排自屋面的横坡、顺坡坐标取整。伤处成片：一处漏了，四周跟着松动
   */
  vec2 roofScar(vec2 cell, float seed, float w) {
    float zone = vnoise(cell * vec2(0.17, 0.24) + seed * 41.0);
    float h = hash12(cell + seed * 17.3);
    float lost = step(h, w * (0.008 + 0.5 * w * smoothstep(0.76, 0.95, zone)));
    float patched = smoothstep(0.7, 0.74, vnoise(floor(cell / vec2(5.0, 4.0)) * 1.7 + seed * 59.0)) * step(0.12, h);
    return vec2(lost, patched * smoothstep(0.1, 0.4, w) * (1.0 - lost));
  }
  /** 青苔：背阴（朝北）的坡、旧的屋面上多。q 为平面坐标（米），north 为法线朝北的程度 */
  float roofMoss(vec2 q, float seed, float north, float w) {
    float n = vnoise(q * 0.9 + seed * 31.0) * 0.6 + vnoise(q * 3.7) * 0.4;
    float k = smoothstep(0.8, 1.02, n + 0.36 * w + 0.14 * north) * min(1.0, w * 1.6);
    return k > 0.0 ? k * (0.6 + 0.4 * vnoise(q * 9.0)) : 0.0;
  }
  /** 补过的瓦：fresh 为没旧的本色，rnd 为这片瓦的随机数 */
  vec3 roofPatch(vec3 col, vec3 fresh, float rnd, float k) { return mix(col, fresh * (0.92 + 0.2 * rnd), k * 0.75); }
  /** 顺坡的水渍：streak 为顺坡拉长的噪声 */
  float roofRun(float streak, float w) { return 1.0 - 0.3 * w * smoothstep(0.35, 0.8, streak); }
  /** 青苔，与缺瓦处露出的暗望板（盖在最上面） */
  vec3 roofCover(vec3 col, float moss, float lost) {
    col = mix(col, vec3(0.085, 0.1, 0.035) + col * 0.25, moss * 0.75);
    return mix(col, vec3(0.05, 0.037, 0.028), lost);
  }
`

/**
 * 片元：墙面。p 为（沿墙, 离地）米数，H 为墙高。接在 WEAR_GLSL 之后，
 * 用到 buildingShader.ts 的 uCore、uCourse、gAA、gFine、gMid、gCoarse、gBump、fadeP、masonry
 */
export const WALL_WEAR_GLSL = /* glsl */ `
  /** 抹灰剥落：墙脚、檐下与墙角先掉，露出里面的砖或土坯；没掉的地方有裂纹 */
  vec3 wearPlaster(vec3 col, vec2 p, float H, float L, float seed, float w) {
    if (gCoarse <= 0.0) return col;
    float f = vnoise(p * 0.5 + seed * 23.0) * 0.5 + vnoise(p * 1.6 + seed * 11.0) * 0.32 + vnoise(p * 6.3) * 0.18;
    f += 0.14 * (1.0 - smoothstep(0.2, 1.6, p.y)) + 0.07 * smoothstep(H - 1.2, H, p.y);
    if (L > 0.0) f += 0.08 * (1.0 - smoothstep(0.0, 0.7, min(p.x, L - p.x)));
    float th = mix(1.0, 0.6, w);
    float e = 0.008 + gAA * 0.6;
    float off = smoothstep(th - e, th + e, f) * gCoarse;
    if (off > 0.0) {
      vec3 ms = masonry(p, max(uCourse.x, 0.01), max(uCourse.y, 0.01), 0.016, gAA);
      float k = uCourse.x > 0.0 ? fadeP(uCourse.x) : 0.0;
      vec3 back = uCore * mix(0.95, mix(ms.x, 1.5, ms.y), k) * (0.85 + 0.3 * vnoise(p * 7.0));
      // 残灰的断口在底子上投一道影
      back *= 1.0 - 0.45 * (1.0 - smoothstep(th, th + 0.045, f)) * gMid;
      col = mix(col, back, off);
      gBump += (ms.z * 0.004 * k - 0.016) * off * gMid;
    }
    if (gFine * w <= 0.0 || off >= 1.0) return col;
    float n = vnoise(p * vec2(1.1, 0.8) + seed * 7.0 + 0.4 * vnoise(p * 4.0));
    float crack = 1.0 - smoothstep(0.003 + gAA * 0.3, 0.009 + gAA * 0.9, abs(n - 0.5));
    crack *= smoothstep(0.5, 0.72, vnoise(p * 0.4 + seed * 3.0)) * gFine * w * (1.0 - off);
    return col * (1.0 - 0.6 * crack);
  }

  /** 各种墙面共有的：墙脚返潮生苔、檐下挂的水痕；木墙（wood 为 1）晒得发灰 */
  vec3 wearWall(vec3 col, vec2 p, float H, float seed, float wood, float w) {
    if (w <= 0.0) return col;
    if (wood > 0.0) col = greyWood(col, wood * w * (0.35 + 0.5 * vnoise(vec2(p.x * 0.8, p.y * 0.35) + seed * 19.0)));
    // 返潮最高到 1.95 米（top 的上限）
    if (p.y < 1.95) {
      float top = 0.3 + 1.3 * vnoise(vec2(p.x * 0.8, seed * 9.0)) + 0.35 * vnoise(p * 3.1);
      float damp = (1.0 - smoothstep(top * 0.35, top, p.y)) * w;
      col *= mix(vec3(1.0), vec3(0.5, 0.52, 0.4), damp * 0.85);
    }
    float high = smoothstep(H - 1.0 - 3.5 * w, H, p.y) * gCoarse;
    if (high > 0.0) {
      float run = vnoise(vec2(p.x * 3.3 + seed * 13.0, p.y * 0.2)) * 0.6 + vnoise(vec2(p.x * 10.0, p.y * 0.35)) * 0.4;
      col *= 1.0 - 0.6 * smoothstep(0.48, 0.8, run) * high * w;
    }
    return col;
  }
`
