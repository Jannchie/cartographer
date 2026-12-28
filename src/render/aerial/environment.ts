import * as THREE from 'three'
import type { Daylight } from './daylight'

/**
 * 基于图像的光照：按时刻生成一张高动态范围的天空（天顶到地平线的渐变、太阳周围的光晕、被照亮的地面），
 * 预滤成各级粗糙度的环境图，挂在 scene.environment 上——场景里所有的标准材质由它得到漫反射与镜面的环境光。
 *
 * 不用拍摄的 HDRI 文件：照片里的太阳钉死在一个方位上，与可以任意拨动的时刻、方位对不上，影子和反光会指向两处。
 * 亮度按半球光的数值定标：朝上、朝下的平面得到的辐照度与 daylight.ts 给的一致，昼夜的曝光不必重调；
 * 差别只在方向性（朝太阳的一面更亮更暖）与镜面反射。日轮本身不画进去，它的直射与高光由平行光负责
 */
const SKY_FRAG = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSun;
  uniform vec3 uGlow;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float mu = max(dot(d, uSun), 0.0);
    vec3 sky = mix(uHorizon, uTop, sqrt(clamp(d.y, 0.0, 1.0)));
    sky += uGlow * (0.35 * pow(mu, 3.0) + 1.6 * pow(mu, 24.0) + 5.0 * pow(mu, 160.0));
    gl_FragColor = vec4(mix(uGround, sky, smoothstep(-0.06, 0.03, d.y)), 1.0);
  }
`
/** 主光方向转过这么多（弧度）才重新生成：昼夜循环逐帧推进时不必每帧预滤一遍 */
const STEP = 0.02

export class SkyLight {
  private pmrem: THREE.PMREMGenerator
  private target: THREE.WebGLRenderTarget | null = null
  private sky = new THREE.Scene()
  private mat: THREE.ShaderMaterial
  private geo = new THREE.SphereGeometry(10, 48, 32)
  /** 现有的环境图是按哪些数值生成的 */
  private made = ''
  private last = new THREE.Vector3()
  private lastNight = -1

  constructor(
    renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
  ) {
    this.pmrem = new THREE.PMREMGenerator(renderer)
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uGlow: { value: new THREE.Color() },
      },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: SKY_FRAG,
    })
    this.sky.add(new THREE.Mesh(this.geo, this.mat))
  }

  /**
   * 按时刻重新生成；与天空有关的数值都没变时什么也不做（霾、景深等选项也会走到这里）。
   * gain：天光的倍数（夜里补亮用）；force 为 false 时主光转过 STEP 才重做
   */
  update(dl: Daylight, gain: number, force: boolean) {
    if (!force && this.target && this.last.angleTo(dl.keyDir) < STEP && Math.abs(this.lastNight - dl.night) < 0.02) return
    const key = [dl.keyDir, dl.skyTop, dl.skyHorizon, dl.hemiSky, dl.hemiGround, dl.keyColor].flatMap((v) => v.toArray()).concat(dl.hemiIntensity, dl.keyIntensity, gain).join()
    if (key === this.made) return
    this.made = key
    this.last.copy(dl.keyDir)
    this.lastNight = dl.night
    const u = this.mat.uniforms
    const top = u.uTop.value as THREE.Color
    const horizon = u.uHorizon.value as THREE.Color
    const k = (dl.hemiIntensity * gain) / Math.PI
    top.copy(dl.skyTop)
    horizon.copy(dl.skyHorizon)
    // 天空渐变在朝上平面上的余弦加权平均：∫ 2y·mix(h, t, √y) dy = 0.2 h + 0.8 t。逐通道缩放到半球光的天色
    const fit = (c: 'r' | 'g' | 'b') => (dl.hemiSky[c] * k) / Math.max(1e-4, 0.2 * horizon[c] + 0.8 * top[c])
    // 天顶按色相缩放会过蓝或过灰，先向平均色靠一点再定标
    top.lerp(horizon, 0.25)
    const s = [fit('r'), fit('g'), fit('b')]
    for (const c of [top, horizon]) c.setRGB(c.r * s[0], c.g * s[1], c.b * s[2])
    ;(u.uGround.value as THREE.Color).copy(dl.hemiGround).multiplyScalar(k)
    ;(u.uSun.value as THREE.Vector3).copy(dl.keyDir)
    // 光晕占天光的一份，随主光的颜色；夜里是月晕
    ;(u.uGlow.value as THREE.Color).copy(dl.keyColor).multiplyScalar(dl.keyIntensity * 0.055)
    this.build()
  }

  private build() {
    const old = this.target
    this.target = this.pmrem.fromScene(this.sky, 0, 0.1, 100, { size: 128 })
    this.scene.environment = this.target.texture
    old?.dispose()
  }

  /** 上下文恢复之后重画：旧的渲染目标已随上下文一起没了，不去释放 */
  restore() {
    this.target = null
    this.build()
  }

  dispose() {
    this.target?.dispose()
    this.pmrem.dispose()
    this.mat.dispose()
    this.geo.dispose()
  }
}
