import * as THREE from 'three'

/**
 * 三级阴影的着色器部分：场景里恰好是三盏带阴影的平行光时，只算第一盏的光照，
 * 阴影在三张贴图间按方框选取。灯与方框的摆放见 town3d/sunShadows.ts。
 */
let installed = false

/** 往 three.js 的着色器片段里装三级阴影的分支（幂等） */
export function installCascades() {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk
  const COND = '( NUM_DIR_LIGHTS == 3 ) && ( NUM_DIR_LIGHT_SHADOWS == 3 ) && defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )'
  C.shadowmap_pars_fragment += /* glsl */ `
#if ${COND}
	// 一级阴影：8 点圆盘的硬件比较取样；方框之外不遮挡
	float cascadePCF( sampler2DShadow map, DirectionalLightShadow s, vec4 coord, float phi ) {
		vec3 c = coord.xyz / coord.w;
		c.z += s.shadowBias;
		if ( c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0 ) return 1.0;
		vec2 r = s.shadowRadius / s.shadowMapSize;
		float sum = 0.0;
		for ( int k = 0; k < 8; k ++ ) sum += textureLod( map, vec3( c.xy + vogelDiskSample( k, 8, phi ) * r, c.z ), 0.0 );
		return sum * 0.125;
	}
	// 片元在这一级方框里的权重：内部为 1，靠近边缘渐变到 0
	float cascadeWeight( vec4 coord ) {
		vec3 c = coord.xyz / coord.w;
		vec2 e = min( c.xy, 1.0 - c.xy );
		return step( c.z, 1.0 ) * smoothstep( 0.015, 0.09, min( e.x, e.y ) );
	}
#endif
`
  const src = C.lights_fragment_begin
  const a = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )')
  const b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )')
  if (a < 0 || b < a) {
    // three.js 改了这段片段的写法：退回三盏灯各算各的（只有主光有强度，近级之外没有阴影），不至于出错
    console.warn('softShadow: lights_fragment_begin 的结构变了，三级阴影没有装上')
    return
  }
  C.lights_fragment_begin =
    src.slice(0, a) +
    /* glsl */ `
#if ${COND} && defined( RE_Direct )
	// 沙盘的主光（见 town3d/sunShadows.ts）：第一盏灯的光照，三张阴影贴图
	getDirectionalLightInfo( directionalLights[ 0 ], directLight );
	if ( receiveShadow ) {
		// 全城一级的 shadowIntensity 借来传累积帧的取样旋转；近、中两级的是开关
		float sunPhi = ( interleavedGradientNoise( gl_FragCoord.xy ) + directionalLightShadows[ 2 ].shadowIntensity ) * PI2;
		float sunW0 = directionalLightShadows[ 0 ].shadowIntensity * cascadeWeight( vDirectionalShadowCoord[ 0 ] );
		float sunSh = 1.0;
		if ( sunW0 < 1.0 ) {
			float sunW1 = directionalLightShadows[ 1 ].shadowIntensity * cascadeWeight( vDirectionalShadowCoord[ 1 ] );
			if ( sunW1 < 1.0 ) sunSh = cascadePCF( directionalShadowMap[ 2 ], directionalLightShadows[ 2 ], vDirectionalShadowCoord[ 2 ], sunPhi );
			if ( sunW1 > 0.0 ) sunSh = mix( sunSh, cascadePCF( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ], vDirectionalShadowCoord[ 1 ], sunPhi ), sunW1 );
		}
		if ( sunW0 > 0.0 ) sunSh = mix( sunSh, cascadePCF( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ], vDirectionalShadowCoord[ 0 ], sunPhi ), sunW0 );
		directLight.color *= sunSh;
	}
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#else
` +
    src.slice(a, b) +
    '\n#endif\n\n' +
    src.slice(b)
}
