/* RedLine Rush: realistic City Drive (sample street).
   Runs beside the original game code and shares its save, buttons and HUD. */
import * as THREE from './lib/three.module.min.js';
import { GLTFLoader } from './lib/GLTFLoader.js';
import * as ST from './stickers.js';
import { MeshoptDecoder } from './lib/meshopt_decoder.module.js';

REAL.stickers = ST;
const P = CITY_P, K = CITY_K, L = CITY_L, RW = CITY_RW, HALF = 41;     // HALF: half width of a building plot
const A = 'assets/';
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const mixv = (a, b, t) => a + (b - a) * t;

/* ---------- quality ---------- */
const TOUCH = matchMedia('(pointer:coarse)').matches;
const Q = {
  high: { name: 'high', px: 1080 * 1920 * 1.35, out: 1080 * 1920 * 1.8, dpr: 2, top: 1, msaa: 4, near: 2048, far: 4096, pcss: [12, 22], refl: 0.5, vol: 22, volScale: 0.5, ao: 14, blur: 9, people: 30, traffic: 14, palmNear: 85, palmMid: 420, aniso: 12, car: 'car-hi', dust: 500, far_: 1500, shadowR: 46 },
  low:  { name: 'low', px: 1280 * 720 * 0.95, out: 1.7e6, dpr: 3, top: 1, msaa: 2, near: 1024, far: 2048, pcss: [0, 7], refl: 0.3, vol: 8, volScale: 0.25, ao: 6, blur: 5, people: 16, traffic: 10, palmNear: 40, palmMid: 230, aniso: 10, car: 'car-lo', dust: 160, far_: 1100, shadowR: 36 }
};
function pickQuality() {
  const f = new URLSearchParams(location.search).get('q'); if (Q[f]) return Q[f];
  if (save.settings.look && Q[save.settings.look]) return Q[save.settings.look];
  return Q[TOUCH || save.settings.quality === 'low' ? 'low' : 'high'];
}

/* ---------- shared shader values ---------- */
const G = {
  uTime: { value: 0 }, uNight: { value: 0 }, uSunDir: { value: V3(0, 1, 0) }, uSunCol: { value: new THREE.Color() },
  uNoise: { value: null }, uStoneC: { value: null }, uStoneN: { value: null },
  uRefl: { value: null }, uReflM: { value: new THREE.Matrix4() }, uReflOn: { value: 0 }, uReflLod: { value: 1 },
  uLampCol: { value: new THREE.Color(1.0, 0.74, 0.46) }, uLampI: { value: 0 }, uLampMap: { value: null }, uLampBox: { value: new THREE.Vector4() },
  uCars: { value: Array.from({ length: 10 }, () => new THREE.Vector4(0, 0, 0, -1)) }, uCarSize: { value: Array.from({ length: 10 }, () => new THREE.Vector2(1, 2.1)) },
  uGlow: { value: new THREE.Color(0, 0, 0) }, uWet: { value: 1 }, uFogCol: { value: new THREE.Color() }, uFogSun: { value: new THREE.Color() }, uFogD: { value: 0.0016 }, uFr: { value: 0 }
};

/* ---------- global shader patches: world position, soft shadows, street lamps, fog ---------- */
const C = THREE.ShaderChunk;
C.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
#endif
varying vec3 vWP;`;
C.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
#endif
{ vec4 w_ = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  w_ = instanceMatrix * w_;
#endif
  vWP = ( modelMatrix * w_ ).xyz; }`;
/* Some phones answer a few hard sums with "not a number" or "endless". One such dot in the reflection picture turns the
   whole car white, so every colour is checked by its bits here (a plain comparison can be optimised away) and kept in range. */
const OKC = `vec3 okc( vec3 c ) { c = mix( c, vec3( 0.0 ), equal( floatBitsToUint( c ) & uvec3( 0x7f800000u ), uvec3( 0x7f800000u ) ) ); return clamp( c, vec3( 0.0 ), vec3( 240.0 ) ); }
`;
C.fog_pars_fragment = OKC + `
varying vec3 vWP;
uniform vec3 uFogCol, uFogSun; uniform float uFogD; uniform vec3 uSunDir;
vec3 applyFog( vec3 c ) {
  vec3 d = vWP - cameraPosition; float l = length( d ); d /= max( l, 1e-3 );
  float h = exp( - max( vWP.y, 0.0 ) * 0.006 );
  float f = 1.0 - exp( - l * uFogD * mix( 0.45, 1.0, h ) );
  float s = pow( max( dot( d, uSunDir ), 0.0 ), 6.0 );
  return mix( c, uFogCol + uFogSun * s, f );
}`;
C.fog_fragment = `
#ifdef USE_FOG
  gl_FragColor.rgb = applyFog( gl_FragColor.rgb );
#endif
  gl_FragColor.rgb = okc( gl_FragColor.rgb );`;
C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace('float getShadow(', `
  uniform float uFr;
  float ign( vec2 p ) { p += 5.588238 * uFr; return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
  vec2 vogel( int i, float n, float a ) { float r = sqrt( ( float( i ) + 0.5 ) / n ); float t = float( i ) * 2.39996323 + a; return r * vec2( cos( t ), sin( t ) ); }
  float softSun( sampler2D m, vec2 size, float bias, float radius, vec4 c ) {
    // contact hardening: near the caster the edge is sharp, further away it gets softer
    c.xyz /= c.w; c.z += bias;
    float a = ign( gl_FragCoord.xy ) * 6.2831853, pen = radius, n = 0.0;
    #if PCSS_B > 0
      float b = 0.0;
      for ( int i = 0; i < PCSS_B; i ++ ) { vec2 vo = vogel( i, float( PCSS_B ), a ) * radius; float d = unpackRGBAToDepth( texture2D( m, c.xy + vo ) ); if ( d < c.z - length( vo ) * SUN_SLOPE ) { b += d; n += 1.0; } }
      if ( n < 0.5 ) return 1.0;
      pen = clamp( ( c.z - b / n ) * SUN_SIZE, 0.9 / size.x, radius );
    #else
      pen = 1.8 / size.x;
    #endif
    float s = 0.0;
    for ( int i = 0; i < PCSS_F; i ++ ) { vec2 vo = vogel( i, float( PCSS_F ), a ) * pen; s += texture2DCompare( m, c.xy + vo, c.z - length( vo ) * SUN_SLOPE ); }
    s /= float( PCSS_F );
    #if PCSS_B > 0
      s = mix( 1.0, s, smoothstep( 0.0, 0.16, n / float( PCSS_B ) ) );
    #endif
    return s;
  }
  float farSun( sampler2D m, vec2 size, float bias, vec4 c ) {
    c.xyz /= c.w; c.z += bias; float a = ign( gl_FragCoord.xy ) * 6.2831853, s = 0.0;
    if ( c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0 ) return 1.0;
    for ( int i = 0; i < 6; i ++ ) s += texture2DCompare( m, c.xy + vogel( i, 6.0, a ) * 2.2 / size.x, c.z );
    return s / 6.0;
  }
  float getShadow(`);
const LB = C.lights_fragment_begin, d0 = LB.indexOf('#if ( NUM_DIR_LIGHTS > 0 )'), d1 = LB.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
C.lights_fragment_begin = LB.slice(0, d0) + `
float gSun = 1.0;
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
  { DirectionalLight dl = directionalLights[ 0 ];
    getDirectionalLightInfo( dl, directLight );
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
      if ( receiveShadow ) {
        vec3 q = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
        vec2 e = smoothstep( vec2( 0.42 ), vec2( 0.49 ), abs( q.xy - 0.5 ) ); float o = max( e.x, e.y );
        float sf = farSun( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowBias, vDirectionalShadowCoord[ 1 ] );
        float sn = o < 1.0 ? softSun( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] ) : 1.0;
        gSun = mix( sn, sf, o );
      }
    #endif
    #ifdef SUN_MASK
      gSun *= SUN_MASK;
    #endif
    directLight.color *= gSun;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    #ifdef SSS
      // light that enters skin or a leaf and comes out again: wraps round the edge and shines through from behind
      vec3 sL = directLight.direction; float ndl = dot( geometryNormal, sL );
      vec3 wrap = saturate( ( ndl + SSS_WRAP ) / ( ( 1.0 + SSS_WRAP ) * ( 1.0 + SSS_WRAP ) ) ) - vec3( saturate( ndl ) );
      float thru = pow( saturate( dot( geometryViewDir, - normalize( sL + geometryNormal * 0.35 ) ) ), 3.0 ) + 0.35 * saturate( - ndl );
      reflectedLight.directDiffuse += directLight.color * ( max( wrap, vec3( 0.0 ) ) * SSS_COL + thru * SSS_THRU ) * BRDF_Lambert( material.diffuseColor ) * sssMask;
    #endif
  }
#endif
` + LB.slice(d1);
C.lights_pars_begin += `
uniform vec3 uLampCol; uniform float uLampI;
#ifdef LAMP_MAP
  uniform highp sampler2D uLampMap; uniform vec4 uLampBox;
#endif
#ifdef USE_LAMPS
  // street lamps stand in a regular pattern, so any point can work out its nearest ones: every lamp gives light at no extra cost
  void lampAt( const in vec3 lp, const in vec3 wp, out vec3 dir, out vec3 col ) {
    vec3 d = lp - wp; float r2 = dot( d, d ); d /= sqrt( r2 );
    col = uLampCol * uLampI * smoothstep( 0.12, 0.62, d.y ) * smoothstep( 1300.0, 200.0, r2 ) / ( 1.0 + r2 ); dir = ( viewMatrix * vec4( d, 0.0 ) ).xyz;
  }
#endif`;
C.lights_fragment_end = `
#ifdef LAMP_MAP
  { ivec2 lc_ = ivec2( clamp( ( vWP.xz - uLampBox.xy ) * uLampBox.z, 0.0, uLampBox.w - 1.0 ) ); vec3 dirL, colL; if ( distance( vWP.xz, uLampBox.xy + 0.5 * uLampBox.w / uLampBox.z ) < 0.7 * uLampBox.w / uLampBox.z )
    for ( int i = 0; i < 2 + LAMP_N; i ++ ) { lampAt( texelFetch( uLampMap, ivec2( lc_.x * 4 + i, lc_.y ), 0 ).xyz, vWP, dirL, colL ); directLight.direction = dirL; directLight.color = colL; directLight.visible = true;
      if ( colL.r > 0.002 ) RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); } }
#elif defined( USE_LAMPS )
  { const float S = ${(P / 3).toFixed(4)}; float kx = floor( vWP.x / ${P}.0 + 0.5 ) * ${P}.0, kz = floor( vWP.z / ${P}.0 + 0.5 ) * ${P}.0;
    vec3 dirL, colL;
    for ( int a = 0; a < 2; a ++ ) {
      bool zr = a == 0; float al = zr ? vWP.z : vWP.x, ac = zr ? vWP.x - kx : vWP.z - kz; if ( abs( ac ) > 34.0 ) continue;
      float n0 = floor( al / S );
      for ( int i = 0; i < LAMP_N; i ++ ) { float t = ( n0 + ( LAMP_N == 1 ? 0.5 : ( fract( al / S ) > 0.5 ? float( i ) : - float( i ) ) + 0.5 ) ) * S;
        for ( int s = 0; s < 2; s ++ ) { float o = s == 0 ? 7.2 : - 7.2; vec3 lp = zr ? vec3( kx + o, 8.6, t ) : vec3( t, 8.6, kz + o );
          lampAt( lp, vWP, dirL, colL ); directLight.direction = dirL; directLight.color = colL; directLight.visible = true;
          if ( colL.r > 0.002 ) { vec3 sp0 = reflectedLight.directSpecular; RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); if ( LAMP_N == 1 ) reflectedLight.directSpecular = mix( sp0, reflectedLight.directSpecular, smoothstep( 0.0, 0.22, 0.5 - abs( fract( al / S ) - 0.5 ) ) ); } } } } }
#endif
` + C.lights_fragment_end;

/* Every material in the street goes through here, so they all share fog, lamps and shadows. */
let NIGHT = false, QUAL = Q.high, TRK = false;
function fx(m, o = {}) {
  m.defines = Object.assign(m.defines || {}, { PCSS_B: QUAL.pcss[0], PCSS_F: QUAL.pcss[1], SUN_SIZE: '0.11', SUN_SLOPE: '0.24', LAMP_N: QUAL === Q.high ? 2 : 1 }, NIGHT ? (TRK ? { USE_LAMPS: 1, LAMP_MAP: 1 } : { USE_LAMPS: 1 }) : {}, o.defines || {});
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, G, o.uniforms || {});
    s.vertexShader = (o.vpars || '') + '\n' + s.vertexShader;
    if (o.vnormal) s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + o.vnormal);
    if (o.vert) s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + o.vert);
    s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_pars_fragment>', '#include <clipping_planes_pars_fragment>\nfloat sssMask = 1.0;\nuniform float uTime, uNight; uniform sampler2D uNoise, uStoneC, uStoneN;\n' + (o.fpars || ''));
    if (o.color) s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + o.color);
    if (o.rough) s.fragmentShader = s.fragmentShader.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + o.rough);
    if (o.normal) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + o.normal);
    if (o.emis) s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + o.emis);
    if (o.phys) s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n' + o.phys);
    if (o.maps) s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + o.maps);
    if (o.end) s.fragmentShader = s.fragmentShader.replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + o.end);
  };
  const tk_ = TRK ? 't' : ''; m.customProgramCacheKey = () => (o.key || m.type + m.name) + NIGHT + QUAL.name + tk_;
  return m;
}

/* ---------- loading ---------- */
const TL = new THREE.TextureLoader(), GL = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = {};
const once = (k, f) => cache[k] || (cache[k] = f());
function tex(name, srgb, repeat = true) {
  return once(name, () => TL.loadAsync(A + name).then(t => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; else t.flipY = false;
    t.anisotropy = QUAL.aniso; return t;
  }));
}
async function loadPeople(n) {
  const list = (await (await fetch(A + 'people/people.json')).json()).slice(0, n);
  return Promise.all(list.map(async p => {
    const [buf, map] = await Promise.all([fetch(A + 'people/' + p.n + '.bin').then(r => r.arrayBuffer()), tex('people/' + p.n + '.webp', true, false)]);
    const N = p.v * p.f, dv = new DataView(buf), pos = new Uint16Array((N + p.v) * 4), nor = new Uint8Array((N + p.v) * 4), h = THREE.DataUtils.toHalfFloat;
    for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) {
      pos[i * 4 + c] = h(dv.getInt16(i * 12 + c * 2, true) / 32767 * 2.5); nor[i * 4 + c] = dv.getInt8(i * 12 + 8 + c) + 128;
    }
    { // a standing pose: the two moments when the feet pass each other, averaged
      const g = (f, i, c) => dv.getInt16((f * p.v + i) * 12 + c * 2, true) / 32767 * 2.5; let best = 0, bw = 1e9; for (let f = 0; f < p.f; f++) { let a = 1e9, b = -1e9; for (let i = 0; i < p.v; i++) if (g(f, i, 1) < 0.16) { const z = g(f, i, 2); a = Math.min(a, z); b = Math.max(b, z); } if (b - a < bw) { bw = b - a; best = f; } }
      const o = (best + p.f / 2) % p.f; for (let i = 0; i < p.v; i++) for (let c = 0; c < 3; c++) { pos[(N + i) * 4 + c] = h((g(best, i, c) + g(o, i, c)) / 2); nor[(N + i) * 4 + c] = (nor[(best * p.v + i) * 4 + c] + nor[(o * p.v + i) * 4 + c]) / 2; } p.rest = best / p.f; }
    const mk = (d, t) => { const x = new THREE.DataTexture(d, p.v, p.f + 1, THREE.RGBAFormat, t); x.needsUpdate = true; return x; };
    const o = N * 12, u16 = new Uint16Array(buf.slice(o)), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p.v * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(p.v * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(u16.slice(0, p.v * 2), 2, true));
    g.setAttribute('vid', new THREE.BufferAttribute(Float32Array.from({ length: p.v }, (_, i) => i), 1));
    g.setIndex(new THREE.BufferAttribute(u16.slice(p.v * 2, p.v * 2 + p.i), 1));
    return Object.assign(p, { g, map, pt: mk(pos, THREE.HalfFloatType), nt: mk(nor, THREE.UnsignedByteType) });
  }));
}

/* ---------- small geometry helpers ---------- */
function merge(list) {                       // join simple geometries (position, normal, uv, optional color)
  let nv = 0, ni = 0; list.forEach(g => { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; });
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3).fill(1), idx = new Uint32Array(ni); let v = 0, k = 0;
  for (const g of list) { const a = g.attributes, n = a.position.count;
    pos.set(a.position.array, v * 3); nor.set(a.normal.array, v * 3); if (a.uv) uv.set(a.uv.array, v * 2); if (a.color) col.set(a.color.array, v * 3);
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[k++] = g.index.getX(i) + v; else for (let i = 0; i < n; i++) idx[k++] = i + v;
    v += n; }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  o.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); o.setAttribute('color', new THREE.BufferAttribute(col, 3)); o.setIndex(new THREE.BufferAttribute(idx, 1)); return o;
}
const paintG = (g, r, gg, b) => { const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set([r, gg, b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (r0, r1, h, n, x = 0, y = 0, z = 0) => new THREE.CylinderGeometry(r0, r1, h, n).translate(x, y, z);
function inst(scene, geo, mat, items, { cast = true, receive = true, color = false } = {}) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length)), d = new THREE.Object3D(), c = new THREE.Color();
  items.forEach((it, i) => { d.position.set(...it.p); d.rotation.set(it.rx || 0, it.ry || 0, 0, 'YXZ'); if (typeof it.s === 'number') d.scale.setScalar(it.s); else d.scale.set(...(it.s || [1, 1, 1])); d.updateMatrix(); m.setMatrixAt(i, d.matrix); if (color) m.setColorAt(i, c.set(it.c ?? 0xffffff)); });
  m.count = items.length; m.castShadow = cast; m.receiveShadow = receive; m.computeBoundingSphere(); scene.add(m); return m;
}

/* ---------- ground: asphalt, markings, puddles, paving, kerbs ---------- */
const GLSL_GROUND = `
uniform sampler2D uAc, uAn, uPc, uPn, uGc, uGn, uRefl; uniform mat4 uReflM; uniform float uReflOn, uWet, uReflLod;
uniform vec4 uCars[ 10 ]; uniform vec2 uCarSize[ 10 ]; uniform vec3 uGlow;
float gRough, gWet, gCar, gRim; vec3 gN, gGlow;
float line( float d, float w ) { float a = fwidth( d ) * 0.75 + 0.004; return 1.0 - smoothstep( w - a, w + a, abs( d ) ); }
float band( float x, float a, float b ) { float w = fwidth( x ) * 0.75 + 0.004; return smoothstep( a - w, a + w, x ) * ( 1.0 - smoothstep( b - w, b + w, x ) ); }
float h12( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
void carShade( vec2 p ) {
  gCar = 1.0; gGlow = vec3( 0.0 );
  for ( int i = 0; i < 10; i ++ ) { vec4 c = uCars[ i ]; if ( c.w < 0.0 ) continue; vec2 d = p - c.xy; if ( dot( d, d ) > 40.0 ) continue;
    float s = sin( c.z ), k = cos( c.z ); vec2 q = abs( vec2( d.x * k - d.y * s, d.x * s + d.y * k ) ) - uCarSize[ i ] * 0.86;
    float sd = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ); gCar *= mix( 0.12, 1.0, smoothstep( - 0.32, 0.75, sd ) );
    if ( i == 0 ) gGlow = uGlow * exp( - max( sd, 0.0 ) * 1.7 ) * smoothstep( -1.2, 0.1, sd ); }
}
vec3 planar( vec3 wp, vec3 n, float rough ) {
  vec4 q = uReflM * vec4( wp + vec3( n.x, 0.0, n.z ) * 1.6, 1.0 ); vec2 uv = q.xy / q.w; float l = rough * uReflLod; vec3 c = vec3( 0.0 );
  float j = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
  for ( int i = 0; i < 5; i ++ ) c += min( textureLod( uRefl, uv + vec2( 0.0, ( float( i ) - 2.0 + j ) * rough * 0.05 ), l ).rgb, vec3( 6.0 ) );
  return c / 5.0;
}`;
function groundTex(t) { return { uAc: { value: t.ac }, uAn: { value: t.an }, uPc: { value: t.pc }, uPn: { value: t.pn }, uGc: { value: t.gc }, uGn: { value: t.gn } }; }
const GROUND_NORMAL = `normal = normalize( ( viewMatrix * vec4( gN, 0.0 ) ).xyz );`;
const GROUND_REFL = `if ( uReflOn > 0.5 ) { float k = ( 1.0 - smoothstep( 0.38, 0.75, gRough ) ) * ( 1.0 - smoothstep( 0.5, 1.4, vWP.y ) ); if ( k > 0.0 ) radiance = mix( radiance, planar( vWP, gN, gRough ), k ); }`;
const GROUND_END = `reflectedLight.indirectDiffuse *= gCar; reflectedLight.directDiffuse *= mix( gCar, 1.0, 0.55 ); reflectedLight.indirectSpecular *= mix( gCar, 1.0, 0.25 );
  reflectedLight.indirectDiffuse += gGlow * ( diffuseColor.rgb + 0.05 ); reflectedLight.indirectSpecular += gGlow * gWet * 0.05;`;

function roadMaterial(t) {
  return fx(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }), {
    key: 'road', uniforms: groundTex(t), fpars: GLSL_GROUND,
    color: `
    vec2 p = vWP.xz; carShade( p );
    vec4 n1 = texture2D( uNoise, p / 61.0, 2.0 ), n2 = texture2D( uNoise, p / 13.0 + 0.37, 1.2 ), n3 = texture2D( uNoise, p / 3.1 );
    vec2 lp = p - floor( p / ${P}.0 + 0.5 ) * ${P}.0;               // metres from the nearest junction
    bool zr = abs( lp.x ) < 7.5 && abs( lp.y ) > 7.0, xr = abs( lp.y ) < 7.5 && abs( lp.x ) > 7.0;
    float ac = zr ? lp.x : lp.y, al = zr ? abs( lp.y ) : abs( lp.x ), sg = zr ? sign( lp.y ) : sign( lp.x ); vec2 cell = floor( p / ${P}.0 + 0.5 );
    // two scales of the same asphalt hide the repeat
    vec3 c = texture2D( uAc, p / 2.4 ).rgb; c = mix( c, texture2D( uAc, p.yx / 3.7 + 0.31 ).rgb, 0.35 );
    vec3 an = texture2D( uAn, p / 2.4 ).rgb; vec2 nn = an.xy * 2.0 - 1.0; float rg = an.b;
    c *= 0.86 + 0.42 * ( n1.r - 0.5 ) + 0.22 * ( n2.g - 0.5 ) + 0.16;
    if ( zr || xr ) {
      float w = abs( abs( ac ) - 3.5 ); float tr = exp( - pow( ( w - 0.85 ) * 2.3, 2.0 ) );          // tyre tracks polish the road
      c *= 1.0 - 0.17 * tr; rg -= 0.10 * tr; c *= 1.0 - 0.20 * exp( - w * w * 6.0 ) * smoothstep( 0.35, 0.75, n2.r ) * smoothstep( 40.0, 12.0, al ); // oil line before the lights
      float dust = smoothstep( 5.6, 7.0, abs( ac ) ); c = mix( c, vec3( 0.32, 0.27, 0.20 ), dust * ( 0.20 + 0.35 * n2.r ) );
    }
    float seam = max( n3.b * smoothstep( 0.52, 0.7, n1.g ), 0.0 ); c *= 1.0 - 0.55 * seam;                   // cracks
    vec2 pc = floor( p / vec2( 23.0, 17.0 ) ); float ph = h12( pc ); vec2 pq = abs( ( fract( p / vec2( 23.0, 17.0 ) ) - 0.5 ) * vec2( 23.0, 17.0 ) - ( vec2( h12( pc + 3.0 ), h12( pc + 7.0 ) ) - 0.5 ) * 9.0 );
    if ( ph > 0.62 ) { vec2 ps = vec2( 1.0 + 1.6 * h12( pc + 1.0 ), 0.8 + 2.2 * h12( pc + 2.0 ) ); float e = max( pq.x - ps.x, pq.y - ps.y ); float in_ = 1.0 - smoothstep( 0.0, 0.03, e ); c = mix( c, c * 0.62, in_ ); c *= 1.0 - 0.45 * line( e, 0.025 ); }
    // markings
    float wear = smoothstep( 0.20, 0.52, n3.g + 0.35 * n2.g ) * ( 0.82 + 0.18 * rg ); float mk = 0.0, yl = 0.0;
    if ( zr || xr ) {
      if ( al > 11.9 ) { mk = al < 26.0 ? max( line( ac - 0.13, 0.055 ), line( ac + 0.13, 0.055 ) ) : line( ac, 0.07 ) * band( fract( al / 6.0 ) * 6.0, 1.5, 4.5 ); yl = line( abs( ac ) - 6.35, 0.06 ); }
      if ( al > 7.5 && al < 10.8 ) mk = band( al, 7.7, 10.5 ) * band( fract( ac + 0.25 ), 0.0, 0.5 ) * ( 1.0 - smoothstep( 6.3, 6.35, abs( ac ) ) );
      float side = ( zr ? 1.0 : - 1.0 ) * sg * ac; if ( side > 0.2 && side < 6.3 ) mk = max( mk, band( al, 11.25, 11.65 ) );
      float ax = side - 3.5, ay = al - 17.0; if ( abs( ax ) < 1.2 && abs( ay ) < 2.6 ) { float sh = line( ax, 0.09 ) * band( ay, - 1.0, 2.2 ), hd = ( 1.0 - smoothstep( 0.0, 0.03, abs( ax ) - ( ay + 2.3 ) * 0.33 ) ) * band( ay, - 2.3, - 1.0 ); mk = max( mk, max( sh, hd ) ); }
    }
    c = mix( c, vec3( 0.66, 0.65, 0.62 ), mk * wear ); c = mix( c, vec3( 0.68, 0.47, 0.10 ), yl * wear ); float pt = max( mk, yl ) * wear; rg = mix( rg, 0.52, pt ); nn *= 1.0 - 0.55 * pt;
    // manhole covers and kerb drains
    if ( zr || xr ) { float mi = floor( ( zr ? p.y : p.x ) / 27.0 ); vec2 mc = vec2( ac - ( h12( vec2( mi, cell.x + cell.y * 3.0 ) ) > 0.5 ? 2.1 : - 4.3 ), fract( ( zr ? p.y : p.x ) / 27.0 ) * 27.0 - 13.0 ); float r = length( mc );
      if ( r < 0.5 ) { float in_ = 1.0 - smoothstep( 0.40, 0.42, r ); vec2 g = abs( fract( mc * 9.0 ) - 0.5 ); float st = smoothstep( 0.18, 0.24, max( g.x, g.y ) ); c = mix( c, vec3( 0.075, 0.07, 0.066 ) * ( 0.75 + 0.5 * st ), in_ ); rg = mix( rg, 0.42, in_ ); c *= 1.0 - 0.7 * line( r - 0.41, 0.018 ); nn *= 1.0 - in_; } }
    // water: damp patches with real puddles in the low spots, left after the street was washed
    float edge = smoothstep( 4.4, 6.9, abs( ac ) ) * ( zr || xr ? 1.0 : 0.0 ); float lowS = n1.r * 0.66 + n2.r * 0.24 + n3.r * 0.02 + edge * 0.10;
    float damp = smoothstep( 0.520 - 0.115 * uNight, 0.602 - 0.10 * uNight, lowS ) * uWet, pud = smoothstep( 0.590 - 0.065 * uNight, 0.616 - 0.055 * uNight, lowS ) * uWet;
    c *= mix( vec3( 1.0 ), vec3( 0.50, 0.50, 0.53 ), damp ); rg = mix( rg, mix( 0.56, 0.34, uNight ), damp * 0.85 ); rg = mix( rg, 0.045, pud ); nn *= mix( 1.0, 0.45, damp ) * ( 1.0 - pud );
    vec2 rp = ( texture2D( uNoise, p / 1.9 + vec2( uTime * 0.035, uTime * 0.02 ) ).rg - 0.5 ) * 0.02 * pud; nn = nn * 0.85 + rp;
    float far_ = clamp( length( cameraPosition - vWP ) / 90.0, 0.0, 1.0 ); nn *= 1.0 - 0.75 * far_;
    gN = normalize( vec3( nn.x, 1.0, nn.y ) ); gRough = clamp( rg, 0.04, 1.0 ); gWet = damp; gRim = 1.0 - 0.85 * 4.0 * pud * ( 1.0 - pud );
    diffuseColor.rgb = c;`,
    rough: `roughnessFactor = gRough;`, normal: GROUND_NORMAL, maps: GROUND_REFL, end: GROUND_END + ' reflectedLight.directSpecular = min( reflectedLight.directSpecular * gRim, vec3( 1.6 ) );'
  });
}
function paveMaterial(t) {
  return fx(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }), {
    key: 'pave', uniforms: groundTex(t), vpars: 'attribute float aGarden; varying float vGarden; varying vec3 vLN;', vert: 'vGarden = aGarden; vLN = normal;', fpars: GLSL_GROUND + 'varying float vGarden; varying vec3 vLN;',
    color: `
    vec2 p = vWP.xz; carShade( p ); vec2 lp = p - ( floor( p / ${P}.0 ) + 0.5 ) * ${P}.0;          // metres from the middle of the block
    vec2 al = abs( lp ); vec2 cq = al - 44.0; float dE = 4.0 - ( length( max( cq, 0.0 ) ) + min( max( cq.x, cq.y ), 0.0 ) );   // distance in from the kerb edge
    vec4 n1 = texture2D( uNoise, p / 47.0 ), n2 = texture2D( uNoise, p / 9.0 + 0.2 );
    vec3 c, an; vec2 nn;
    bool top = vLN.y > 0.5; float run = al.x > al.y ? lp.y : lp.x, toJ = 55.0 - abs( run );
    if ( ! top || dE < 0.32 ) {   // kerb stones
      c = texture2D( uStoneC, vec2( run, vWP.y + dE ) / 2.2 ).rgb * vec3( 0.62, 0.60, 0.56 ); an = texture2D( uStoneN, vec2( run, dE ) / 2.2 ).rgb; nn = ( an.xy * 2.0 - 1.0 ) * 0.6;
      float jt = abs( fract( run ) - 0.5 ); if ( toJ < 24.0 && toJ > 9.0 ) { float k = step( 0.5, fract( run * 0.5 ) ); c = mix( c, k > 0.5 ? vec3( 0.62, 0.43, 0.06 ) : vec3( 0.045 ), 0.85 * smoothstep( 0.2, 0.45, n2.g ) ); }
      c *= 1.0 - 0.6 * smoothstep( 0.488, 0.497, jt ); if ( ! top ) c *= mix( 0.45, 1.0, clamp( vWP.y / 0.14, 0.0, 1.0 ) ); an.b = an.b * 0.95;
    } else {
      c = texture2D( uPc, p / 1.6 ).rgb; an = texture2D( uPn, p / 1.6 ).rgb; nn = ( an.xy * 2.0 - 1.0 );
      float strip = band( dE, 0.9, 1.5 ); c *= mix( vec3( 1.0 ), vec3( 0.55, 0.53, 0.52 ), strip );                        // darker guide band
      c *= 0.84 + 0.5 * ( n1.r - 0.5 ) + 0.3 * ( n2.r - 0.5 ) + 0.14; c = mix( c, c * vec3( 0.55 ), smoothstep( 0.63, 0.72, n2.g ) * 0.35 );
      if ( vGarden > 0.5 && dE > 5.4 ) {
        vec2 g = lp / 1.0; float path = min( abs( abs( g.x ) - 0.0 ), abs( g.y ) ); float r = length( g ); float isP = 1.0 - smoothstep( 1.55, 1.7, min( path, abs( r - 17.0 ) ) );
        vec3 gc = texture2D( uGc, p / 2.0 ).rgb * ( 0.75 + 0.7 * n1.r + 0.25 * ( n2.r - 0.5 ) ); gc = mix( gc, gc * vec3( 1.35, 1.12, 0.75 ), smoothstep( 0.5, 0.75, n1.g ) * 0.6 ); vec3 gn = texture2D( uGn, p / 2.0 ).rgb;
        c = mix( gc, c, isP ); an = mix( gn, an, isP ); nn = mix( gn.xy * 2.0 - 1.0, nn, isP ); c *= 1.0 - 0.5 * line( min( path, abs( r - 17.0 ) ) - 1.62, 0.09 );
      }
      // tree pits: soil and a steel frame round each palm
      float pr = 1e3; for ( int i = 0; i < 4; i ++ ) pr = min( pr, abs( run + 55.0 - ( 14.0 + 22.0 * float( i ) ) ) ); vec2 pq = vec2( pr, abs( dE - 3.0 ) );
      float pm = max( pq.x, pq.y ); if ( pm < 0.95 ) { float in_ = 1.0 - smoothstep( 0.80, 0.82, pm ); vec3 so = mix( vec3( 0.12, 0.075, 0.045 ), vec3( 0.20, 0.13, 0.08 ), n2.g ) * ( 0.6 + 0.8 * texture2D( uStoneN, p / 0.7 ).r ); c = mix( c, so, in_ ); an.b = mix( an.b, 0.95, in_ ); c = mix( c, vec3( 0.10, 0.10, 0.105 ), line( pm - 0.86, 0.045 ) ); }
      // dirt and shade where paving meets the wall
      if ( vGarden < 0.5 ) { float w = 7.0 - dE; c *= mix( 0.62, 1.0, smoothstep( 0.0, 0.7, w ) ); }
    }
    float damp = smoothstep( 0.55, 0.64, n1.r * 0.6 + n2.r * 0.4 ) * uWet * ( 0.55 + 0.45 * uNight ); float rg = mix( an.b, 0.30, damp ); c *= mix( 1.0, 0.66, damp ); if ( vGarden > 0.5 && dE > 5.4 ) { rg = an.b; }
    float far_ = clamp( length( cameraPosition - vWP ) / 80.0, 0.0, 1.0 ); nn *= ( 1.0 - 0.75 * far_ ) * mix( 1.0, 0.6, damp );
    gN = top ? normalize( vec3( nn.x, 1.0, nn.y ) ) : inverseTransformDirection( normalize( vNormal ), viewMatrix ); gRough = clamp( rg, 0.05, 1.0 ); gWet = damp;
    diffuseColor.rgb = c;`,
    rough: `roughnessFactor = gRough;`, normal: GROUND_NORMAL, maps: GROUND_REFL,
    emis: `if ( uNight > 0.5 && vGarden < 0.5 ) { vec2 lq = abs( vWP.xz - ( floor( vWP.xz / ${P}.0 ) + 0.5 ) * ${P}.0 ); float w = max( lq.x, lq.y ) - 41.0; float sp = 0.5 + 0.5 * sin( ( lq.x > lq.y ? vWP.z : vWP.x ) * 0.62 ); totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.80, 0.55 ) * 1.5 * exp( - max( w, 0.0 ) * 0.55 ) * ( 0.35 + 0.65 * sp ); }`,
    end: GROUND_END
  });
}

/* ---------- buildings: one box, many copies; the shader draws walls, windows and rooms ---------- */
const FACADE = `
varying vec3 vLP, vLN; flat varying vec3 vSize; flat varying vec4 vInfo; flat varying vec3 vTint; uniform sampler2D uSigns;
float fRough, fMetal; vec3 fN, fEm, fSpec, fAlb; float fGlass, fAO;
float hh( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
float edgeIn( float d, float w ) { return smoothstep( - w, w, d ); }
// look through the glass into a small room: back wall, side walls, floor, ceiling with a lamp
vec3 room( vec2 m, vec2 cell, vec3 v, float depth, vec3 id, float shop, out float lit ) {
  float r = hh( id ), r2 = hh( id + 17.0 ), r3 = hh( id + 41.0 );
  lit = step( mix( 1.1, 0.48, uNight ), r2 + shop * 0.6 );
  vec3 inv = 1.0 / ( abs( v ) + 1e-4 ); vec2 tw = ( mix( m, cell - m, step( vec2( 0.0 ), v.xy ) ) ) * inv.xy; float tz = depth * inv.z; float t = min( min( tw.x, tw.y ), tz );
  vec3 h = vec3( m, 0.0 ) + v * t; float dz = - h.z / depth;
  vec3 wall = mix( vec3( 0.62, 0.56, 0.47 ), mix( vec3( 0.40, 0.45, 0.50 ), vec3( 0.58, 0.40, 0.30 ), r3 ), step( 0.45, r ) );
  vec3 c = wall; if ( t == tw.y ) c = v.y > 0.0 ? vec3( 0.72 ) : mix( vec3( 0.24, 0.17, 0.12 ), vec3( 0.42, 0.40, 0.38 ), r3 );
  float lamp = 0.0; if ( t == tw.y && v.y > 0.0 ) { vec2 q = abs( vec2( h.x / cell.x - 0.5, dz - 0.45 ) ); lamp = ( 1.0 - smoothstep( 0.10, 0.13, q.x ) ) * ( 1.0 - smoothstep( 0.16, 0.2, q.y ) ); }
  bool sw = shop > 0.5 && t == tw.x; if ( sw ) h.x = - h.z;
  if ( t == tz || sw ) { // shelves in shops, a picture or cupboard in flats
    if ( shop > 0.5 ) { vec2 s = vec2( h.x / 0.19, h.y / 0.42 ); vec2 si = floor( s ), sf = fract( s ); float k = hh( vec3( si, r * 50.0 ) ); float kr = hh( vec3( si.y, r * 31.0, floor( si.x / 3.0 ) ) ); vec3 g = mix( vec3( 0.50, 0.46, 0.40 ), 0.42 + 0.34 * cos( 6.28 * ( kr * 0.35 + r + vec3( 0.0, 0.10, 0.22 ) ) ), 0.65 ) * ( 0.65 + 0.5 * k ); float on = step( 0.12, sf.y ) * step( sf.x, 0.86 ) * step( sf.y, 0.45 + 0.5 * k ) * step( h.y, 2.6 ); c = mix( wall * 0.55, g * 0.75, on * 0.85 ); c *= mix( 0.25, 1.0, step( 0.07, sf.y ) ); }
    else { vec2 q = abs( h.xy - vec2( cell.x * ( 0.3 + 0.4 * r3 ), 1.5 ) ); if ( q.x < 0.55 && q.y < 0.4 ) c = 0.4 + 0.35 * cos( 6.28 * ( r2 + vec3( 0.0, 0.3, 0.6 ) ) ); }
  }
  float fall = mix( 1.0, 0.35, dz ); vec3 day = c * vec3( 0.30, 0.33, 0.38 ) * fall * fall * ( 1.0 - 0.6 * uNight ) * ( 0.5 + shop );
  vec3 on = mix( vec3( 1.0, 0.72, 0.42 ), vec3( 0.92, 0.96, 1.0 ), step( 0.6, r3 ) * 0.85 );
  float amb = 0.40 + 0.60 * ( 1.0 - abs( dz - 0.45 ) ) * ( 0.55 + 0.45 * h.y / cell.y );
  return day + lit * ( c * on * amb * mix( 0.22, 0.95, uNight ) * ( 1.0 + shop * 0.25 ) + lamp * on * mix( 0.9, 4.0, uNight ) );
}
void facade( vec3 V ) {   // V: world direction from the eye to the point
  float st = vInfo.x, sd = vInfo.y; vec3 N = floor( vLN + 0.5 ); vec3 T = abs( N.x ) > 0.5 ? vec3( 0.0, 0.0, - sign( N.x ) ) : vec3( sign( N.z ), 0.0, 0.0 );
  vec3 lp = vLP * vSize; float W = abs( N.x ) > 0.5 ? vSize.z : vSize.x; float u = dot( lp, T ) + W * 0.5, y = lp.y + vSize.y * 0.5, H = vSize.y;
  vec3 v = vec3( dot( V, T ), V.y, dot( V, N ) );              // into the wall is - z
  vec2 fw = vec2( max( fwidth( u ), 1e-4 ), max( fwidth( y ), 1e-4 ) ); float dist = length( cameraPosition - vWP );
  fN = N; fEm = vec3( 0.0 ); fMetal = 0.0; fGlass = 0.0; fSpec = vec3( 0.04 ); fAO = 1.0;
  vec3 stC = texture2D( uStoneC, vec2( u, y ) / 3.0 ).rgb; vec3 stN = texture2D( uStoneN, vec2( u, y ) / 3.0 ).rgb; vec4 nz = texture2D( uNoise, vec2( u + sd * 37.0, y * 0.6 ) / 41.0 );
  vec3 wall = stC * vTint * ( 0.86 + 0.32 * ( nz.r - 0.5 ) + 0.10 ); fRough = stN.b; vec2 dn = ( stN.xy * 2.0 - 1.0 ) * 0.5;
  if ( N.y > 0.5 ) { fAlb = stC * vec3( 0.52, 0.50, 0.47 ) * ( 0.8 + 0.5 * ( nz.g - 0.5 ) ); return; }
  float cw, ch, ml, mr, mb, mt, rec; float shop = 0.0; float y0 = 0.0;
  if ( st < 0.5 ) { cw = 1.55; ch = 3.6; ml = mr = 0.035; mb = 0.0; mt = 0.0; rec = 0.05; }                 // glass tower
  else if ( st < 1.5 ) { cw = 3.3; ch = 3.3; ml = mr = 0.72; mb = 0.75; mt = 0.55; rec = 0.32; }             // flats
  else if ( st < 2.5 ) { cw = 1.8; ch = 3.5; ml = mr = 0.03; mb = 1.05; mt = 0.35; rec = 0.22; }              // bands
  else { if ( y < 4.7 ) { cw = 5.125; ch = 4.7; ml = mr = 0.42; mb = 0.30; mt = 1.45; rec = 0.42; shop = 1.0; } else { cw = 2.5625; ch = 4.3; y0 = 4.7; ml = mr = 0.5; mb = 0.7; mt = 0.9; rec = 0.3; } } // shops below, offices above
  float n = max( 1.0, floor( W / cw + 0.5 ) ); cw = W / n; float yy = y - y0; float nf = max( 1.0, floor( ( ( st > 2.5 ? ( shop > 0.5 ? 4.7 : H - 4.7 ) : H - 1.2 ) ) / ch + 0.5 ) ); ch = ( st > 2.5 ? ( shop > 0.5 ? 4.7 : H - 4.7 ) : H - 1.2 ) / nf;
  vec2 cell = vec2( cw, ch ); vec2 ci = floor( vec2( u, yy ) / cell ); vec2 m = vec2( u, yy ) - ci * cell; vec3 id = vec3( ci + sd * 91.0, sd * 13.0 + N.x * 3.0 + N.z * 7.0 );
  if ( yy > nf * ch ) { fAlb = wall * 0.92; return; }                                       // parapet
  vec2 lo = vec2( ml, mb ), hi = cell - vec2( mr, mt );
  // joints between the cladding stones
  if ( st > 0.5 ) { vec2 j = vec2( st > 2.5 ? 1.28 : 1.1, 0.8 ); vec2 q = abs( fract( vec2( u, y ) / j + 0.5 ) - 0.5 ) * j; float g = min( smoothstep( 0.0, 0.006 + fw.x, q.x - 0.004 ), smoothstep( 0.0, 0.006 + fw.y, q.y - 0.004 ) ); wall *= mix( 0.55, 1.0, max( g, smoothstep( 0.02, 0.09, fw.x ) * 0.93 ) ); wall *= 0.94 + 0.12 * hh( vec3( floor( vec2( u, y ) / j + 0.5 ), sd ) ); }
  wall *= mix( vec3( 0.80, 0.77, 0.73 ), vec3( 1.0 ), smoothstep( 0.0, 1.0, nz.g + 0.45 - 0.25 * smoothstep( hi.y, hi.y + 0.7, m.y ) ) );       // rain streaks
  vec2 a = ( m - lo ) / fw, b = ( hi - m ) / fw; float win = clamp( min( min( a.x, a.y ), min( b.x, b.y ) ) + 0.5, 0.0, 1.0 );
  fAlb = wall; vec3 nw = normalize( N + T * dn.x + vec3( 0.0, dn.y, 0.0 ) * 0.8 ); fN = normalize( mix( nw, N, clamp( dist / 90.0, 0.0, 1.0 ) ) );
  if ( win > 0.0 ) {
    float vz = max( - v.z, 0.05 ); vec2 g = m + v.xy / vz * rec;                                    // the pane sits back in the wall
    vec2 a2 = g - lo, b2 = hi - g; float mn = min( min( a2.x, a2.y ), min( b2.x, b2.y ) );
    if ( mn < 0.0 && st > 0.5 ) { // sides of the opening
      vec3 rn = a2.x == mn ? T : b2.x == mn ? - T : a2.y == mn ? vec3( 0.0, 1.0, 0.0 ) : vec3( 0.0, - 1.0, 0.0 ); fN = rn; fAlb = wall * ( rn.y < - 0.5 ? 0.55 : 0.85 ); fAO = rn.y < - 0.5 ? 0.45 : 0.75;
    } else {
      // frames
      vec2 pn = shop > 0.5 ? vec2( ( hi.x - lo.x ) / 3.0, 2.35 ) : st < 0.5 ? vec2( cw, 0.95 ) : st < 1.5 ? vec2( ( hi.x - lo.x ) * 0.5, 9.0 ) : vec2( cw, 9.0 ); vec2 gq = g - lo; float fr = min( mn, abs( gq.x - pn.x * floor( gq.x / pn.x + 0.5 ) ) ); fr = min( fr, abs( gq.y - pn.y ) );
      float fwv = max( fw.x, fw.y ); float frame = 1.0 - smoothstep( 0.035 - fwv * 0.5, 0.035 + fwv, fr ); frame *= mix( 1.0, 0.5, smoothstep( 0.03, 0.12, fwv ) );
      float lit; vec3 vv = normalize( v ); vec3 rm = room( clamp( m + v.xy / vz * rec, vec2( 0.02 ), cell - 0.02 ), cell, vv, shop > 0.5 ? 6.0 : 4.2, id, shop, lit );
      float r = hh( id + 5.0 ); float cur = shop > 0.5 ? 0.0 : step( 0.55, r ); if ( st > 0.5 && cur > 0.5 ) { float cx = abs( g.x / cell.x - 0.5 ) * 2.0; float op = 0.35 + 0.6 * hh( id + 9.0 ); float fold = 0.8 + 0.2 * sin( g.x * 42.0 ); vec3 cc = mix( vec3( 0.78, 0.72, 0.62 ), vec3( 0.55, 0.58, 0.60 ), hh( id + 3.0 ) ) * fold; rm = mix( rm, cc * ( 0.16 + lit * mix( 0.12, 0.62, uNight ) ) * vec3( 1.0, 0.9, 0.76 ), smoothstep( op, op + 0.02, cx ) ); }
      if ( st < 0.5 ) { float bl = step( 0.6, r ) * step( cell.y - m.y, cell.y * ( 0.2 + 0.7 * hh( id + 2.0 ) ) ); rm = mix( rm, vec3( 0.40, 0.42, 0.44 ) * ( 0.35 + 0.5 * lit * uNight ), bl * 0.8 ); if ( m.y < 0.95 ) rm = vec3( 0.03, 0.04, 0.05 ); }
      vec3 tint = st < 0.5 ? mix( vec3( 0.55, 0.72, 0.80 ), vTint, 0.4 ) : vec3( 0.86, 0.93, 0.92 );
      float cs = clamp( - vv.z, 0.0, 1.0 ); float F = 0.04 + 0.96 * pow( 1.0 - cs, 5.0 );
      fAlb = vec3( 0.012 ); fEm = rm * tint * ( 1.0 - F ) * ( st < 0.5 ? 0.62 : 0.9 ); fRough = 0.035; fGlass = 1.0; fSpec = st < 0.5 ? vec3( 0.22, 0.27, 0.31 ) * ( 0.7 + 0.5 * vTint ) : shop > 0.5 ? vec3( 0.055 ) : vec3( 0.12, 0.13, 0.135 );
      // each pane is a hair out of line, which breaks reflections the way real glass does
      vec2 pi_ = floor( gq / pn ); fN = normalize( N + ( hh( id + vec3( pi_, 1.0 ) ) - 0.5 ) * T * 0.022 + vec3( 0.0, ( hh( id + vec3( pi_, 2.0 ) ) - 0.5 ) * 0.022, 0.0 ) + T * ( nz.r - 0.5 ) * 0.02 );
      vec3 fc = st < 0.5 ? vec3( 0.20, 0.21, 0.22 ) : shop > 0.5 ? vec3( 0.035 ) : vec3( 0.12, 0.115, 0.11 ); fAlb = mix( fAlb, fc, frame ); fEm *= 1.0 - frame; fRough = mix( fRough, 0.42, frame ); fSpec = mix( fSpec, vec3( 0.05 ), frame ); fMetal = st < 0.5 ? frame * 0.7 : 0.0; fGlass *= 1.0 - frame;
      fAO = st > 0.5 ? mix( 0.55, 1.0, smoothstep( 0.0, 0.5, hi.y - m.y ) ) : 1.0;
    }
    if ( win < 1.0 ) { fAlb = mix( wall, fAlb, win ); fEm *= win; }
  }
  if ( shop > 0.5 ) { // shop sign board
    float sy = y - 3.42; if ( sy > 0.0 && sy < 0.95 && m.x > 0.42 && m.x < cell.x - 0.42 && win < 0.5 ) { vec2 s = vec2( ( m.x - 0.42 ) / ( cell.x - 0.84 ), sy / 0.95 ); float k = floor( hh( id + 77.0 ) * 15.99 ); vec2 su = ( vec2( mod( k, 2.0 ), 7.0 - floor( k / 2.0 ) ) + clamp( s, 0.01, 0.99 ) ) / vec2( 2.0, 8.0 ); vec4 sg = texture2D( uSigns, su ); fAlb = sg.rgb * 0.8; fRough = 0.35; fN = N; fEm = sg.rgb * mix( 0.0, 2.4, uNight ) * ( 0.25 + 0.75 * sg.a ); }
    if ( y < 0.30 ) fAlb = stC * vec3( 0.16, 0.15, 0.15 ); }
  fAO *= mix( 0.55, 1.0, smoothstep( 0.0, 1.6, vWP.y - 0.1 ) );
}`;
function signTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024; const g = c.getContext('2d');
  const S = [['مقهى', 'COFFEE', '#2b1a12', '#f3e2c4'], ['صيدلية', 'PHARMACY', '#0c6b3c', '#ffffff'], ['بقالة', 'GROCERY', '#c8201f', '#fff4d8'], ['مطعم', 'RESTAURANT', '#14213d', '#ffcf66'], ['مخبز', 'BAKERY', '#7a3e12', '#ffe9c9'], ['عصير', 'FRESH JUICE', '#ff7a00', '#ffffff'], ['حلاق', 'BARBER', '#111318', '#e9edf2'], ['ألعاب', 'TOYS', '#6a2bbf', '#ffe066'], ['زهور', 'FLOWERS', '#0f3d36', '#ffb3cf'], ['كتب', 'BOOKS', '#123a63', '#f5efe0'], ['نظارات', 'OPTICS', '#f4f5f6', '#14181f'], ['سوبرماركت', 'SUPERMARKET', '#0a7a4b', '#ffe14d'], ['آيس كريم', 'ICE CREAM', '#ff5c93', '#ffffff'], ['ملابس', 'FASHION', '#1b1b1d', '#f2d8a7'], ['هواتف', 'MOBILE SHOP', '#0b5fd0', '#ffffff'], ['بيتزا', 'PIZZA', '#8f1212', '#ffe9b0']];
  S.forEach((s, i) => { const x = (i % 2) * 512, y = Math.floor(i / 2) * 128; g.globalAlpha = 1; g.fillStyle = s[2]; g.fillRect(x, y, 512, 128); g.fillStyle = s[3]; g.textBaseline = 'middle'; g.textAlign = 'right'; g.font = '700 58px "Geeza Pro","Segoe UI",Tahoma,Arial,sans-serif'; g.fillText(s[0], x + 488, y + 66, 190); g.textAlign = 'left'; g.font = '800 46px "Avenir Next","Segoe UI",Arial,sans-serif'; g.fillText(s[1], x + 24, y + 68, 280); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = QUAL.aniso; return t;
}
const FACADE_OPTS = () => ({
  key: 'facade', uniforms: { uSigns: { value: once('signs', signTexture) } },
  vpars: `attribute vec3 aSize, aTint; attribute vec4 aInfo; varying vec3 vLP, vLN; flat varying vec3 vSize, vTint; flat varying vec4 vInfo;`, vert: `vLP = position; vLN = normal; vSize = aSize; vInfo = aInfo; vTint = aTint;`,
  fpars: FACADE, color: `{ vec3 V_ = normalize( vWP - cameraPosition ); float c_ = cos( vInfo.w ), s_ = sin( vInfo.w ); V_.xz = vec2( V_.x * c_ - V_.z * s_, V_.x * s_ + V_.z * c_ ); facade( V_ ); fN.xz = vec2( fN.x * c_ + fN.z * s_, - fN.x * s_ + fN.z * c_ ); } diffuseColor.rgb = fAlb;`, rough: `roughnessFactor = fRough; metalnessFactor = fMetal;`,
  normal: `normal = normalize( ( viewMatrix * vec4( fN, 0.0 ) ).xyz );`, emis: `totalEmissiveRadiance += fEm;`, phys: `material.specularColor = mix( fSpec, diffuseColor.rgb, fMetal );`,
  end: `reflectedLight.indirectDiffuse *= fAO; reflectedLight.indirectSpecular *= mix( fAO, 1.0, fGlass );`
});

/* ---------- palms and trees ---------- */
function frond(rnd, leaflets, len, droop) {
  // a curved stem with real leaflets hanging from both sides
  const g = [], pos = [], nor = [], col = [], idx = []; const pt = t => [Math.sin(1.0) * len * t * (1 - 0.10 * t), len * (0.62 * t - (0.62 + droop) * t * t), 0];
  const push = (a, b, c, n, k0, k1) => { const s = pos.length / 3; pos.push(...a, ...b, ...c); nor.push(...n, ...n, ...n); col.push(...k0, ...k0, ...k1); idx.push(s, s + 1, s + 2); };
  for (let i = 0; i < 5; i++) { const a = pt(i / 5), b = pt((i + 1) / 5), w = 0.045 * (1 - i / 6); const s = pos.length / 3; pos.push(a[0], a[1], -w, a[0], a[1], w, b[0], b[1], -w, b[0], b[1], w); for (let k = 0; k < 4; k++) { nor.push(0, 1, 0); col.push(0.42, 0.40, 0.18); } idx.push(s, s + 1, s + 2, s + 1, s + 3, s + 2); }
  for (let i = 1; i <= leaflets; i++) { const t = 0.10 + 0.90 * i / leaflets, a = pt(t), a2 = pt(Math.min(1, t + Math.max(0.030, 0.86 / leaflets))), l = (0.95 * Math.sin(Math.PI * (0.13 + 0.83 * t)) + 0.12) * len / 3.5;
    for (const s of [-1, 1]) { const dr = 0.42 + 0.35 * rnd() + t * 0.25, tip = [a[0] + l * 0.52, a[1] - l * dr, s * l * 0.80]; const g0 = 0.8 + 0.4 * rnd(), y = rnd() < 0.10 ? 1 : 0;
      const k0 = [0.105 * g0 + y * 0.12, 0.185 * g0 + y * 0.05, 0.045], k1 = [0.20 * g0 + y * 0.18, 0.26 * g0 + y * 0.05, 0.075]; push(a, a2, tip, [0.15, 0.9, s * 0.35], k0, k1); } }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); o.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); o.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); o.setIndex(idx); return o;
}
const rng = s => () => (s = Math.imul(s ^ s >>> 15, 1 | s), s ^= s + Math.imul(s ^ s >>> 7, 61 | s), ((s ^ s >>> 14) >>> 0) / 4294967296);
function palm(seed, detail) {
  const r = rng(seed), H = 7.4, trunk = [], leaves = []; const segs = detail > 1 ? 34 : detail ? 12 : 5, rad = detail > 1 ? 12 : detail ? 7 : 4;
  // trunk: rings of old leaf bases
  const pos = [], nor = [], uv = [], idx = []; for (let i = 0; i <= segs; i++) { const t = i / segs, ring = detail > 1 ? (i % 2 ? 1.0 : 1.13) : 1, w = (0.25 + 0.12 * Math.pow(1 - t, 3) + 0.05 * Math.pow(t, 6)) * ring; const bx = 0.25 * t * t;
    for (let k = 0; k <= rad; k++) { const a = k / rad * 6.2832 + (i % 2) * 0.26; pos.push(bx + Math.cos(a) * w, t * H, Math.sin(a) * w); nor.push(Math.cos(a), detail > 1 ? (i % 2 ? 0.35 : -0.35) : 0, Math.sin(a)); uv.push(k / rad * 2, t * 7); } }
  for (let i = 0; i < segs; i++) for (let k = 0; k < rad; k++) { const a = i * (rad + 1) + k, b = a + rad + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); tg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); tg.setIndex(idx); trunk.push(paintG(tg, 0.36, 0.27, 0.19));
  const nF = detail > 1 ? 30 : detail ? 22 : 14, lf = detail > 1 ? 30 : detail ? 11 : 5; const fr = [0, 1, 2].map(i => frond(r, lf, 3.5 + i * 0.25, 0.30 + i * 0.16));
  for (let i = 0; i < nF; i++) { const f = fr[i % 3].clone(), t = i / nF; f.rotateZ(1.05 - t * 1.75 + (r() - 0.5) * 0.2); f.rotateY(i * 2.39996 + (r() - 0.5) * 0.3); f.translate(0.25, H + 0.1, 0); leaves.push(f); }
  return { trunk: merge(trunk), leaves: merge(leaves) };
}
function leafMat() {
  return fx(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, side: THREE.DoubleSide }), {
    key: 'leaf', defines: { SSS: 1, SSS_WRAP: '0.45', SSS_COL: 'vec3( 0.5, 0.6, 0.2 )', SSS_THRU: 'vec3( 1.5, 1.7, 0.45 )' },
    vpars: 'uniform float uTime;', vert: `{ float h_ = max( position.y - 5.0, 0.0 ); vec3 ip = instanceMatrix[ 3 ].xyz; float w_ = sin( uTime * 1.3 + ip.x * 0.7 + ip.z * 0.31 + position.x ) * 0.05 + sin( uTime * 3.1 + position.z * 2.0 + ip.x ) * 0.018; transformed.xz += w_ * h_ * vec2( 0.5, 0.35 ); transformed.y += w_ * length( position.xz ) * 0.35; }`,
    color: `diffuseColor.rgb *= 0.80 + 0.5 * texture2D( uNoise, vWP.xz / 7.0 + vWP.y * 0.05 ).g;`, end: `reflectedLight.indirectDiffuse *= 0.75;`
  });
}
function barkMat() { return fx(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { key: 'bark', color: `diffuseColor.rgb *= ( 0.45 + 0.9 * texture2D( uNoise, vWP.xy * vec2( 0.8, 0.22 ) + vWP.z ).g ) * texture2D( uStoneC, vWP.xy + vWP.z ).rgb * 1.5;` }); }
function leafyTree(seed, n, ls = 1) {   // round street tree: a cloud of small leaves on real branches
  const r = rng(seed), T = [cyl(0.10, 0.20, 2.6, 8, 0, 1.3, 0)], pos = [], nor = [], col = [], idx = [];
  for (let i = 0; i < 6; i++) { const b = cyl(0.03, 0.08, 2.1, 5, 0, 1.0, 0); b.rotateZ(0.55 + r() * 0.35); b.rotateY(i * 1.05 + r() * 0.4); b.translate(0, 2.3, 0); T.push(b); }
  for (let i = 0; i < n; i++) { const u = r() * 2 - 1, a = r() * 6.2832, k = Math.sqrt(1 - u * u), q = Math.pow(r(), 0.28); const lump = 1 + 0.22 * Math.sin(a * 3 + u * 5) + 0.12 * Math.sin(a * 7 - u * 9); const d = V3(k * Math.cos(a), u, k * Math.sin(a)), c = V3(d.x * 2.0 * q * lump, 4.3 + d.y * 1.55 * q * lump, d.z * 2.0 * q * lump);
    const n1 = V3(r() - .5, r() - .2, r() - .5).normalize(), t1 = V3(r() - .5, r() - .5, r() - .5).cross(n1).normalize(), b1 = n1.clone().cross(t1), s = ( 0.16 + r() * 0.12 ) * ls, o = pos.length / 3, nn = d.clone().multiplyScalar(0.8).add(n1.multiplyScalar(0.45)).normalize(), g = 0.55 + 0.65 * q * (0.7 + 0.5 * r());
    for (const [x, y] of [[-1, 0], [0, -0.45], [1, 0], [0, 0.45]]) { pos.push(c.x + (t1.x * x + b1.x * y) * s, c.y + (t1.y * x + b1.y * y) * s, c.z + (t1.z * x + b1.z * y) * s); nor.push(nn.x, nn.y, nn.z); col.push(0.095 * g, 0.165 * g, 0.045 * g); } idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
  const l = new THREE.BufferGeometry(); l.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); l.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); l.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); l.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); l.setIndex(idx);
  T.forEach(g => paintG(g, 0.30, 0.24, 0.19)); return { trunk: merge(T), leaves: l };
}

/* Instances that swap between a detailed and a light version as the car moves. */
class Lod {
  constructor(scene, items, levels) { this.items = items; const d = new THREE.Object3D();
    this.m = items.map(it => { d.position.set(...it.p); d.rotation.set(it.rx || 0, it.ry || 0, 0, 'YXZ'); if (Array.isArray(it.s)) d.scale.set(...it.s); else d.scale.setScalar(it.s || 1); d.updateMatrix(); return d.matrix.clone(); }); this.col = items.length && items[0].c !== undefined ? items.map(it => new THREE.Color(it.c)) : null; this.gap = 5 + items.length % 4;
    this.levels = levels.map(l => ({ ...l, meshes: l.parts.map(([g, mt, sh]) => { const x = new THREE.InstancedMesh(g, mt, Math.min(items.length, l.max || items.length)); x.castShadow = !!sh; x.receiveShadow = true; x.frustumCulled = false; x.count = 0; if (this.col) x.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.min(items.length, l.max || items.length) * 3).fill(1), 3); scene.add(x); return x; }) })); this.last = V3(1e9, 0, 0); }
  update(p, dx, dz) { if (Math.hypot(p.x - this.last.x, p.z - this.last.z) < this.gap && Math.abs(dx - this.lx) + Math.abs(dz - this.lz) < 0.35) return; this.last.set(p.x, 0, p.z); this.lx = dx; this.lz = dz; const n = this.levels.map(() => 0);
    this.items.forEach((it, i) => { const x = it.p[0] - p.x, z = it.p[2] - p.z, d = Math.hypot(x, z), f = x * dx + z * dz; if (f < -28 && d > 40) return; if (d > 60 && f < d * 0.25) return;
      const k = this.levels.findIndex(l => d < l.r); if (k < 0) return; const L_ = this.levels[k]; if (n[k] >= L_.meshes[0].instanceMatrix.count) return; L_.meshes.forEach(m => { m.setMatrixAt(n[k], this.m[i]); if (this.col) m.setColorAt(n[k], this.col[i]); }); n[k]++; });
    this.levels.forEach((l, k) => l.meshes.forEach(m => { m.count = n[k]; m.instanceMatrix.needsUpdate = true; if (this.col) m.instanceColor.needsUpdate = true; })); }
}

/* ---------- the city ---------- */
function metal(c, r = 0.4, m = 0.8) { return fx(new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }), { key: 'metal' + r + m }); }
function lampPost() { // modern double lamp
  const pole = [cyl(0.055, 0.10, 8.4, 10, 0, 4.2, 0), cyl(0.17, 0.2, 0.7, 10, 0, 0.35, 0)]; const arm = cyl(0.04, 0.05, 2.5, 8, 0, 1.2, 0); arm.rotateZ(1.42); arm.translate(0, 8.25, 0); pole.push(arm); const a2 = cyl(0.035, 0.04, 1.3, 8, 0, 0.6, 0); a2.rotateZ(-1.42); a2.translate(0, 6.4, 0); pole.push(a2);
  pole.push(box(0.95, 0.09, 0.32, -2.55, 8.66, 0), box(0.6, 0.08, 0.26, 1.35, 6.62, 0));
  return { pole: merge(pole), head: merge([box(0.8, 0.02, 0.24, -2.55, 8.605, 0), box(0.46, 0.02, 0.18, 1.35, 6.57, 0)]) };
}
function buildStreet(night, t) {
  const lods = [], far = QUAL === Q.high ? 1 : 0.6, lin = (geo, mat, items, r, sh = 1) => { if (items.length) lods.push(new Lod(S, items, [{ r: r * far, parts: [[geo, mat, sh]] }])); };
  const S = new THREE.Scene(), blocks = [], colliders = []; S.fog = new THREE.Fog(0, 1, 2);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(L + 1400, L + 1400).rotateX(-Math.PI / 2), roadMaterial(t)); road.position.set(L / 2, 0, L / 2); road.receiveShadow = true; S.add(road);
  // blocks with a rounded kerb
  const sh = new THREE.Shape(), b = 48, r = 4; sh.moveTo(-b + r, -b); sh.lineTo(b - r, -b); sh.absarc(b - r, -b + r, r, -Math.PI / 2, 0); sh.lineTo(b, b - r); sh.absarc(b - r, b - r, r, 0, Math.PI / 2); sh.lineTo(-b + r, b); sh.absarc(-b + r, b - r, r, Math.PI / 2, Math.PI); sh.lineTo(-b, -b + r); sh.absarc(-b + r, -b + r, r, Math.PI, Math.PI * 1.5);
  const slab = new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: true, bevelSize: 0.0, bevelOffset: 0, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 10 }).rotateX(-Math.PI / 2);
  const slabs = [], garden = []; const B = [], relief = [], rails = [], hedges = [], awn = [], ac = [], palms = [], trees = [], benches = [], flowers = [];
  const push = (cx, y, cz, w, h, d, st, seed, tint) => B.push({ p: [cx, y + h / 2, cz], s: [w, h, d], st, seed, tint });
  const TINT = [[0.86, 0.80, 0.69], [0.93, 0.91, 0.87], [0.78, 0.70, 0.58], [0.72, 0.73, 0.74], [0.88, 0.74, 0.60], [0.66, 0.58, 0.50]];
  for (let i = -1; i <= K; i++) for (let j = -1; j <= K; j++) {
    const inside = i >= 0 && j >= 0 && i < K && j < K, cx = (i + 0.5) * P, cz = (j + 0.5) * P, q = cityHash(i, j, 1), g = inside && q < 0.25 && !(i === 3 && j === 2);
    slabs.push({ p: [cx, 0.02, cz] }); garden.push(g ? 1 : 0);
    if (g) { const R_ = rng(i * 91 + j * 17 + 5);
      for (let k = 0; k < 26; k++) { const x = (R_() - 0.5) * 78, z = (R_() - 0.5) * 78; if (Math.abs(x) < 3.4 || Math.abs(z) < 3.4 || Math.abs(Math.hypot(x, z) - 17) < 3.2) continue; (k % 4 ? trees : palms).push({ p: [cx + x, 0.12, cz + z], ry: R_() * 6.28, s: 0.85 + R_() * 0.45 }); }
      for (let s = 0; s < 4; s++) for (let k = 0; k < 16; k++) { const v = -39 + k * 5.2; if (Math.abs(v) < 3) continue; const pz = [[v, -41.6], [v, 41.6], [-41.6, v], [41.6, v]][s]; hedges.push({ p: [cx + pz[0], 0.52, cz + pz[1]], s: s < 2 ? [5.0, 0.8, 0.8] : [0.8, 0.8, 5.0] }); }
      for (let k = 0; k < 220; k++) { const a = R_() * 6.283, rr = 19.2 + R_() * 2.0; if (Math.abs(Math.cos(a) * rr) < 2.4 || Math.abs(Math.sin(a) * rr) < 2.4) continue; flowers.push({ p: [cx + Math.cos(a) * rr, 0.16, cz + Math.sin(a) * rr], s: 0.8 + R_() * 0.7, ry: R_() * 6, c: [0xd8246a, 0xf2f2f2, 0xf0a020, 0xb0208f][Math.floor(a * 3) % 4] }); }
      for (let k = 0; k < 8; k++) { const a = k * 0.785 + 0.39; benches.push({ p: [cx + Math.cos(a) * 14.3, 0.14, cz + Math.sin(a) * 14.3], ry: -a - Math.PI / 2 }); }
      continue; }
    if (inside) colliders.push({ x0: cx - HALF, x1: cx + HALF, z0: cz - HALF, z1: cz + HALF });
    const tint = TINT[Math.floor(cityHash(i, j, 7) * 6)], pH = 9 + Math.floor(cityHash(i, j, 8) * 2.5) * 4.3; push(cx, 0.13, cz, HALF * 2, pH, HALF * 2, 3, cityHash(i, j, 9), tint);
    relief.push({ p: [cx, 0.13 + 4.78, cz], s: [HALF * 2 + 1.0, 0.16, HALF * 2 + 1.0] }, { p: [cx, pH + 0.10, cz], s: [HALF * 2 + 0.7, 0.42, HALF * 2 + 0.7] });
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let k = 0; k < 16; k++) { const v = -HALF + (k + 0.5) * 5.125, h = cityHash(i * 7 + dx, j * 5 + dz, k + 20); // columns and awnings along the shops
      relief.push({ p: [cx + dx * (HALF + 0.12) + dz * (v - 2.56), 2.5, cz + dz * (HALF + 0.12) + dx * (v - 2.56)], s: dx ? [0.36, 4.7, 0.62] : [0.62, 4.7, 0.36], c: 1 });
      if (h > 0.55) awn.push({ p: [cx + dx * (HALF + 0.75) + dz * v, 3.22, cz + dz * (HALF + 0.75) + dx * v], ry: Math.atan2(dx, dz), c: [0x8e1f22, 0x1e4c3a, 0x20365c, 0xc7a062, 0x2b2b2e, 0xb5562a][Math.floor(h * 97) % 6] }); }
    // towers standing back on the lower floors
    const n = 1 + Math.floor(cityHash(i, j, 11) * 3.2); const spots = n === 1 ? [[0, 0, 46, 46]] : n === 2 ? [[-19, 0, 32, 58], [21, -8, 30, 44]] : n === 3 ? [[-20, -20, 32, 32], [20, 4, 32, 62], [-20, 22, 32, 28]] : [[-21, -21, 30, 30], [21, -21, 30, 30], [-21, 21, 30, 30], [21, 21, 30, 30]];
    if (i === 3 && j === 2) continue;
    spots.forEach(([x, z, w, d], k) => { const h0 = cityHash(i * 3 + k, j * 7, 13); if (h0 < 0.14) return; const st = Math.floor(cityHash(i + k * 5, j, 14) * 3), h = Math.round((14 + h0 * h0 * 105) / 3.3) * 3.3, sd = cityHash(i, j, 15 + k), tn = TINT[Math.floor(cityHash(i, j, 16 + k) * 6)]; const y = pH + 0.13; push(cx + x, y, cz + z, w, h, d, st, sd, tn);
      const fl = st === 0 ? 3.6 : st === 1 ? 3.3 : 3.5, nf = Math.max(1, Math.floor((h - 1.2) / fl + 0.5)), fh = (h - 1.2) / nf;
      if (st > 0) for (let f = 0; f <= nf; f++) relief.push({ p: [cx + x, y + f * fh, cz + z], s: [w + (st === 2 ? 1.1 : 0.5), st === 2 ? 0.34 : 0.22, d + (st === 2 ? 1.1 : 0.5)] });
      else { for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const W = dx ? d : w, m = Math.floor(W / 6.2 + 0.5); for (let f = 0; f <= m; f++) relief.push({ p: [cx + x + dx * (w / 2 + 0.16) + dz * (f / m - 0.5) * W, y + h / 2, cz + z + dz * (d / 2 + 0.16) + dx * (f / m - 0.5) * W], s: dx ? [0.42, h, 0.14] : [0.14, h, 0.42], c: 2 }); } }
      if (st === 1) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const W = dx ? d : w, m = Math.max(1, Math.floor(W / 3.3 + 0.5)), cw = W / m; for (let c = 0; c < m; c++) { if (cityHash(i + c * 3, j + k, 31 + dx + dz * 2) < 0.52) continue; for (let f = 0; f < nf; f++) { const v = (c + 0.5) / m * W - W / 2, px = cx + x + dx * (w / 2 + 0.72) + dz * v, pz = cz + z + dz * (d / 2 + 0.72) + dx * v; if (QUAL === Q.high || h0 > 0.5) relief.push({ p: [px, y + f * fh + 0.05, pz], s: dx ? [1.4, 0.16, cw * 0.94] : [cw * 0.94, 0.16, 1.4] }); rails.push({ p: [px + dx * 0.66, y + f * fh + 0.66, pz + dz * 0.66], s: dx ? [0.04, 1.0, cw * 0.92] : [cw * 0.92, 1.0, 0.04] }); } } }
      for (let a = 0; a < 4; a++) ac.push({ p: [cx + x + (cityHash(a, i, 50) - 0.5) * w * 0.6, y + h + 0.8, cz + z + (cityHash(a, j, 51) - 0.5) * d * 0.6], s: [3 + a % 2 * 2, 1.7 + (a === 0 ? 1.8 : 0), 2.6] }); });
  }
  // skyline beyond the playable blocks, so every street ends in a real city
  const R2 = rng(77); for (let k = 0; k < 230; k++) { const a = R2() * 6.283, d = 560 + R2() * 620, h = 40 + Math.pow(R2(), 2.2) * 250, w = 22 + R2() * 26; const x = L / 2 + Math.cos(a) * d, z = L / 2 + Math.sin(a) * d; if (Math.abs(((x % P) + P) % P - 0) < 14 || (x > -140 && x < L + 140 && z > -140 && z < L + 140)) continue; push(x, 0, z, w, h, w * (0.7 + R2() * 0.6), Math.floor(R2() * 3), R2(), TINT[Math.floor(R2() * 6)]); }

  const sg = slab; sg.setAttribute('aGarden', new THREE.InstancedBufferAttribute(new Float32Array(garden), 1)); inst(S, sg, paveMaterial(t), slabs, { cast: false });
  const bg = new THREE.BoxGeometry(1, 1, 1); const fa = (n, f) => new THREE.InstancedBufferAttribute(Float32Array.from(B.flatMap(f)), n);
  bg.setAttribute('aSize', fa(3, x => x.s)); bg.setAttribute('aTint', fa(3, x => x.tint)); bg.setAttribute('aInfo', fa(4, x => [x.st, x.seed, 0, 0]));
  const fmat = fx(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 1, specularIntensity: 1 }), FACADE_OPTS()); inst(S, bg, fmat, B);
  // ledges, slabs, columns and fins: real shapes that catch light and throw shadows
  const stone = fx(new THREE.MeshStandardMaterial({ roughness: 0.8 }), { key: 'relief', color: `vec3 an_ = abs( normalize( cross( dFdx( vWP ), dFdy( vWP ) ) ) ); vec2 u_ = an_.y > 0.6 ? vWP.xz : an_.x > 0.6 ? vWP.zy : vWP.xy; diffuseColor.rgb *= texture2D( uStoneC, u_ / 3.0 ).rgb * ( 0.80 + 0.45 * texture2D( uNoise, u_ / 19.0 ).r );`, end: `reflectedLight.indirectDiffuse *= mix( 0.55, 1.0, smoothstep( - 0.5, 0.5, inverseTransformDirection( normal, viewMatrix ).y ) );` });
  const near = relief; near.forEach(x => { x.c = x.c === 1 ? 0xb7aa95 : x.c === 2 ? 0x8b9298 : 0xd8d0c2; }); lin(new THREE.BoxGeometry(1, 1, 1), stone, near, 420); inst(S, new THREE.BoxGeometry(1, 1, 1), metal(0xb4b6b4, 0.55, 0.3), ac);
  lin(new THREE.BoxGeometry(1, 1, 1), fx(new THREE.MeshPhysicalMaterial({ color: 0x9fc0c4, roughness: 0.05, transparent: true, opacity: 0.32, depthWrite: false }), { key: 'rail' }), rails, 230, 0);
  // cloth awnings let some sun through
  const ag = new THREE.BufferGeometry(), aw = 2.3; { const p = [], n = [], idx = []; for (let i = 0; i <= 8; i++) { const a = i / 8 * 1.25; const y = 0.62 - Math.sin(a) * 0.0 - 0.72 * (1 - Math.cos(a)) , z = -0.62 + Math.sin(a) * 1.35; for (const x of [-aw, aw]) { p.push(x, y, z); n.push(0, Math.cos(a), Math.sin(a)); } if (i < 8) { const s = i * 2; idx.push(s, s + 2, s + 1, s + 1, s + 2, s + 3); } } ag.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); ag.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); ag.setIndex(idx); }
  lin(ag, fx(new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }), { key: 'cloth', defines: { SSS: 1, SSS_WRAP: '0.3', SSS_COL: 'vec3( 0.6 )', SSS_THRU: 'vec3( 0.9 )' }, vpars: 'varying vec3 vQ;', vert: 'vQ = position;', fpars: 'varying vec3 vQ;', color: `diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.80, 0.76, 0.68 ), step( 0.5, fract( vQ.x * 1.3 ) ) * 0.9 );` }), awn, 260);

  // palms and lamps along every road
  for (let k = 0; k <= K; k++) for (let s = 0; s < K; s++) for (const o of [14, 36, 58, 80]) for (const sd of [-1, 1]) { const v = s * P + o; const h = cityHash(v, k * 7 + sd, 3); palms.push({ p: [v, 0.12, k * P + sd * 10], ry: h * 6.28, s: 0.92 + h * 0.3 }, { p: [k * P + sd * 10, 0.12, v], ry: h * 5 + 1, s: 0.92 + cityHash(k, v, sd + 5) * 0.3 }); }
  const lamps = []; for (let k = 0; k <= K; k++) for (let n = 0; n < K * 3; n++) for (const sd of [-1, 1]) { const v = (n + 0.5) * P / 3; lamps.push({ p: [v, 0.12, k * P + sd * 9.75], ry: sd * Math.PI / 2 * -1 }, { p: [k * P + sd * 9.75, 0.12, v], ry: sd > 0 ? 0 : Math.PI }); }
  const lp = lampPost(); lin(lp.pole, metal(0x3a3f45, 0.45, 0.7), lamps, 300); const headMat = new THREE.MeshBasicMaterial({ color: night ? new THREE.Color(16, 11.5, 7) : new THREE.Color(0.55, 0.56, 0.56) }); inst(S, lp.head, headMat, lamps, { cast: false, receive: false });
  // hedges, flowers, benches, bins, bollards
  const hedge = fx(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), { key: 'hedge', color: `vec3 an_ = abs( normalize( cross( dFdx( vWP ), dFdy( vWP ) ) ) ); vec2 u_ = an_.y > 0.6 ? vWP.xz : an_.x > 0.6 ? vWP.zy : vWP.xy; float n_ = texture2D( uNoise, u_ * 0.9 ).g, m_ = texture2D( uNoise, u_ * 2.7 ).g; diffuseColor.rgb = mix( vec3( 0.018, 0.045, 0.012 ), vec3( 0.10, 0.19, 0.045 ), smoothstep( 0.32, 0.68, n_ * 0.5 + m_ * 0.5 ) );` });
  lin(new THREE.BoxGeometry(1, 1, 1), hedge, hedges, 330);
  const fg = []; for (let k = 0; k < 7; k++) { const f = new THREE.CircleGeometry(0.075, 5); f.rotateX(-1.2 + (k % 3) * 0.3); f.rotateY(k * 0.9); f.translate(Math.cos(k * 2.4) * 0.16, 0.24 + (k % 3) * 0.05, Math.sin(k * 2.4) * 0.16); fg.push(f); } lin(merge(fg), fx(new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide }), { key: 'flower', defines: { SSS: 1, SSS_WRAP: '0.5', SSS_COL: 'vec3( 0.8 )', SSS_THRU: 'vec3( 1.0 )' } }), flowers, 120, 0);
  const bg2 = [box(1.8, 0.07, 0.12, 0, 0.45, -0.15), box(1.8, 0.07, 0.12, 0, 0.45, 0), box(1.8, 0.07, 0.12, 0, 0.45, 0.15), box(1.8, 0.1, 0.05, 0, 0.72, -0.27), box(1.8, 0.1, 0.05, 0, 0.88, -0.30)], bg3 = [box(0.08, 0.45, 0.4, -0.75, 0.22, 0), box(0.08, 0.45, 0.4, 0.75, 0.22, 0)]; const bollards = [], bins = [];
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const cx = (i + 0.5) * P, cz = (j + 0.5) * P; for (const v of [-30, -8, 14, 36]) benches.push({ p: [cx + dx * 45.1 + dz * v, 0.14, cz + dz * 45.1 + dx * v], ry: Math.atan2(-dx, -dz) }); for (const v of [-33.5, 11]) bins.push({ p: [cx + dx * 45.6 + dz * v, 0.14, cz + dz * 45.6 + dx * v] }); for (let v = 0; v < 6; v++) for (const s of [-1, 1]) bollards.push({ p: [cx + dx * 47.3 + dz * s * (31.5 + v * 1.9), 0.14, cz + dz * 47.3 + dx * s * (31.5 + v * 1.9)] }); }
  const seat = fx(new THREE.MeshStandardMaterial({ color: 0x8a5a34, roughness: 0.6 }), { key: 'wood', color: `diffuseColor.rgb *= 0.55 + 0.9 * texture2D( uNoise, vec2( vWP.x + vWP.z, vWP.y ) * vec2( 0.4, 7.0 ) ).g;` }); lods.push(new Lod(S, benches, [{ r: 130 * far, parts: [[merge(bg2), seat, 1], [merge(bg3), metal(0x23262a, 0.5, 0.6), 1]] }]));
  lin(merge([cyl(0.055, 0.055, 0.85, 10, 0, 0.42, 0), new THREE.SphereGeometry(0.058, 10, 4).translate(0, 0.85, 0)]), metal(0x8d9298, 0.3, 0.9), bollards, 110); lin(merge([cyl(0.24, 0.21, 0.85, 16, 0, 0.45, 0), cyl(0.26, 0.26, 0.06, 16, 0, 0.9, 0)]), metal(0x2c4a3a, 0.5, 0.4), bins, 120);

  // traffic lights with three lamps
  const lights = [], pole = [], arm = [], head = [], bulbs = []; for (let i = 0; i <= K; i++) for (let j = 0; j <= K; j++) { const e = { i, j, b: [] };
    for (const ax of [0, 1]) for (const s of [-1, 1]) { const at = (a, c) => ax ? [i * P + c, j * P + a] : [i * P + a, j * P + c], [px, pz] = at(s * 9.6, s * 8.2 * (ax ? 1 : -1)), side = s * (ax ? 1 : -1); pole.push({ p: [px, 0.12, pz] }); const [mx, mz] = at(s * 9.6, side * 5.2); arm.push({ p: [mx, 6.3, mz], s: ax ? [6.2, 0.13, 0.13] : [0.13, 0.13, 6.2] });
      for (const [c, y] of [[side * 3.4, 5.75], [side * 8.2, 3.1]]) { const [hx, hz] = at(s * 9.6 + (c === side * 8.2 ? 0 : 0), c), ry = ax ? (s > 0 ? 0 : Math.PI) : (s > 0 ? Math.PI / 2 : -Math.PI / 2); head.push({ p: [hx, y, hz], ry }); e.b.push({ id: bulbs.length, ax }); for (let q = 0; q < 3; q++) bulbs.push({ p: [hx + Math.sin(ry) * 0.17, y + 0.32 - q * 0.32, hz + Math.cos(ry) * 0.17], ry }); } } lights.push(e); }
  const dark = metal(0x1b1d20, 0.5, 0.5); lin(cyl(0.07, 0.1, 6.4, 10, 0, 3.2, 0), dark, pole, 300); lin(new THREE.BoxGeometry(1, 1, 1), dark, arm, 300); const hg = [box(0.36, 1.08, 0.24)]; for (let q = 0; q < 3; q++) { const v = new THREE.CylinderGeometry(0.145, 0.145, 0.16, 14, 1, true, Math.PI * 0.35, Math.PI * 1.3); v.rotateX(Math.PI / 2); v.rotateZ(Math.PI); v.translate(0, 0.32 - q * 0.32, 0.19); hg.push(v); } dark.side = THREE.DoubleSide; lin(merge(hg), dark, head, 260);
  const bulb = inst(S, new THREE.CircleGeometry(0.125, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }), bulbs, { cast: false, receive: false, color: true });

  // a tall stepped tower in block 3,2
  { const cx = 3.5 * P, cz = 2.5 * P, lobes = []; let y = 12; for (let f = 0; f < 22; f++) { const h = 17 - f * 0.35; for (let w = 0; w < 3; w++) { const reach = 30 * Math.pow(1 - (f * 3 + w) / 68, 1.15), a = w * 2.094 + 0.5; for (let q = 0; q < 3; q++) { const rr = 7.2 * (1 - f / 30) * (1 - q * 0.1); lobes.push(new THREE.CylinderGeometry(rr, rr, h, 14).translate(cx + Math.cos(a) * reach * q / 2.6, y + h / 2, cz + Math.sin(a) * reach * q / 2.6)); } } y += h; } lobes.push(cyl(0.4, 3.0, 70, 12, cx, y + 30, cz));
    const m = new THREE.Mesh(merge(lobes), fx(new THREE.MeshPhysicalMaterial({ color: 0x6f8fa3, roughness: 0.12, metalness: 0.75 }), { key: 'tower', color: `float fy = abs( fract( vWP.y / 3.6 ) - 0.5 ), fa_ = abs( fract( atan( vWP.x - ${cx}.0, vWP.z - ${cz}.0 ) * 40.0 ) - 0.5 ); float e_ = max( smoothstep( 0.36, 0.40, fy ), smoothstep( 0.38, 0.44, fa_ ) * 0.7 ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.55, 0.57, 0.58 ), e_ );`, rough: `roughnessFactor = mix( 0.10, 0.4, e_ );`, emis: `totalEmissiveRadiance += uNight * vec3( 1.0, 0.82, 0.55 ) * step( 0.62, fract( sin( dot( floor( vec3( vWP.y / 3.6, atan( vWP.x - ${cx}.0, vWP.z - ${cz}.0 ) * 40.0, 0.0 ) ), vec3( 12.9, 78.2, 3.0 ) ) ) * 43758.5 ) ) * ( 1.0 - e_ ) * 0.9;` })); m.castShadow = m.receiveShadow = true; S.add(m); }

  const lm = leafMat(), bm = barkMat(), hi = QUAL === Q.high; const p2 = palm(5, hi ? 2 : 1), p1 = palm(9, 1), p0 = palm(3, 0), t2 = leafyTree(4, hi ? 2600 : 1100), t0 = leafyTree(8, 420); t0.leaves.scale(1.05, 1.02, 1.05);
  lods.push(new Lod(S, palms, [{ r: QUAL.palmNear * 0.55, parts: [[p2.trunk, bm, 1], [p2.leaves, lm, 1]] }, { r: QUAL.palmNear * 1.5, parts: [[p1.trunk, bm, 1], [p1.leaves, lm, 1]] }, { r: QUAL.palmMid, parts: [[p0.trunk, bm, 0], [p0.leaves, lm, 0]] }]), new Lod(S, trees, [{ r: 70, parts: [[t2.trunk, bm, 1], [t2.leaves, lm, 1]] }, { r: QUAL.palmMid, parts: [[t2.trunk, bm, 0], [t0.leaves, lm, 0]] }]));
  return { S, colliders, lights, bulb, lods, headMat };
}

/* ---------- vehicles ---------- */
async function loadSportsCar(name, t) {
  const g = (await once(name, () => GL.loadAsync(A + name + '.glb'))).scene; return g;
}
function sportsCar(src, paint, t, night, hi) {
  const phys = o => new THREE.MeshPhysicalMaterial(o), M = {};
  const flake = `vec2 fu_ = vMapUv0 * 0.0; `; void flake;
  const bd = new THREE.Vector4();
  M.paint1 = fx(phys({ color: paint.body, metalness: 0.55, roughness: 0.30, clearcoat: 1, clearcoatRoughness: 0.03, side: THREE.DoubleSide, envMapIntensity: 1.25 }), { key: 'painta', uniforms: { ...ST.uniforms(THREE, 'gt', paint.st), uBd: { value: bd } }, vpars: 'varying vec3 vO, vB, vON; uniform vec4 uBd;', vert: 'vO = position; vB = position * uBd.w + uBd.xyz; vON = normal;', fpars: 'varying vec3 vO, vB, vON; vec4 stk_; vec3 h33( vec3 p ) { p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) ); p += dot( p, p.yxz + 33.33 ); return fract( ( p.xxy + p.yxx ) * p.zyx ); }\n' + ST.GLSL, color: ST.PAINT('vB', 'normalize( vON )'), rough: 'metalnessFactor *= 1.0 - stk_.a;', normal: `{ vec3 fl_ = h33( floor( vO * 900.0 ) ) - 0.5; float fd_ = clamp( 1.0 - length( vViewPosition ) / 14.0, 0.0, 1.0 ) * ( 1.0 - stk_.a ); normal = normalize( normal + fl_ * 0.16 * fd_ ); }` }); M.paint2 = fx(phys({ color: 0x0b0c0e, metalness: 0.3, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }), { key: 'paintb' });
  M.glass = fx(phys({ color: 0x0a0f12, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.72, specularIntensity: 1, ior: 1.6, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.4 }), { key: 'cglass' });
  M.black = fx(new THREE.MeshStandardMaterial({ color: 0x0c0d0e, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide }), { key: 'cblack' });
  M.interior = fx(new THREE.MeshStandardMaterial({ color: 0x15151a, roughness: 0.8, side: THREE.DoubleSide }), { key: 'cint' }); M.dash = M.interior; M.plate = fx(new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.4 }), { key: 'cpl' });
  M.seat = fx(new THREE.MeshStandardMaterial({ color: paint.accent, roughness: 0.6, side: THREE.DoubleSide }), { key: 'cint' });
  M.metal = metal(0xaab0b6, 0.25, 1); M.mirror = metal(0xd8dde0, 0.05, 1); M.rim1 = metal(0x111315, 0.35, 0.8); M.rim2 = metal(paint.wheel, 0.18, 1); M.disc = metal(0x8c8f92, 0.3, 1); M.caliper = fx(new THREE.MeshStandardMaterial({ color: paint.accent, roughness: 0.4 }), { key: 'ccal' });
  M.head = new THREE.MeshBasicMaterial({ color: night ? new THREE.Color(14, 15, 17) : new THREE.Color(5, 5.4, 6) }); M.tail = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.03, 0.03) }); M.signal = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.2, 0.02) });
  M.tyre = fx(new THREE.MeshStandardMaterial({ color: 0x5c5c5c, map: t.tyreC, normalMap: t.tyreN, roughness: 0.7 }), { key: 'ctyre' }); M.tread = fx(new THREE.MeshStandardMaterial({ color: 0x131313, normalMap: t.treadN, roughness: 0.85 }), { key: 'ctread' });
  const g = new THREE.Group(), body = src.clone(true); body.traverse(o => { if (o.isMesh) { const k = o.material.name; if (k === 'paint1') bd.set(o.position.x, o.position.y, o.position.z, o.scale.x); o.material = M[k] || M.black; o.castShadow = !['glass', 'interior', 'seat', 'dash', 'head', 'tail', 'signal'].includes(k); o.receiveShadow = k !== 'glass'; if (k === 'glass') o.renderOrder = 3; } });
  g.add(body); const hull = new THREE.Mesh(merge([box(1.9, 0.42, 3.7, 0, 0.5, 0.2), box(1.5, 0.3, 1.9, 0, 0.86, -0.1)]), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); hull.castShadow = true; g.add(hull);
  { const chrome = metal(0xc9ced2, 0.12, 1), hole = new THREE.MeshBasicMaterial({ color: 0x020202 }), carbon = M.paint2, tip = [], hl = []; for (const x of [-0.50, -0.34, 0.34, 0.50]) { const c = new THREE.CylinderGeometry(0.068, 0.062, 0.20, 24, 1, true).rotateX(Math.PI / 2).translate(x, 0.325, -1.86); tip.push(c, new THREE.TorusGeometry(0.066, 0.009, 8, 24).translate(x, 0.325, -1.96)); hl.push(new THREE.CircleGeometry(0.06, 20).rotateY(Math.PI).translate(x, 0.325, -1.90)); } chrome.side = THREE.DoubleSide; const fin = []; for (const x of [-0.66, -0.18, 0, 0.18, 0.66]) fin.push(box(0.018, 0.12, 0.30, x, 0.215, -1.72)); fin.push(box(1.50, 0.02, 0.34, 0, 0.150, -1.70));
    const bar = new THREE.CatmullRomCurve3([V3(-0.60, 0.742, -1.845), V3(-0.3, 0.728, -1.918), V3(0, 0.722, -1.942), V3(0.3, 0.728, -1.918), V3(0.60, 0.742, -1.845)]), bg = new THREE.TubeGeometry(bar, 32, 0.011, 6); const wing = []; for (const x of [-0.62, 0.62]) wing.push(box(0.03, 0.20, 0.16, x, 0.93, -1.62)); const wg = new THREE.BoxGeometry(1.62, 0.028, 0.30, 24, 1, 6), wp = wg.attributes.position; for (let i = 0; i < wp.count; i++) { const x = wp.getX(i) / 0.81, z = wp.getZ(i) / 0.15; wp.setY(i, wp.getY(i) * (1 - 0.55 * Math.max(0, -z)) + 0.045 * (1 - x * x) - 0.05 * z * z * 0.4 + 0.02 * -z); wp.setZ(i, wp.getZ(i) + 0.10 * (1 - x * x) - 0.05); } wg.computeVertexNormals(); wing.push(wg.translate(0, 1.035, -1.66)); for (const x of [-0.82, 0.82]) wing.push(box(0.02, 0.13, 0.32, x, 1.02, -1.70));
    const add = (geo, m, sh) => { const o = new THREE.Mesh(geo, m); o.castShadow = !!sh; o.receiveShadow = true; body.add(o); }; add(merge(tip), chrome); add(merge(hl), hole); add(merge(fin), carbon); add(bg, M.tail); add(merge(wing), carbon, 1); }
  const wheels = ['FL', 'FR', 'RL', 'RR'].map(k => { const w = body.getObjectByName('wheel' + k); w.rotation.order = 'YXZ'; return w; });
  return { g, body, wheels, M, size: [1.05, 2.08], r: .385 };
}
/* ---------- our own traffic: sedan, hatchback, SUV and van, drawn as copies ---------- */
const FLEET = { sedan: { zc: -2.30, wb: [1.36, -1.30], r: 0.33, W: 0.89, L: 4.55, top: 1.465, wy: 1 }, hatch: { zc: -2.03, wb: [1.24, -1.24], r: 0.32, W: 0.87, L: 4.05, top: 1.51, wy: 1 }, suv: { zc: -2.39, wb: [1.42, -1.40], r: 0.385, W: 0.96, L: 4.75, top: 1.81, wy: 1 }, van: { zc: -2.57, wb: [1.62, -1.50], r: 0.35, W: 0.97, L: 5.10, top: 2.05, wy: 0.86 } };
const CAR_COLORS = [0xf0f0ee, 0xf0f0ee, 0xc4c8cc, 0x8b9096, 0x15171a, 0x3b0f14, 0x7d1016, 0x12294f, 0x3a4a5c, 0xb8a88c, 0x22352c];
class Fleet {
  constructor(scene, glb, masks, max) {
    this.t = {}; this.f = {}; const mesh = {}; glb.traverse(o => { if (o.isMesh) { const g = o.geometry.clone(); o.updateMatrixWorld(true); for (const k of ['position', 'normal']) { const a = g.attributes[k], f = new Float32Array(a.count * 3), v = V3(); for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i); if (k === 'position') v.applyMatrix4(o.matrixWorld); v.toArray(f, i * 3); } g.setAttribute(k, new THREE.BufferAttribute(f, 3)); } mesh[o.name || o.parent.name] = g; } });
    for (const k in FLEET) { const d = FLEET[k], g = mesh[k]; const at = this.attr(max); g.setAttribute('aK', at); const hi = QUAL === Q.high; const mat = fx(new (hi ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)(hi ? { roughness: 0.34, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.04 } : { roughness: 0.22, metalness: 0.2 }), { key: 'fleet', uniforms: { uHalf: { value: new THREE.Vector2(d.W, d.L / 2) }, uMask: { value: masks[k] }, uC: { value: new THREE.Vector4(d.zc, d.wy, d.top, d.W) } },
        vpars: 'attribute vec4 aK; uniform vec2 uHalf; varying vec3 vO, vON; flat varying vec4 vK; float dent_( vec3 p, vec2 a, vec2 s ) { vec2 h = vec2( sin( a.x ) * s.x, cos( a.x ) * s.y ); return a.y * smoothstep( 1.15, 0.1, length( ( p.xz - h ) * vec2( 1.0, 0.8 ) ) ) * smoothstep( 1.35, 0.45, p.y ); }', vnormal: '{ float k_ = dent_( position, aK.zw, uHalf ); objectNormal = normalize( objectNormal + k_ * 1.1 * vec3( cos( position.z * 21.0 + position.y * 9.0 ), 0.6 * sin( position.x * 15.0 + position.z * 13.0 ), cos( position.x * 19.0 + position.y * 14.0 ) ) ); }', vert: 'vO = position; vON = normal; vK = aK; { vec2 a_ = aK.zw, s_ = uHalf; float k_ = dent_( position, a_, s_ ); transformed.xz -= normalize( vec2( sin( a_.x ) * s_.x, cos( a_.x ) * s_.y ) + 1e-4 ) * k_ * ( 0.21 + 0.08 * sin( position.x * 17.0 + position.y * 23.0 ) * sin( position.z * 19.0 ) ); transformed.y -= k_ * 0.05; }', fpars: 'float dent_( vec3 p, vec2 a, vec2 s ) { vec2 h = vec2( sin( a.x ) * s.x, cos( a.x ) * s.y ); return a.y * smoothstep( 1.15, 0.1, length( ( p.xz - h ) * vec2( 1.0, 0.8 ) ) ) * smoothstep( 1.35, 0.45, p.y ); } uniform vec2 uHalf; varying vec3 vO, vON; flat varying vec4 vK; uniform sampler2D uMask; uniform vec4 uC; vec3 cm; float cPlate;',
        color: `{ vec3 n = normalize( vON ); vec2 q = vec2( - 1.0 ); if ( abs( n.x ) > 0.60 ) q = vec2( ( vO.z - uC.x ) * 200.0, ( 2.15 - vO.y ) * 200.0 ); else if ( abs( n.z ) > 0.22 ) q = vec2( ( vO.x + 1.05 ) * 243.81 + ( n.z < 0.0 ? 512.0 : 0.0 ), 440.0 + ( 1.86 - vO.y * uC.y ) * 236.5 );
          cm = q.x < 0.0 ? vec3( 0.0 ) : textureLod( uMask, q / 1024.0, clamp( log2( max( length( fwidth( vO ) ) * 220.0, 1.0 ) ), 0.0, 4.0 ) ).rgb; cPlate = step( 0.25, cm.b ) * step( cm.b, 0.45 ); float lamp = smoothstep( 0.5, 0.8, cm.b ); if ( vO.y < 0.23 ) cm.g = 1.0;
          vec3 body = diffuseColor.rgb; if ( vK.x > 0.5 && vK.x < 1.5 ) body = vO.y > uC.z - 0.10 ? vec3( 0.45, 0.01, 0.01 ) : vec3( 0.72, 0.63, 0.44 ); if ( vK.x > 1.5 ) { body = vec3( 0.80 ); if ( abs( n.x ) > 0.5 && vO.y > 0.52 && vO.y < 0.76 ) body = fract( ( vO.z + vO.y ) * 2.2 ) > 0.5 || vO.y < 0.70 ? vec3( 0.01, 0.17, 0.07 ) : vec3( 0.8 ); }
          diffuseColor.rgb = mix( body, vec3( 0.013 ), cm.g ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.006, 0.008, 0.010 ), cm.r ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.75 ), cPlate ); diffuseColor.rgb = mix( diffuseColor.rgb, vO.z > 0.0 ? vec3( 0.30 ) : vec3( 0.20, 0.005, 0.005 ), lamp ); cm.b = lamp; if ( vK.w > 0.01 ) { float sc_ = dent_( vO, vK.zw, uHalf ), ln_ = texture2D( uNoise, vec2( ( vO.x + vO.z ) * 0.35, vO.y * 3.1 ) ).g; diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.10, 0.095, 0.09 ), smoothstep( 0.30, 0.85, sc_ * 0.9 + ( ln_ - 0.5 ) * 1.3 * step( 0.05, sc_ ) ) * 0.75 ); cm.b *= 1.0 - smoothstep( 0.35, 0.6, sc_ ); } }`,
        rough: 'roughnessFactor = mix( roughnessFactor, 0.55, cm.g ); roughnessFactor = mix( roughnessFactor, 0.04, max( cm.r, cm.b ) ); metalnessFactor *= 1.0 - max( cm.g, max( cm.r, cm.b ) );',
        phys: 'material.specularColor = mix( material.specularColor, vec3( 0.075 ), cm.r );' + (hi ? ' material.clearcoat *= 1.0 - max( cm.g, 0.0 );' : ''),
        emis: 'totalEmissiveRadiance += cm.b * ( vO.z > 0.0 ? vec3( 1.0, 0.95, 0.85 ) * mix( 0.5, 13.0, uNight ) : vec3( 1.0, 0.03, 0.02 ) * ( mix( 0.12, 1.6, uNight ) + vK.y * 5.0 ) ) * step( abs( vO.x ) , 9.0 );' });
      const m = new THREE.InstancedMesh(g, mat, max); m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); this.t[k] = { m, at, d };
      const gf = mesh[k + '_far'], af = this.attr(max); gf.setAttribute('aK', af); const f = new THREE.InstancedMesh(gf, mat, max); f.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3); f.castShadow = f.receiveShadow = true; f.frustumCulled = false; f.count = 0; scene.add(f); this.f[k] = { m: f, at: af, d }; }
    const wm = fx(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.5 }), { key: 'fwheel', rough: 'metalnessFactor = step( 0.1, diffuseColor.g ) * 0.9; roughnessFactor = mix( 0.8, 0.28, metalnessFactor );' }); this.w = new THREE.InstancedMesh(mesh.wheel, wm, max * 4); this.w.castShadow = this.w.receiveShadow = true; this.w.frustumCulled = false; scene.add(this.w);
    const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#ffd21a'; x.fillRect(0, 0, 256, 64); x.fillStyle = '#111'; x.font = '800 46px Arial'; x.textAlign = 'center'; x.fillText('TAXI', 128, 49); const tt = new THREE.CanvasTexture(c); tt.colorSpace = THREE.SRGBColorSpace; this.sign = new THREE.InstancedMesh(new THREE.BoxGeometry(0.52, 0.16, 0.14), new THREE.MeshBasicMaterial({ map: tt, color: NIGHT ? new THREE.Color(2.6, 2.6, 2.6) : new THREE.Color(0.8, 0.8, 0.8) }), max); this.sign.frustumCulled = false; scene.add(this.sign);
    this.bar = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.11, 0.24), new THREE.MeshBasicMaterial({ color: 0xffffff }), 8); this.bar.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(24), 3); this.bar.frustumCulled = false; scene.add(this.bar);
    this.D = new THREE.Object3D(); this.M = new THREE.Matrix4(); this.C = new THREE.Color(); }
  attr(n) { return new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage); }
  draw(list, time, cam) { const n = {}; for (const k in this.t) n[k] = n[k + 'f'] = 0; let w = 0, s = 0, b = 0; const D = this.D, M = this.M; const fl = Math.floor(time * 6) % 2;
    for (const c of list) { const far = cam ? Math.hypot(c.x - cam.x, c.z - cam.z) : 0, lo = far > (QUAL === Q.high ? 55 : 28), T = (lo ? this.f : this.t)[c.type], d = T.d, i = n[c.type + (lo ? 'f' : '')]++; D.position.set(c.x, c.y || 0, c.z); D.rotation.set(c.slope || 0, c.h, c.tw || 0, 'YXZ'); D.scale.setScalar(1); D.updateMatrix(); M.copy(D.matrix); T.m.setMatrixAt(i, M); T.m.setColorAt(i, this.C.set(c.color)); T.at.setXYZW(i, c.kind, c.brake ? 1 : 0, c.da || 0, c.dn || 0);
      if (far < 130) for (const z of d.wb) for (const sd of [-1, 1]) { D.position.set(sd * (d.W - 0.115), d.r + 0.005, z); D.rotation.set((c.spin || 0) * 1, (z > 0 ? c.steer || 0 : 0) + (sd < 0 ? Math.PI : 0), 0, 'YXZ'); if (sd < 0) D.rotation.x *= -1; D.scale.set(1, d.r / 0.385, d.r / 0.385); D.updateMatrix(); this.w.setMatrixAt(w++, D.matrix.premultiply(M)); }
      if (c.kind === 1) { D.position.set(0, d.top + 0.06, 0.05); D.rotation.set(0, 0, 0); D.scale.setScalar(1); D.updateMatrix(); this.sign.setMatrixAt(s++, D.matrix.premultiply(M)); }
      if (c.kind === 2) for (const q of [0, 1]) { D.position.set(q ? 0.27 : -0.27, d.top + 0.05, 0); D.rotation.set(0, 0, 0); D.scale.setScalar(1); D.updateMatrix(); this.bar.setMatrixAt(b, D.matrix.premultiply(M)); const on = (q + fl) % 2; this.bar.setColorAt(b++, q ? this.C.setRGB(on ? 14 : 0.1, 0.05, 0.05) : this.C.setRGB(0.05, on ? 1.5 : 0.05, on ? 16 : 0.2)); } }
    for (const k in this.t) for (const [T, q] of [[this.t[k], k], [this.f[k], k + 'f']]) { T.m.count = n[q]; T.m.instanceMatrix.needsUpdate = T.m.instanceColor.needsUpdate = T.at.needsUpdate = true; } this.w.count = w; this.sign.count = s; this.bar.count = b; this.w.instanceMatrix.needsUpdate = this.sign.instanceMatrix.needsUpdate = this.bar.instanceMatrix.needsUpdate = this.bar.instanceColor.needsUpdate = true; }
}

/* ---------- people: baked walk cycles, drawn as copies ---------- */
class Crowd {
  constructor(scene, kinds, max) { this.kinds = kinds.map(k => { const g = k.g; const m = fx(new THREE.MeshStandardMaterial({ map: k.map, roughness: 0.78, side: THREE.DoubleSide }), this.opt(k)); g.setAttribute('aT', new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aC', new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage));
      const im = new THREE.InstancedMesh(g, m, max); im.frustumCulled = false; im.castShadow = im.receiveShadow = true; im.count = 0; const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); const o = this.opt(k); dm.onBeforeCompile = s => { Object.assign(s.uniforms, o.uniforms); s.vertexShader = o.vpars + s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = vatP();'); }; im.customDepthMaterial = dm; scene.add(im); return { ...k, im }; }); this.d = new THREE.Object3D(); }
  opt(k) { return { key: 'person', defines: { SSS: 1, SSS_WRAP: '0.5', SSS_COL: 'vec3( 1.0, 0.36, 0.22 )', SSS_THRU: 'vec3( 0.55, 0.12, 0.06 )' }, uniforms: { uP: { value: k.pt }, uNrm: { value: k.nt }, uVF: { value: new THREE.Vector2(k.v, k.f) } },
    vpars: `uniform sampler2D uP, uNrm; uniform vec2 uVF; attribute float vid, aT; attribute vec4 aC; varying vec4 vC;\nvec3 vatS( sampler2D s ) { if ( aT < 0.0 ) return texelFetch( s, ivec2( int( vid + 0.5 ), int( uVF.y + 0.5 ) ), 0 ).xyz; float f = fract( aT ) * uVF.y; int a = int( f ), b = int( mod( float( a + 1 ), uVF.y ) ), i = int( vid + 0.5 ); return mix( texelFetch( s, ivec2( i, a ), 0 ).xyz, texelFetch( s, ivec2( i, b ), 0 ).xyz, fract( f ) ); }\nvec3 vatP() { return vatS( uP ); }\n`, vnormal: `objectNormal = normalize( vatS( uNrm ) * 255.0 - 128.0 );`, vert: `transformed = vatP(); vC = aC;`, fpars: 'varying vec4 vC;\n',
    // light only travels under the surface where the picture is skin
    color: `{ vec3 k_ = diffuseColor.rgb; float mx_ = max( k_.r, max( k_.g, k_.b ) ), sat_ = ( k_.r - k_.b ) / max( mx_, 0.001 ); sssMask = smoothstep( 0.28, 0.48, sat_ ) * ( 1.0 - smoothstep( 0.80, 0.92, sat_ ) ) * smoothstep( 0.10, 0.20, k_.r ) * step( k_.g, k_.r ) * step( k_.b, k_.g * 1.05 ); if ( vC.a > 0.0 ) { if ( vMapUv.x < 0.5 ) { float l_ = pow( dot( k_, vec3( 0.3, 0.5, 0.2 ) ), 0.42 ); diffuseColor.rgb = mix( vC.rgb * ( 0.25 + 1.15 * l_ ), k_, max( sssMask, step( 1.5, vC.a ) ) ); } if ( vC.a > 0.0 ) diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * fract( vC.a ) * vec3( 1.12, 0.94, 0.80 ), sssMask ); } }`, rough: `roughnessFactor = mix( 0.82, 0.48, sssMask );` }; }
  draw(list, cam) { let mn = 0; this.kinds.forEach(k => k.n = 0); for (const w of list) { const k = this.kinds[w.kindI % this.kinds.length], d = this.d; if (k.n >= 60 || Math.hypot(w.x - cam.x, w.z - cam.z) > (w.still || w.way ? 130 : 260)) continue; d.position.set(w.x, w.y, w.z); d.rotation.set(0, w.ry, 0); d.scale.setScalar(w.sc || 1); d.updateMatrix(); k.im.setMatrixAt(k.n, d.matrix); k.g.attributes.aT.array[k.n] = w.phase; if (w.tint) k.g.attributes.aC.array.set(w.tint, k.n * 4); else k.g.attributes.aC.array[k.n * 4 + 3] = 0; k.n++; if (w.mundu && this.mu) { const i = mn++; if (i < this.mu.instanceMatrix.count) { this.mu.setMatrixAt(i, d.matrix); this.mu.geometry.attributes.aM.array.set([w.phase < 0 ? 9 : (w.phase - k.rest + 1) % 1, w.mundu], i * 2); } } } if (this.mu) { this.mu.count = Math.min(mn, this.mu.instanceMatrix.count); this.mu.instanceMatrix.needsUpdate = true; this.mu.geometry.attributes.aM.needsUpdate = true; }
    this.kinds.forEach(k => { k.im.count = k.n; k.im.instanceMatrix.needsUpdate = true; k.g.attributes.aT.needsUpdate = k.g.attributes.aC.needsUpdate = true; }); }
  // the mundu: a wrapped cloth from the waist that opens and closes with the step
  addMundu(scene, max = 40) { const R = 26, Y = 9, P_ = [], U_ = [], I_ = []; for (let j = 0; j <= Y; j++) for (let i = 0; i <= R; i++) { P_.push(Math.sin(i / R * 6.28318), 1 - j / Y, Math.cos(i / R * 6.28318)); U_.push(i / R, j / Y); } for (let j = 0; j < Y; j++) for (let i = 0; i < R; i++) { const o = j * (R + 1) + i; I_.push(o, o + R + 1, o + 1, o + 1, o + R + 1, o + R + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P_, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(P_, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U_, 2)); g.setIndex(I_); g.setAttribute('aM', new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage));
    const pars = 'attribute vec2 aM; varying vec3 vM;\n', vs = `{ float t_ = 1.0 - position.y, st_ = aM.x > 2.0 ? 0.0 : abs( sin( aM.x * 6.2832 ) ), sw_ = aM.x > 2.0 ? 0.0 : sin( aM.x * 6.2832 ); float a_ = atan( position.x, position.z ), pl_ = 1.0 + 0.030 * sin( a_ * 9.0 + t_ * 1.5 ) * t_ + 0.05 * exp( - pow( ( a_ - 0.35 ) * 5.0, 2.0 ) ) * t_; transformed = vec3( position.x * ( 0.185 + 0.045 * sin( min( t_ * 4.0, 1.6 ) ) - 0.015 * t_ ) * pl_, 0.99 - t_ * 0.90 + 0.02 * st_ * t_, position.z * ( 0.135 + 0.055 * t_ + 0.27 * st_ * pow( t_, 1.25 ) ) * pl_ + 0.01 + 0.03 * sw_ * t_ ); vM = vec3( uv, aM.y ); }`;
    const m = fx(new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }), { key: 'mundu', vpars: pars, vnormal: 'objectNormal = normalize( vec3( position.x * 1.0, 0.12, position.z * 0.75 ) + 0.25 * cos( atan( position.x, position.z ) * 9.0 + ( 1.0 - position.y ) * 1.5 ) * vec3( position.z, 0.0, - position.x ) );', vert: vs, fpars: 'varying vec3 vM;\n', color: 'float hem_ = step( 0.945, vM.y ) + step( abs( vM.x - 0.045 ), 0.008 ); vec3 kc_ = vM.z < 1.5 ? vec3( 0.80, 0.77, 0.68 ) : vM.z < 2.5 ? vec3( 0.16, 0.19, 0.34 ) : vec3( 0.34, 0.15, 0.13 ); if ( vM.z > 1.5 ) { vec2 ck_ = abs( fract( vM.xy * vec2( 22.0, 16.0 ) ) - 0.5 ); kc_ = mix( kc_, kc_ * 2.2, step( 0.44, max( ck_.x, ck_.y ) ) * 0.6 ); hem_ = 0.0; } diffuseColor.rgb = mix( kc_, vec3( 0.50, 0.33, 0.06 ), min( hem_, 1.0 ) );' });
    const o = new THREE.InstancedMesh(g, m, max), dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }); dm.onBeforeCompile = s => { s.vertexShader = pars + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (/#include <uv_vertex>/.test(s.vertexShader) ? '' : '') + vs.replace('vM = vec3( uv, aM.y );', 'vM = vec3( aM.y );')); }; o.customDepthMaterial = dm; o.castShadow = o.receiveShadow = true; o.frustumCulled = false; o.count = 0; scene.add(o); this.mu = o; }
}

/* ---------- picture pipeline ---------- */
const FSV = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
class Post {
  constructor(r, q) { this.r = r; this.q = q; this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.sc = new THREE.Scene(); this.sc.add(this.quad);
    const U = this.U = { tColor: { value: null }, tDepth: { value: null }, tAO: { value: null }, tVol: { value: null }, tBloom: { value: null }, tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uIP: { value: new THREE.Matrix4() }, uIV: { value: new THREE.Matrix4() }, uPV: { value: new THREE.Matrix4() }, uPrev: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uCamP: { value: V3() }, uSun: G.uSunDir, uSunCol: G.uSunCol, uSM: { value: null }, uSMM: { value: new THREE.Matrix4() }, uSF: { value: null }, uSFM: { value: new THREE.Matrix4() }, uCarI: { value: new THREE.Matrix4() }, uCarB: { value: V3(1.4, 1.5, 2.6) }, uShut: { value: 0.5 }, uT: G.uTime, uNight: G.uNight, uVolI: { value: 1 }, uBloomI: { value: 0.06 }, uSharp: { value: 0.9 }, uExp: { value: 1 }, uPass: { value: 0 }, uDust: { value: 1 } };
    const m = (fs, defs) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: FSV, fragmentShader: fs, defines: defs || {}, depthTest: false, depthWrite: false });
    const COMMON = `varying vec2 vUv; uniform sampler2D tDepth; uniform mat4 uIP, uIV, uProj, uView; uniform vec3 uCamP; uniform vec2 uPx;
      float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
      vec3 vpos( vec2 uv ) { float d = texture2D( tDepth, uv ).r; vec4 q = uIP * vec4( vec3( uv, d ) * 2.0 - 1.0, 1.0 ); return q.xyz / q.w; }
      vec3 wpos( vec2 uv ) { return ( uIV * vec4( vpos( uv ), 1.0 ) ).xyz; }\n` + OKC;
    // ambient occlusion: how much sky each point can see
    this.ao = m(COMMON + `void main() { vec2 u0 = ( floor( vUv / uPx ) + 0.5 ) * uPx; vec3 p = vpos( u0 ); if ( - p.z > 220.0 ) { gl_FragColor = vec4( 1.0 ); return; }
        vec3 dx1 = vpos( u0 + vec2( uPx.x, 0.0 ) ) - p, dx2 = p - vpos( u0 - vec2( uPx.x, 0.0 ) ), dy1 = vpos( u0 + vec2( 0.0, uPx.y ) ) - p, dy2 = p - vpos( u0 - vec2( 0.0, uPx.y ) );
        vec3 n = normalize( cross( abs( dx1.z ) < abs( dx2.z ) ? dx1 : dx2, abs( dy1.z ) < abs( dy2.z ) ? dy1 : dy2 ) ); float a = ign( gl_FragCoord.xy ) * 6.2831853, o = 0.0; float R = 0.55 + clamp( - p.z * 0.035, 0.0, 2.6 );
        for ( int i = 0; i < AO_N; i ++ ) { float t = ( float( i ) + 0.5 ) / float( AO_N ), g = float( i ) * 2.39996 + a, z = 1.0 - t * 0.92, s = sqrt( 1.0 - z * z ); vec3 h = vec3( cos( g ) * s, sin( g ) * s, z ); vec3 u = normalize( abs( n.y ) < 0.9 ? cross( n, vec3( 0.0, 1.0, 0.0 ) ) : cross( n, vec3( 1.0, 0.0, 0.0 ) ) ), v = cross( n, u );
          float k = fract( float( i ) * 0.618 + a ); vec3 q = p + n * 0.03 * R + ( u * h.x + v * h.y + n * h.z ) * R * mix( 0.08, 1.0, k * k ); vec4 c = uProj * vec4( q, 1.0 ); vec2 uv = c.xy / c.w * 0.5 + 0.5; uv = ( floor( uv / uPx ) + 0.5 ) * uPx; vec3 s2 = vpos( uv ); float df = s2.z - q.z; o += step( 0.015 * R, df ) * smoothstep( R * 1.6, R * 0.4, df ) * smoothstep( 0.012 * R - p.z * 0.0010, 0.05 * R - p.z * 0.0030, dot( s2 - p, n ) ); }
        gl_FragColor = vec4( pow( clamp( 1.0 - o / float( AO_N ) * 1.25, 0.0, 1.0 ), 1.35 ), clamp( - p.z / 250.0, 0.0, 1.0 ), 0.0, 1.0 ); }`, { AO_N: q.ao });
    // sunlight and dust in the air: walk along each ray and ask the shadow map whether the sun reaches that point
    this.vol = m(`#include <packing>\n` + COMMON + `uniform sampler2D uSM, uSF; uniform mat4 uSMM, uSFM; uniform vec3 uSun; uniform float uT, uNight, uDust; 
      float lit( vec3 p ) { vec4 c = uSMM * vec4( p, 1.0 ); vec3 q = c.xyz / c.w; if ( all( greaterThan( q.xy, vec2( 0.01 ) ) ) && all( lessThan( q.xy, vec2( 0.99 ) ) ) ) return step( q.z - 0.0008, unpackRGBAToDepth( texture2D( uSM, q.xy ) ) );
        c = uSFM * vec4( p, 1.0 ); q = c.xyz / c.w; if ( any( lessThan( q.xy, vec2( 0.0 ) ) ) || any( greaterThan( q.xy, vec2( 1.0 ) ) ) ) return 1.0; return step( q.z - 0.0015, unpackRGBAToDepth( texture2D( uSF, q.xy ) ) ); }
      void main() { vec3 e = wpos( vUv ), d = e - uCamP; float l = length( d ); d /= l; float far_ = min( l, 170.0 ), j = ign( gl_FragCoord.xy ), s = 0.0; float mu = dot( d, uSun );
        for ( int i = 0; i < VOL_N; i ++ ) { float t0 = ( float( i ) + j ) / float( VOL_N ); float t = far_ * t0 * t0; float dt = far_ * 2.0 * t0 / float( VOL_N ); vec3 p = uCamP + d * t; float den = exp( - max( p.y, 0.0 ) * 0.022 ) * exp( - t * 0.006 ); s += lit( p ) * den * dt; }
        float g = 0.72; float ph = 0.22 + 0.78 * ( 1.0 - g * g ) / pow( 1.0 + g * g - 2.0 * g * mu, 1.5 ) * 0.22; gl_FragColor = vec4( s * ph * 0.0013, clamp( - vpos( vUv ).z / 250.0, 0.0, 1.0 ), 0.0, 1.0 ); }`, { VOL_N: q.vol });
    this.blur = m(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; uniform float uPass; void main() { vec4 c = texture2D( tSrc, vUv ); float s = c.r, w = 1.0; for ( int i = 1; i <= 3; i ++ ) for ( int k = - 1; k <= 1; k += 2 ) { vec2 o = ( uPass < 0.5 ? vec2( uPx.x, 0.0 ) : vec2( 0.0, uPx.y ) ) * float( i * k ) * 1.35; vec4 q = texture2D( tSrc, vUv + o ); float a = exp( - abs( q.g - c.g ) * 260.0 / ( 0.15 + c.g * 4.0 ) ) * ( 1.0 - float( i ) * 0.2 ); s += q.r * a; w += a; } gl_FragColor = vec4( s / w, c.g, 0.0, 1.0 ); }`);
    // put light, air and shade together
    this.comb = m(OKC + `varying vec2 vUv; uniform sampler2D tColor, tAO, tVol; uniform vec3 uSunCol; uniform float uVolI;
      void main() { vec3 c = min( okc( texture2D( tColor, vUv ).rgb ), vec3( 60.0 ) ); float ao = texture2D( tAO, vUv ).r, l = dot( c, vec3( 0.3, 0.6, 0.1 ) ); c *= mix( ao, 1.0, smoothstep( 0.4, 2.2, l ) * 0.75 ); gl_FragColor = vec4( c + uSunCol * texture2D( tVol, vUv ).r * uVolI, 1.0 ); }`);
    this.down = m(OKC + `varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; uniform float uPass; vec3 s( vec2 o ) { vec3 c = okc( texture2D( tSrc, vUv + o * uPx ).rgb ); if ( uPass > 0.5 ) { float l = max( c.r, max( c.g, c.b ) ); c *= smoothstep( 1.1, 3.2, l ); c /= 1.0 + 0.06 * l; } return c; }
      void main() { vec3 c = s( vec2( 0.0 ) ) * 4.0 + s( vec2( -1.0, -1.0 ) ) + s( vec2( 1.0, -1.0 ) ) + s( vec2( -1.0, 1.0 ) ) + s( vec2( 1.0, 1.0 ) ) + 2.0 * ( s( vec2( -2.0, 0.0 ) ) + s( vec2( 2.0, 0.0 ) ) + s( vec2( 0.0, -2.0 ) ) + s( vec2( 0.0, 2.0 ) ) ); gl_FragColor = vec4( c / 16.0, 1.0 ); }`);
    this.up = m(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; void main() { vec3 c = vec3( 0.0 ); for ( int x = - 1; x <= 1; x ++ ) for ( int y = - 1; y <= 1; y ++ ) c += texture2D( tSrc, vUv + vec2( x, y ) * uPx ).rgb * ( x == 0 ? 2.0 : 1.0 ) * ( y == 0 ? 2.0 : 1.0 ); gl_FragColor = vec4( c / 16.0, 1.0 ); }`); this.up.blending = THREE.AdditiveBlending; this.up.transparent = true;
    // lens and colour: exposure, film curve, colour grade, slight vignette and grain
    this.fin = m(`varying vec2 vUv; uniform sampler2D tSrc, tBloom; uniform vec2 uPx; uniform float uBloomI, uExp, uT, uNight, uSharp;
      vec3 aces( vec3 v ) { v = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 ) * v; vec3 a = v * ( v + 0.0245786 ) - 0.000090537, b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081; return clamp( mat3( 1.60475, - 0.10208, - 0.00327, - 0.53108, 1.10813, - 0.07276, - 0.07367, - 0.00605, 1.07602 ) * ( a / b ), 0.0, 1.0 ); }
      vec3 t( vec2 uv ) { return texture2D( tSrc, uv ).rgb; } vec3 un( vec3 c ) { return c / max( 1.0 - max( c.r, max( c.g, c.b ) ), 0.016 ); }
      void main() { vec2 q = vUv - 0.5; float r2 = dot( q, q ); vec3 c = t( vUv );
        vec3 n = t( vUv + vec2( 0.0, uPx.y ) ), s = t( vUv - vec2( 0.0, uPx.y ) ), e = t( vUv + vec2( uPx.x, 0.0 ) ), w = t( vUv - vec2( uPx.x, 0.0 ) ); vec3 mn = min( c, min( min( n, s ), min( e, w ) ) ), mx = max( c, max( max( n, s ), max( e, w ) ) ), rg = ( mx - mn ) * 0.18; c = clamp( c + ( c - ( n + s + e + w ) * 0.25 ) * uSharp, max( mn - rg, 0.0 ), min( mx + rg, 0.984 ) ); c = un( c );   // crisp detail without halos
        c += texture2D( tBloom, vUv ).rgb * uBloomI; c *= uExp * ( 1.0 - r2 * 0.55 );
        c = aces( c * 1.55 ); c = pow( c, vec3( 1.0 / 2.2 ) );
        float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); vec3 day = mix( vec3( 0.955, 0.99, 1.045 ), vec3( 1.035, 1.0, 0.945 ), smoothstep( 0.10, 0.80, l ) ), nig = mix( vec3( 0.90, 0.98, 1.10 ), vec3( 1.04, 1.0, 0.95 ), smoothstep( 0.05, 0.7, l ) ); c *= mix( day, nig, uNight ); c = mix( vec3( l ), c, 1.13 ); c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.16 );
        c += ( fract( sin( dot( gl_FragCoord.xy + fract( uT ) * 61.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 ) * 0.008; gl_FragColor = vec4( c, 1.0 ); }`);
    // Every frame is drawn a fraction of a pixel to the side. Put back in place and added up, the small pictures make one larger, sharp one with calm edges.
    this.taa = m(COMMON + `uniform sampler2D tColor, tHist; uniform mat4 uPrev, uPV, uCarI, uCarD; uniform vec3 uCarB; uniform float uKeep; uniform vec2 uJit, uOut;
      vec3 tm( vec3 c ) { return c / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); } vec3 un( vec3 c ) { return c / max( 1.0 - max( c.r, max( c.g, c.b ) ), 0.016 ); }
      vec3 hist( vec2 uv ) { vec2 p = uv * uOut, c = floor( p - 0.5 ) + 0.5, f = p - c, w0 = f * ( - 0.5 + f * ( 1.0 - 0.5 * f ) ), w1 = 1.0 + f * f * ( - 2.5 + 1.5 * f ), w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) ), w3 = f * f * ( - 0.5 + 0.5 * f ), w12 = w1 + w2; vec2 a = ( c - 1.0 ) / uOut, b = ( c + w2 / w12 ) / uOut, d = ( c + 2.0 ) / uOut;
        float k1 = w12.x * w0.y, k2 = w0.x * w12.y, k3 = w12.x * w12.y, k4 = w3.x * w12.y, k5 = w12.x * w3.y; vec3 o = texture2D( tHist, vec2( b.x, a.y ) ).rgb * k1 + texture2D( tHist, vec2( a.x, b.y ) ).rgb * k2 + texture2D( tHist, b ).rgb * k3 + texture2D( tHist, vec2( d.x, b.y ) ).rgb * k4 + texture2D( tHist, vec2( b.x, d.y ) ).rgb * k5; return max( o / ( k1 + k2 + k3 + k4 + k5 ), vec3( 0.0 ) ); }
      void main() { vec2 ip = vUv / uPx, bc = floor( ip + uJit ) + 0.5; float f = max( uOut.x * uPx.x, 1.0 ), ws = 0.0, dn = 2.0, near = 9.0; vec3 c = vec3( 0.0 ), m1 = vec3( 0.0 ), m2 = vec3( 0.0 ); vec2 du = vUv;
        for ( int x = - 1; x <= 1; x ++ ) for ( int y = - 1; y <= 1; y ++ ) { vec2 t = bc + vec2( x, y ), o = t * uPx, e = t - uJit - ip; float q2 = dot( e, e ), w = exp( - 2.6 * q2 ); vec3 q = tm( texture2D( tColor, o ).rgb ); c += q * w; ws += w; m1 += q; m2 += q * q; near = min( near, q2 ); float d = texture2D( tDepth, o ).r; if ( d < dn ) { dn = d; du = o; } }
        c /= ws; vec4 v4 = uIP * vec4( vec3( du, dn ) * 2.0 - 1.0, 1.0 ); vec3 w = ( uIV * vec4( v4.xyz / v4.w, 1.0 ) ).xyz; vec3 cq = ( uCarI * vec4( w, 1.0 ) ).xyz; bool car = abs( cq.x ) < uCarB.x && cq.y > 0.03 && cq.y < uCarB.y && abs( cq.z ) < uCarB.z;
        vec2 uv = vUv; { vec4 a = uPrev * ( car ? uCarD * vec4( w, 1.0 ) : vec4( w, 1.0 ) ), b = uPV * vec4( w, 1.0 ); uv += ( a.xy / a.w - b.xy / b.w ) * 0.5; }
        m1 /= 9.0; vec3 sg = sqrt( max( m2 / 9.0 - m1 * m1, 0.0 ) ) * 1.25 + 0.002; float mv = clamp( length( ( uv - vUv ) * uOut ) / 24.0, 0.0, 1.0 ); vec3 h = hist( uv ); h = clamp( h, m1 - sg, m1 + sg );
        float a = ( 1.0 - uKeep ) * mix( 0.35, 1.25, exp( - 1.3 * near * f * f ) ) * ( 1.0 + 0.6 * mv ); if ( any( lessThan( uv, vec2( 0.0 ) ) ) || any( greaterThan( uv, vec2( 1.0 ) ) ) || uKeep == 0.0 ) a = 1.0; gl_FragColor = vec4( mix( h, c, min( a, 1.0 ) ), 1.0 ); }`);
    U.tHist = { value: null }; U.uKeep = { value: 0 }; U.uCarD = { value: new THREE.Matrix4() }; U.uJit = { value: new THREE.Vector2() }; U.uOut = { value: new THREE.Vector2() }; this.fi = 0;
    this.first = true; }
  size(w, h, W2, H2) { const q = this.q; if (this.w === w && this.h === h && this.W2 === W2 && this.H2 === H2) return; this.w = w; this.h = h; this.W2 = W2; this.H2 = H2; this.U.uOut.value.set(W2, H2); this.U.uSharp.value = clamp(.55 + .35 * (W2 / w - 1), .55, 1.1); for (const k in this.rt || {}) [].concat(this.rt[k]).forEach(x => x.dispose()); const hf = { type: THREE.HalfFloatType, depthBuffer: false }; const mk = (a, b, o) => new THREE.WebGLRenderTarget(Math.max(2, a | 0), Math.max(2, b | 0), { ...hf, ...o });
    const main = mk(w, h, { depthBuffer: true, samples: q.msaa }); main.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); const hw = w / 2, hh = h / 2, vw = w * q.volScale, vh = h * q.volScale;
    this.rt = { main, comb: mk(w, h), h: [mk(W2, H2), mk(W2, H2)], ao: [mk(hw, hh), mk(hw, hh)], vol: [mk(vw, vh), mk(vw, vh)], bl: Array.from({ length: 6 }, (_, i) => mk(w / 2 ** (i + 1), h / 2 ** (i + 1))) };
    this.refl = mk(w * q.refl, h * q.refl, { depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: q === Q.high ? 2 : 0 }); G.uRefl.value = this.refl.texture; this.first = true; }
  fill(rt, v) { const r = this.r, c = r.getClearColor(new THREE.Color()), a = r.getClearAlpha(); r.setRenderTarget(rt); r.setClearColor(v, 1); r.clear(); r.setClearColor(c, a); }
  pass(mat, dst, px) { this.quad.material = mat; const U = this.U; if (px) U.uPx.value.set(1 / px.width, 1 / px.height); this.r.setRenderTarget(dst); this.r.render(this.sc, this.cam); }
  // the small sideways step of this frame, in pixels of the small picture
  shift(cam) { const n = Math.max(8, Math.ceil(8 * (this.W2 / this.w) ** 2)), i = (this.ji = ((this.ji || 0) + 1) % n) + 1, H = b => { let f = 1, r = 0, k = i; while (k > 0) { f /= b; r += f * (k % b); k = Math.floor(k / b); } return r - .5; }; const J = this.U.uJit.value.set(H(2), H(3)), e = cam.projectionMatrix.elements; this.pm = (this.pm || new THREE.Matrix4()).copy(cam.projectionMatrix); e[8] -= J.x * 2 / this.w; e[9] -= J.y * 2 / this.h; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); }
  run(cam, sun, sun2, carM, dt) { const U = this.U, R_ = this.rt; U.tDepth.value = R_.main.depthTexture; U.uIP.value.copy(cam.projectionMatrixInverse); U.uIV.value.copy(cam.matrixWorld); U.uProj.value.copy(cam.projectionMatrix); U.uView.value.copy(cam.matrixWorldInverse); U.uCamP.value.copy(cam.position); if (!this.first) U.uPrev.value.copy(U.uPV.value); const jip = cam.projectionMatrixInverse; cam.projectionMatrix.copy(this.pm); U.uPV.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); jip.copy(cam.projectionMatrix).invert(); if (this.first) U.uPrev.value.copy(U.uPV.value); U.uKeep.value = this.first ? 0 : 0.91; this.first = false; G.uFr.value = this.fi = (this.fi + 1) % 32; U.uShut.value = Math.min(1.4, 0.0115 / Math.max(dt, 0.004)); U.uCarI.value.copy(carM).invert(); if (!this.cm) this.cm = carM.clone(); U.uCarD.value.multiplyMatrices(U.uKeep.value ? this.cm : carM, U.uCarI.value); this.cm.copy(carM); U.uSM.value = sun.shadow.map.texture; U.uSMM.value.copy(sun.shadow.matrix); U.uSF.value = sun2.shadow.map.texture; U.uSFM.value.copy(sun2.shadow.matrix);
    const ac = this.r.autoClear; this.r.autoClear = false;
    if (this.lite > 1) { this.fill(R_.ao[0], 0xffffff); } else { this.pass(this.ao, R_.ao[0], R_.main); for (let i = 0; i < 2; i++) { U.uPass.value = i; U.tSrc.value = R_.ao[i].texture; this.pass(this.blur, R_.ao[1 - i], R_.ao[0]); } } U.tAO.value = R_.ao[0].texture;
    if (this.lite > 0) { this.fill(R_.vol[0], 0x000000); } else { this.pass(this.vol, R_.vol[0], R_.vol[0]); for (let i = 0; i < 2; i++) { U.uPass.value = i; U.tSrc.value = R_.vol[i].texture; this.pass(this.blur, R_.vol[1 - i], R_.vol[0]); } } U.tVol.value = R_.vol[0].texture;
    U.tColor.value = R_.main.texture; this.pass(this.comb, R_.comb, R_.main);
    let src = R_.comb; R_.bl.forEach((d, i) => { U.uPass.value = i ? 0 : 1; U.tSrc.value = src.texture; this.pass(this.down, d, src); src = d; }); for (let i = R_.bl.length - 1; i > 0; i--) { U.tSrc.value = R_.bl[i].texture; this.pass(this.up, R_.bl[i - 1], R_.bl[i]); }
    const cur = R_.h[this.fi & 1]; U.tColor.value = R_.comb.texture; U.tHist.value = R_.h[1 - (this.fi & 1)].texture; this.pass(this.taa, cur, R_.main);
    U.tBloom.value = R_.bl[0].texture; U.tSrc.value = cur.texture; this.pass(this.fin, null, cur); this.r.autoClear = ac; }
}

/* ---------- sky, dust, smoke, light cones ---------- */
function skyDome(map, night) {
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { ...G, tSky: { value: map }, uSunV: { value: night ? 0 : 1 }, uRot: { value: 0 } },
    vertexShader: `varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 ); gl_Position = p.xyww; }`,
    fragmentShader: OKC + `varying vec3 vD; uniform sampler2D tSky; uniform vec3 uSunDir, uFogCol, uFogSun; uniform float uSunV, uNight, uTime, uRot; float h( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
    void main() { vec3 d = normalize( vD ); vec3 c;
      if ( uNight < 0.5 ) { float el = degrees( asin( clamp( d.y, - 1.0, 1.0 ) ) ); vec2 uv = vec2( fract( ( atan( d.z, d.x ) - uRot ) / 6.2831853 + 0.5 ), 1.0 - clamp( ( 90.0 - el ) / 94.0, 0.002, 0.998 ) ); c = pow( textureGrad( tSky, uv, vec2( 0.0002 ), vec2( 0.0002 ) ).rgb, vec3( 2.4 ) ) * 8.0; float s = dot( d, uSunDir ); c += uSunV * ( vec3( 1.0, 0.92, 0.78 ) * ( smoothstep( 0.99985, 0.99993, s ) * 90.0 + pow( max( s, 0.0 ), 900.0 ) * 2.2 + pow( max( s, 0.0 ), 60.0 ) * 0.35 ) ); }
      else { float y = max( d.y, 0.0 ); c = mix( vec3( 0.050, 0.046, 0.058 ), vec3( 0.0035, 0.0065, 0.018 ), pow( y, 0.42 ) ); c += vec3( 0.060, 0.032, 0.014 ) * exp( - y * 9.0 ); vec3 q = floor( d * 210.0 ); float st = h( q ); vec3 f = fract( d * 210.0 ) - 0.5; c += step( 0.9965, st ) * smoothstep( 0.42, 0.0, length( f ) ) * ( 0.10 + 0.5 * h( q + 3.0 ) ) * smoothstep( 0.05, 0.4, d.y ); float mo = dot( d, uSunDir ); c += vec3( 0.85, 0.9, 1.0 ) * smoothstep( 0.99990, 0.99994, mo ) * 2.6 + vec3( 0.10, 0.12, 0.16 ) * pow( max( mo, 0.0 ), 500.0 ); }
      c = mix( uFogCol + uFogSun * pow( max( dot( d, uSunDir ), 0.0 ), 6.0 ), c, smoothstep( - 0.02, 0.10, d.y ) ); gl_FragColor = vec4( okc( c ), 1.0 ); }` });
  const s = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m); s.frustumCulled = false; s.renderOrder = -10; return s;
}
function dustCloud(n, night) { // motes that hang in the air and light up in the sun
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), r = rng(5); for (let i = 0; i < n * 3; i++) p[i] = r(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...G, uC: { value: V3() }, uH: { value: 900 } },
    vertexShader: `uniform vec3 uC, uSunDir; uniform float uTime, uH; varying float vA; void main() { vec3 B = vec3( 46.0, 11.0, 46.0 ); vec3 q = position * B + vec3( uTime * 0.35, sin( uTime * 0.2 + position.x * 40.0 ) * 0.6, uTime * 0.22 ); q = mod( q - uC + B * 0.5, B ) + uC - B * 0.5; q.y = position.y * 9.0 + 0.2 + sin( uTime * 0.4 + position.z * 50.0 ) * 0.3; vec4 v = viewMatrix * vec4( q, 1.0 ); gl_Position = projectionMatrix * v; float d = - v.z; vec3 e = normalize( q - cameraPosition ); vA = smoothstep( 24.0, 8.0, d ) * smoothstep( 1.0, 3.0, d ) * ( 0.10 + 0.9 * pow( max( dot( e, uSunDir ), 0.0 ), 5.0 ) ); gl_PointSize = max( uH * 0.011 * ( 0.4 + position.x ) / d, 1.0 ); }`,
    fragmentShader: `varying float vA; void main() { float r = length( gl_PointCoord - 0.5 ) * 2.0; gl_FragColor = vec4( vec3( 1.0, 0.86, 0.62 ) * ( 1.0 - smoothstep( 0.2, 1.0, r ) ) * vA * ${night ? '0.10' : '0.85'}, 1.0 ); }` });
  const o = new THREE.Points(g, m); o.frustumCulled = false; return o;
}
class Smoke { // tyre smoke, spray from wet road and exhaust, all drawn in one go
  constructor(n) { this.n = n; this.i = 0; const g = this.g = new THREE.InstancedBufferGeometry(); const q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.attributes.position = q.attributes.position; g.attributes.uv = q.attributes.uv; this.a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(0), 4); this.b = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); g.setAttribute('aP', this.a); g.setAttribute('aQ', this.b); g.instanceCount = n; this.v = new Float32Array(n * 5);
    this.o = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uNoise: G.uNoise, uL: { value: new THREE.Color(1, 1, 1) } }, vertexShader: `attribute vec4 aP, aQ; varying vec2 vU; varying float vA; varying float vS; void main() { vU = uv; vA = aQ.x; vS = aQ.w; vec4 v = viewMatrix * vec4( aP.xyz, 1.0 ); float c = cos( aQ.z ), s = sin( aQ.z ); v.xy += mat2( c, s, - s, c ) * position.xy * aP.w; gl_Position = projectionMatrix * v; }`, fragmentShader: `varying vec2 vU; varying float vA, vS; uniform sampler2D uNoise; uniform vec3 uL; void main() { float r = length( vU - 0.5 ) * 2.0; float n = texture2D( uNoise, vU * 0.35 + vS ).g; float a = vA * ( 1.0 - smoothstep( 0.1, 1.0, r + ( 0.5 - n ) * 1.1 ) ); if ( a < 0.004 ) discard; gl_FragColor = vec4( uL * ( 0.75 + 0.4 * vU.y ), a ); }` })); this.o.frustumCulled = false; this.o.renderOrder = 5; }
  emit(x, y, z, vx, vy, vz, size, a) { const i = this.i = (this.i + 1) % this.n; this.a.setXYZW(i, x, y, z, size); this.b.setXYZW(i, a, a, Math.random() * 6.28, Math.random()); this.v.set([vx, vy, vz, 1, size], i * 5); }
  step(dt) { for (let i = 0; i < this.n; i++) { const k = i * 5, v = this.v; if (v[k + 3] <= 0) continue; v[k + 3] -= dt * 1.1; const l = Math.max(0, v[k + 3]); this.a.setXYZW(i, this.a.getX(i) + v[k] * dt, this.a.getY(i) + v[k + 1] * dt, this.a.getZ(i) + v[k + 2] * dt, v[k + 4] * (1 + (1 - l) * 2.6)); this.b.setX(i, this.b.getY(i) * l * l); v[k] *= 1 - dt * 1.6; v[k + 2] *= 1 - dt * 1.6; } this.a.needsUpdate = this.b.needsUpdate = true; }
}
function coneMat(c, len) { return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color(...c) } }, vertexShader: `varying float vT; varying vec3 vN, vV; void main() { vT = uv.y; mat4 m = modelViewMatrix;\n#ifdef USE_INSTANCING\n m = m * instanceMatrix;\n#endif\n vec4 v = m * vec4( position, 1.0 ); vV = normalize( v.xyz ); vN = normalize( mat3( m ) * normal ); gl_Position = projectionMatrix * v; }`, fragmentShader: `varying float vT; varying vec3 vN, vV; uniform vec3 c; void main() { float e = pow( abs( dot( normalize( vN ), normalize( vV ) ) ), 2.2 ); gl_FragColor = vec4( c * e * pow( vT, ${len} ), 1.0 ); }` }); }

/* ---------- the game itself: same rules, new street ---------- */
let REN = null, POST = null, W = null, NEXT = 0;
const groundY = (x, z) => { const a = Math.abs(x - Math.round(x / P) * P), b = Math.abs(z - Math.round(z / P) * P), d = Math.min(a, b) - 7; return clamp(d / 0.35, 0, 1) * 0.14; };
function renderer2() { if (REN) return REN; REN = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false }); REN.outputColorSpace = THREE.LinearSRGBColorSpace; REN.toneMapping = THREE.NoToneMapping; REN.shadowMap.enabled = true; REN.shadowMap.type = THREE.PCFShadowMap; REN.info.autoReset = false; const c = REN.domElement; c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:none'; const me = REN; c.addEventListener('webglcontextlost', e => { e.preventDefault(); if (REN === me) lost3d(); }); document.querySelector('#gl').appendChild(c); return REN; }
function sizeAll() { if (!REN || !W) return; const w = VIEW.w, h = VIEW.h, q = QUAL, a = w * h; const S = Math.min(devicePixelRatio || 1, q.dpr, Math.sqrt(q.out / a)), s = Math.min(S, Math.sqrt(q.px / a) * W.scale), R2 = Math.round; REN.setPixelRatio(1); const c = REN.domElement, W2 = R2(w * S), H2 = R2(h * S); if (c.width !== W2 || c.height !== H2) REN.setSize(W2, H2, false); POST.size(R2(w * s), R2(h * s), W2, H2); W.cam.aspect = w / h; W.cam.updateProjectionMatrix(); W.dust.material.uniforms.uH.value = h * s; }
addEventListener('resize', () => sizeAll());

let RACE = null, FOOT = null, BUMP = null; import('./bump.js').then(m => { BUMP = m; }); let TOWNHERE = false;
async function start(place, id) {
  const show = place === 'show', race = place === 'race', lost = () => { if (W && W.show && !show && !start.busy) stop(); if (!W && !start.busy) return false; if (!show && start.busy) start.next = [place, id]; return true; }; if (start.busy) { start.next = show ? start.next : [place, id]; return; } if (W && W.show && !show) stop(); if (W) return; start.next = null; const cid = show ? id : save.car; if (race && !RACE) RACE = await import('./track.js'); if (!race && !show && !FOOT) FOOT = await import('./foot.js'); if (show && !SHOW) SHOW = await import('./showroom.js'); if (lost()) return; const town = place === 'town' ? await import('./town.js') : null, kind = carDef(cid).kind || 'gt'; if (!VEH) VEH = await import('./vehicles.js'); if (race) for (const k of ['rapina', 'solaris', 'corvanta', 'nightfang']) await VEH.prep(k); if (lost()) return; start.busy = true; const night = race ? (save.settings.time[id] || 'night') === 'night' : !show && !town && (save.settings.time.city || 'day') === 'night'; TRK = race; if (!show) { showScreen('race'); loading(0.03); }
  try {
    const q = pickQuality(); if (POST && QUAL !== q) { for (const k in cache) delete cache[k]; POST = null; } QUAL = q; NIGHT = night; TOWNHERE = !!town; const r = renderer2(); renderer.setPixelRatio(1); renderer.setSize(2, 2, false); if (!POST) POST = new Post(r, q);
    let done = 0; const jobs = [tex('asphalt_c.webp', 1), tex('asphalt_n.webp'), show ? null : tex('paver_c.webp', 1), show ? null : tex('paver_n.webp'), show ? null : tex('grass_c.webp', 1), show ? null : tex('grass_n.webp'), tex('noise.webp'), tex('stone_c.webp', 1), tex('stone_n.webp'), tex('Tireside_C.webp', 1), tex('Tireside_N.webp'), tex('Tiretread_N.webp'), tex('sky-day.jpg'), loadSportsCar(q.car), show ? null : once('people' + q.name, () => loadPeople(q === Q.high ? 11 : 7)), show ? null : once('fleet', () => GL.loadAsync(A + 'traffic.glb').then(g => { g.scene.updateMatrixWorld(true); return g.scene; })), show ? [] : Promise.all(['sedan', 'hatch', 'suv', 'van'].map(k => tex('car-' + k + '.webp', false, false)))].map(p => Promise.resolve(p).then(v => { if (!show) loading(0.05 + 0.75 * ++done / 17); return v; }));
    const [ac, an, pc, pn, gc, gn, nz, sc, sn, tyreC, tyreN, treadN, sky, car, people, fleet, mk] = await Promise.all(jobs); if (town) await town.prep(); await VEH.prep(kind); sky.generateMipmaps = false; sky.minFilter = THREE.LinearFilter; sky.wrapT = THREE.ClampToEdgeWrapping; nz.colorSpace = THREE.NoColorSpace;
    G.uNoise.value = nz; G.uStoneC.value = sc; G.uStoneN.value = sn;build(show ? { buildTown: (n, t) => SHOW.buildShow(t) } : race ? { buildTown: (n, t) => RACE.buildTrack(trackData(id), n, t) } : town, night, { ac, an, pc, pn, gc, gn, tyreC, tyreN, treadN, sky, car, people, fleet, masks: { sedan: mk[0], hatch: mk[1], suv: mk[2], van: mk[3] } }, cid); if (!show) loading(0.9); await new Promise(f => setTimeout(f, 30));
   setRung(rung, false); prime(); if (!show) { await screenBeat(); loading(1); } renderer.domElement.style.visibility = 'hidden'; REN.domElement.style.display = 'block'; if (show) { start.busy = false; if (start.next) { const n = start.next; stop(); start(...n); } else if (document.querySelector('#s-race').classList.contains('on')) stop(); else if (WANT) show_(WANT); return; } $('#hCount').textContent = ''; document.querySelector('#s-race').classList.toggle('inrace', race); if (race) { W.tid = id; startRaceCore(id); grid(); } else { FOOT.setup(W, { prep: k => VEH.prep(k), vehicle: (d, c) => { const o = vehicle(d, paintOf(d.id), c.t, c.night); for (const k in o.M) { const m = o.M[k]; if (m.isMeshStandardMaterial) { m.envMap = c.carEnv; m.needsUpdate = true; } } return o; }, hit: (a, t) => hitCar(a, t), fire: c => flames(c) }); banner(town ? 'WELCOME TO IRINJALAKUDA! Keep left.' : 'CITY DRIVE. Drive anywhere!', 2800); } if (!race) startEngine();
  } catch (e) { note('L', e); W = null; loading(1); start.busy = false; REAL.broken = true; resize(); if (race) startRace(id); else if (!show) startCity(); return; }
  start.busy = false; if (!document.querySelector('#s-race').classList.contains('on')) stop();
}
function loading(f) { const el = $('#loadBar'); if (!el) return; el.style.display = f >= 1 ? 'none' : 'flex'; el.querySelector('i').style.width = Math.round(f * 100) + '%'; }

function build(town, night, t, cid = save.car) {
  const st = town ? town.buildTown(night, t) : dubai(buildStreet(night, t)), S = st.S, q = QUAL, A0 = st.area; G.uNight.value = night ? 1 : 0; const el = night ? 0.72 : A0.el * Math.PI / 180, az = night ? 2.4 : (Number(new URLSearchParams(location.search).get('az')) || A0.az) * Math.PI / 180; const dir = V3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)); G.uSunDir.value.copy(dir);
  if (night) { G.uFogCol.value.setRGB(0.040, 0.036, 0.044); G.uFogSun.value.setRGB(0.01, 0.012, 0.016); G.uFogD.value = 0.0021; G.uLampI.value = 170; } else { G.uFogCol.value.setRGB(0.60, 0.72, 0.84); G.uFogSun.value.setRGB(0.40, 0.28, 0.14); G.uFogD.value = 0.0009; G.uLampI.value = 0; } if (A0.sky) A0.sky(G, night);
  const sc = night ? new THREE.Color(0.16, 0.20, 0.30) : new THREE.Color(1.0, 0.80, 0.58), si = night ? 1 : 5.4; if (A0.sun) { sc.copy(A0.sun[0]); } const si2 = A0.sun ? A0.sun[1] : si, sun = new THREE.DirectionalLight(sc, si2), sun2 = new THREE.DirectionalLight(0xffffff, 0.0001); G.uSunCol.value.copy(sc).multiplyScalar(si2);
  const R_ = q.shadowR, cam = sun.shadow.camera; cam.left = cam.bottom = -R_; cam.right = cam.top = R_; cam.near = 1; cam.far = 700; sun.castShadow = true; sun.shadow.mapSize.set(q.near, q.near); sun.shadow.bias = -0.00035; sun.shadow.normalBias = 0.10; sun.shadow.radius = 1.7 / (R_ * 2);
  const c2 = sun2.shadow.camera; c2.left = c2.bottom = -A0.farR; c2.right = c2.top = A0.farR; c2.near = 1; c2.far = 1500; sun2.castShadow = true; sun2.shadow.mapSize.set(q.far, q.far); sun2.shadow.bias = -0.0012; sun2.shadow.normalBias = 0.5; sun2.position.set(A0.far[0], 0, A0.far[1]).addScaledVector(dir, 750); sun2.target.position.set(A0.far[0], 0, A0.far[1]); S.add(sun, sun.target, sun2, sun2.target);
  const dome = skyDome(t.sky, night), rot = az - 62 * Math.PI / 180; dome.material.uniforms.uRot.value = rot; S.add(dome); const pm = new THREE.PMREMGenerator(REN); { const s = new THREE.Scene(), d = skyDome(t.sky, night); d.material.uniforms.uSunV = { value: 0 }; d.material.uniforms.uRot.value = rot; d.material.vertexShader = d.material.vertexShader.replace('gl_Position = p.xyww', 'gl_Position = projectionMatrix * modelViewMatrix * vec4( position * 5.0, 1.0 )'); d.renderOrder = 0;
    const gr = new THREE.Mesh(new THREE.CircleGeometry(20, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: night ? new THREE.Color(0.035, 0.028, 0.022) : new THREE.Color(0.30, 0.27, 0.24) })); gr.position.y = -0.4; s.add(d, gr); S.environment = pm.fromScene(s, 0, 0.1, 50).texture; S.environmentIntensity = A0.env || (night ? 0.9 : 1.05); }
  const dust = dustCloud(q.dust, night), smoke = new Smoke(q === Q.high ? 140 : 60); smoke.o.material.uniforms.uL.value.setRGB(...(night ? [0.10, 0.09, 0.085] : [0.75, 0.74, 0.72])); S.add(dust, smoke.o);
  const def = carDef(cid), pt = paintOf(cid), sp = vehicle(def, pt, t, night); SHOW_ID = cid + JSON.stringify(pt); S.add(sp.g); const beam = [];
  if (night) { const hl = new THREE.SpotLight(0xfff0d8, st.track ? 480 : 900, 85, 0.50, 0.75, 1.9); hl.position.set(0, 0.75, 2.2); hl.target.position.set(0, -0.6, 22); sp.g.add(hl, hl.target); beam.push(hl, hl.target); const cg = new THREE.CylinderGeometry(0.10, 2.1, 11, 20, 1, true); cg.rotateX(-Math.PI / 2 - 0.02); cg.translate(0, -0.1, 5.6); for (const s of sp.lamps || [-0.75, 0.75]) { const c = new THREE.Mesh(cg, coneMat([0.05, 0.048, 0.042], '2.6')); c.position.set(s, sp.kind === 'bike' ? 0.85 : 0.62, sp.lampZ || 2.2); sp.g.add(c); beam.push(c); }
    const lc = st.cones || [], cone = new THREE.CylinderGeometry(0.25, 4.6, 8.3, 20, 1, true).translate(0, -4.15, 0); if (!st.cones) for (let k = 0; k <= K; k++) for (let n = 0; n < K * 3; n++) for (const s of [-1, 1]) { const v = (n + 0.5) * P / 3; lc.push({ p: [v, 8.7, k * P + s * 7.2] }, { p: [k * P + s * 7.2, 8.7, v] }); } inst(S, cone, coneMat([0.055, 0.041, 0.025], '1.6'), lc, { cast: false, receive: false }); }
  G.uGlow.value.set(pt.accent).multiplyScalar(night ? 0.5 : 0.0);
  W = { ...st, beam, left: [], garage: [], still: [], S, sun, sun2, dome, dust, smoke, sp, night, t, pm, def, colliders: st.colliders, scale: 1, time: 0, cam: new THREE.PerspectiveCamera(58, VIEW.w / VIEW.h, 0.25, 2600), rcam: new THREE.PerspectiveCamera(), camP: V3(), look: V3(), car: { def, x: A0.start[0], z: A0.start[1], h: A0.start[2], v: 0, nitro: 1, crashT: 0, lastInt: '', steer: 0, roll: 0, pitch: 0, spin: 0 }, traffic: [], people: [], walkT: 0, police: [], chase: null, crowd: new Crowd(S, t.people || [], 60), ft: [], slow: 0, frame: 0, bulbC: [] };
  W.cam.position.set(A0.start[0], 2.6, A0.start[1] - 8); W.fleet = t.fleet ? new Fleet(S, t.fleet, t.masks, 24) : null; W.env = S.environment; flames(W); A0.populate(W);
}
// the picture of the street that the car reflects: cleaned before it is softened, then checked once more; if a phone still spoils it, the car reflects the sky
function cleanCube(r, src, n) {
  const out = new THREE.WebGLCubeRenderTarget(n, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cam = new THREE.Camera(), sc = new THREE.Scene(), m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: src.texture }, f: { value: 0 } }, vertexShader: 'varying vec2 v; void main() { v = position.xy; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: OKC + 'varying vec2 v; uniform samplerCube t; uniform int f; void main() { vec3 d = f == 0 ? vec3( 1.0, - v.y, - v.x ) : f == 1 ? vec3( - 1.0, - v.y, v.x ) : f == 2 ? vec3( v.x, 1.0, v.y ) : f == 3 ? vec3( v.x, - 1.0, - v.y ) : f == 4 ? vec3( v.x, - v.y, 1.0 ) : vec3( - v.x, - v.y, - 1.0 ); gl_FragColor = vec4( min( okc( textureLod( t, d, 0.0 ).rgb ), vec3( 90.0 ) ), 1.0 ); }' }), q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; sc.add(q);
  const gm = out.texture.generateMipmaps; for (let f = 0; f < 6; f++) { m.uniforms.f.value = f; out.texture.generateMipmaps = f === 5 ? gm : false; r.setRenderTarget(out, f); r.render(sc, cam); } r.setRenderTarget(null); m.dispose(); q.geometry.dispose(); return out;
}
function goodEnv(r, t) { // true when no dot is broken and nothing is far too bright
  const w = 96, h = 128, rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false }), m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: t } }, vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }', fragmentShader: 'uniform sampler2D t; void main() { ivec2 k = textureSize( t, 0 ) / ivec2( 96, 128 ), o = ivec2( gl_FragCoord.xy ) * k; float b = 0.0, s = 0.0; for ( int y = 0; y < k.y; y ++ ) for ( int x = 0; x < k.x; x ++ ) { vec3 c = texelFetch( t, o + ivec2( x, y ), 0 ).rgb; if ( any( equal( floatBitsToUint( c ) & uvec3( 0x7f800000u ), uvec3( 0x7f800000u ) ) ) ) b = 1.0; else s += min( dot( c, vec3( 0.33 ) ), 50.0 ); } gl_FragColor = vec4( b, clamp( s / float( k.x * k.y ) / 8.0, 0.0, 1.0 ), 0.0, 1.0 ); }' }), q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m), sc = new THREE.Scene(), a = new Uint8Array(w * h * 4); q.frustumCulled = false; sc.add(q);
  let ok = true; try { r.setRenderTarget(rt); r.render(sc, new THREE.Camera()); r.readRenderTargetPixels(rt, 0, 0, w, h, a); let bad = 0, sum = 0; for (let i = 0; i < a.length; i += 4) { bad += a[i] > 100 ? 1 : 0; sum += a[i + 1]; } ok = bad === 0 && sum / (w * h) / 255 * 8 < 3; } catch (e) { console.warn(e); } r.setRenderTarget(null); rt.dispose(); m.dispose(); q.geometry.dispose(); return ok;
}
// draw the fixed parts once: the far shadow map, and what the car sees around it for its paint
function prime() {
  const r = REN, S = W.S, hide = [W.sp.g, W.dust, W.smoke.o]; W.lods.forEach(l => { l.update(V3(W.area.start[0], 0, W.area.start[1]), Math.sin(W.area.start[2]), Math.cos(W.area.start[2])); }); W.sun2.shadow.autoUpdate = false; W.sun2.shadow.needsUpdate = true; focusSun(); hide.forEach(o => o.visible = false);
  G.uReflOn.value = 0; if (W.green) W.green.bake(r, W); const pm = new THREE.PMREMGenerator(r); const s0 = S.position.clone(); W.dome.scale.setScalar(1); S.position.copy(s0); S.updateMatrixWorld(true);
  r.setRenderTarget(null); const crt = new THREE.WebGLCubeRenderTarget(QUAL === Q.high ? 256 : 128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cc = new THREE.CubeCamera(0.3, 1500, crt); cc.position.set(W.area.start[0], 1.1, W.area.start[1]); S.add(cc); cc.update(r, S); S.remove(cc); r.getContext().finish(); const cl = cleanCube(r, crt, crt.width); crt.dispose(); let e = pm.fromCubemap(cl.texture).texture; cl.dispose(); REAL.envOk = goodEnv(r, e); if (!REAL.envOk) { e.dispose(); e = W.env; } for (const k in W.sp.M) { const m = W.sp.M[k]; if (m.isMeshStandardMaterial) { m.envMap = e; m.envMapIntensity = (m.envMapIntensity || 1) * 1.0; m.needsUpdate = true; } } W.carEnv = e; if (W.show) { S.environment = e; S.environmentIntensity = 1.1; }
  hide.forEach(o => o.visible = true); G.uReflOn.value = 1;
}
const vehicle = (def, pt, t, night) => def.kind === 'bike' ? VEH.bike(t.car, pt, t, night) : def.kind === 'family' ? VEH.sedan(t.car, pt, t, night, def.kind) : def.kind ? VEH.racer(t.car, pt, t, night, def.kind) : sportsCar(t.car, pt, t, night, QUAL === Q.high);
// the garage: show this car or bike, in the colours picked for it
async function show_(id) { if (REAL.broken) return; if (!W || !W.show) { if (start.busy) { WANT = id; return; } if (W) return; await start('show', id); return; } const key = id + JSON.stringify(paintOf(id)); WANT = id; if (key === SHOW_ID) return; const def = carDef(id); await VEH.prep(def.kind || 'gt'); if (!W || !W.show || WANT !== id) return; SHOW_ID = id + JSON.stringify(paintOf(id));
  const c = W, old = c.sp; c.S.remove(old.g); c.def = c.car.def = def; c.sp = vehicle(def, paintOf(id), c.t, false); c.S.add(c.sp.g); for (const k in c.sp.M) { const m = c.sp.M[k]; if (m.isMeshStandardMaterial) { m.envMap = c.carEnv; m.needsUpdate = true; } } if (POST) POST.first = true; }
function stop() { if (!W) return; stopSiren(); if (FOOT) FOOT.close(); if (W.green && W.green.rt) W.green.rt.dispose(); const S = W.S; S.traverse(o => { if (o.isInstancedMesh) o.dispose(); if (o.geometry && !o.userData.keep) o.geometry.dispose(); if (o.isLight && o.shadow && o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; } }); W = null; REN.domElement.style.display = 'none'; renderer.domElement.style.visibility = ''; }

/* What each place must answer: where to start, what is solid, where the roads are, and how traffic and people move. */
function dubai(st) {
  st.area = { start: [P - 3.5, P * 0.5, 0], lim: [-2, L + 2, -2, L + 2], far: [L / 2, L / 2], farR: 560, az: 73, el: 30, groundY,
    kerb: [-2.6, -2.7], right: false, dims: FLEET, hit(nx, nz, r = 2.2) { let hit = false; for (const b of st.colliders) { const qx = clamp(nx, b.x0, b.x1), qz = clamp(nz, b.z0, b.z1), dx = nx - qx, dz = nz - qz, d2 = dx * dx + dz * dz; if (d2 < r * r) { hit = true; const d = Math.sqrt(d2) || 0.001, k = r - d; nx += dx / d * k; nz += dz / d * k; } } return [nx, nz, hit]; },
    onRoad(x, z) { const on = v => Math.abs(v - Math.round(v / P) * P) < RW / 2; return on(x) || on(z); },
    rules(c, car) {
  const ix = Math.round(car.x / P), jz = Math.round(car.z / P); if (Math.abs(car.x - ix * P) < RW / 2 && Math.abs(car.z - jz * P) < RW / 2) { const key = ix + ',' + jz; if (car.lastInt !== key) { car.lastInt = key; const mx = Math.abs(Math.sin(car.h)) > Math.abs(Math.cos(car.h)), ph = lightPhase(ix, jz, c.time); if (Math.abs(car.v) > 3 && POLICE && ((mx && ph === 'Z') || (!mx && ph === 'X'))) { banner('RED LIGHT!', 1500); chase(); } } } else car.lastInt = '';
    },
    populate() { traffic(); for (let i = 0; i < QUAL.people; i++) walker(true); }, traffic: dt => moveTraffic(dt),
    people(dt, c) {
  for (const w of c.people) { w.s += w.dir * w.sp * dt; w.phase = (w.phase + w.sp * dt / w.stride) % 1; if (w.s > L + 10) w.s = -10; if (w.s < -10) w.s = L + 10; const X = w.ax === 'X'; w.x = X ? w.s : w.line; w.z = X ? w.line : w.s; w.y = groundY(w.x, w.z); w.ry = X ? (w.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (w.dir > 0 ? 0 : Math.PI); }
    } };
  return st;
}
function traffic() { const types = ['sedan', 'sedan', 'suv', 'hatch', 'sedan', 'van', 'suv', 'hatch']; for (let n = 0; n < QUAL.traffic; n++) { const type = types[n % types.length], lane = Math.random() < 0.5 ? -3.5 : 3.5, axis = n % 2 ? 'X' : 'Z', taxi = n % 5 === 0; const d = FLEET[taxi ? 'sedan' : type]; W.traffic.push({ type: taxi ? 'sedan' : type, kind: taxi ? 1 : 0, color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)], d, x: 0, z: 0, h: 0, spin: 0, axis, line: (n < 6 ? 1 : 1 + Math.floor(Math.random() * (K - 1))) * P + lane, s: axis === 'Z' && n < 6 ? P * 0.5 + 34 + n * 27 : Math.random() * L, dir: axis === 'Z' ? (lane < 0 ? 1 : -1) : (lane < 0 ? -1 : 1), v: 8, cruise: 10 + Math.random() * 7, stop: 0 }); } }
function walker(first) { const r = Math.random(), kinds = W.crowd.kinds, kindI = Math.floor(Math.random() * kinds.length), k = kinds[kindI], ax = Math.random() < 0.5 ? 'X' : 'Z'; const near = first && Math.random() < 0.55; W.people.push({ kindI, ax: near ? 'Z' : ax, line: (near ? 1 : Math.floor(Math.random() * (K + 1))) * P + (r < 0.5 ? -1 : 1) * (8.1 + Math.random() * 3.6 + (Math.random() < 0.4 ? 1.4 : 0)), s: near ? 40 + Math.random() * 110 : Math.random() * L, dir: Math.random() < 0.5 ? 1 : -1, sp: k.sp * (0.88 + Math.random() * 0.2), stride: k.stride, phase: Math.random(), sc: 0.95 + Math.random() * 0.1, x: 0, y: 0.14, z: 0, ry: 0 }); }

function focusSun() { const c = W.car.foot ? { x: W.car.x, z: W.car.z, h: W.car.yawC } : W.car, f = QUAL.shadowR * 0.62, x = c.x + Math.sin(c.h) * f, z = c.z + Math.cos(c.h) * f, s = W.sun; const tx = QUAL.shadowR * 2 / QUAL.near; const d = G.uSunDir.value, u = V3(0, 1, 0).cross(d).normalize(), v = d.clone().cross(u); const p = V3(x, 0, z), a = Math.round(p.dot(u) / tx) * tx, b = Math.round(p.dot(v) / tx) * tx; p.addScaledVector(u, a - p.dot(u)).addScaledVector(v, b - p.dot(v)); s.position.copy(p).addScaledVector(d, 420); s.target.position.copy(p); s.updateMatrixWorld(); s.target.updateMatrixWorld();
  const A = W.area; if (A.follow && Math.hypot(c.x - A.far[0], c.z - A.far[1]) > A.follow) { A.far = [c.x, c.z]; const t = W.sun2; t.position.set(c.x, 0, c.z).addScaledVector(d, 750); t.target.position.set(c.x, 0, c.z); t.updateMatrixWorld(); t.target.updateMatrixWorld(); t.shadow.needsUpdate = true; } }

let bad = 0, VEH = null, SHOW = null, SHOW_ID = '', WANT = '';
const SHOW_FPS = /claude/.test(location.hostname); // speed readout on the private preview page only
/* One bad frame must not stop the game: it is skipped, noted, and the next one is drawn. Codes: D = while driving, P = while drawing, G = the phone took the graphics away, F = no new pictures. */
let lastDraw = 0, lostN = 0; const codes = [];
function note(k, e) { const m = k + (e ? ': ' + String(e.message || e).slice(0, 70) : ''); if (codes[codes.length - 1] !== m) { codes.push(m); if (codes.length > 6) codes.shift(); console.error(k, e || ''); } REAL.code = k + '-r' + rung + (POST ? '-' + POST.w + 'x' + POST.h : '') + (W && W.ms ? '-' + Math.round(W.ms) + 'ms' : ''); REAL.codes = codes; try { localStorage.setItem('redline.code', JSON.stringify({ c: REAL.code, m, t: new Date().toISOString() })); } catch (_) {} return m; }
function trouble(text, m, again) { let o = document.getElementById('trouble'); if (!o) { o = document.createElement('div'); o.id = 'trouble'; o.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:99;max-width:86vw;padding:18px 22px;border-radius:16px;background:#0b0f1aee;border:2px solid #2de2ff;color:#fff;font:600 16px/1.4 system-ui,sans-serif;text-align:center'; (document.getElementById('stage') || document.body).appendChild(o); } o.textContent = ''; const a = document.createElement('div'), b = document.createElement('div'); a.textContent = text; b.textContent = 'Code ' + REAL.code + ' ' + m; b.style.cssText = 'font-size:12px;opacity:.75;margin-top:8px;word-break:break-word'; o.append(a, b); if (again) { const k = document.createElement('button'); k.textContent = 'TRY AGAIN'; k.style.cssText = 'margin-top:14px;padding:12px 22px;border:0;border-radius:12px;background:#ff3d6e;color:#fff;font:800 16px system-ui,sans-serif'; k.onclick = () => { persist(); location.reload(); }; o.append(k); } o.style.display = 'block'; clearTimeout(o.t); if (!again) o.t = setTimeout(() => { o.style.display = 'none'; }, 6000); }
function frame(dt) { if (!W || start.busy) return; if (W.show && dt > 0) { W.acc = (W.acc || 0) + dt; W.odd = !W.odd; if (W.odd) return; dt = Math.min(0.08, W.acc); W.acc = 0; }
  let k = 'D', ok = true; try { if (dt > 0) step(dt); } catch (e) { ok = false; const m = note(k, e); if (++bad === 3) trouble('Something went wrong in the game. Please send a picture of this.', m); } if (!W) return;
  k = 'P'; try { draw(dt); lastDraw = performance.now(); if (ok) bad = 0; } catch (e) { const m = note(k, e); if (++bad === 3) trouble('Something went wrong in the game. Please send a picture of this.', m); if (bad > 240) { stopEngine(); trouble('The picture stopped. Your money and cars are saved.', m, true); try { stop(); } catch (_) { W = null; } } } }
/* The phone took the graphics away, usually because its memory was full. Build the same place again with a lighter picture, and go on from the same spot. */
async function lost3d() { const c = W, race = document.querySelector('#s-race').classList.contains('on'), now = performance.now(); note('G'); lostN = now - (lost3d.t || -1e9) < 60e3 ? lostN + 1 : 1; lost3d.t = now; stopEngine(); stopSiren();
  const old = REN, at = c && !c.show && !c.track ? [c.car.x, c.car.z, c.car.h] : null, place = c && !c.show ? c.track ? 'race' : TOWNHERE ? 'town' : '' : null, tid = c && c.tid; rung = clamp(rung + 2, 0, LADDER.length - 2); try { localStorage.setItem(KEY_P, JSON.stringify({ n: rung, t: Date.now() })); } catch (e) {}
  if (lostN > 2) { trouble('The phone ran out of memory for the picture. Your money and cars are saved.', 'G', true); try { stop(); } catch (e) { W = null; } return; }
  if (race) trouble('One moment, the picture is coming back…', 'G'); while (start.busy) await new Promise(y => setTimeout(y, 100)); try { stop(); } catch (e) { W = null; } REN = null; POST = null; if (old) { old.domElement.remove(); try { old.dispose(); } catch (e) {} } for (const k in cache) delete cache[k];
  await new Promise(y => setTimeout(y, 700)); if (!race || place === null) { if (WANT) show_(WANT); return; } await start(place, tid); if (W && at) { [W.car.x, W.car.z, W.car.h] = at; W.car.v = 0; W.frame = 0; if (POST) POST.first = true; } }
/* If no new picture comes while the game is on, the sound stops too, and this keeps asking for one. */
setInterval(() => { if (REAL.fixed || !W || W.show || start.busy || document.hidden || REAL.broken) return; const now = performance.now(), gap = now - Math.max(lastDraw, W.t0_ || (W.t0_ = now)); if (gap > 1200) { if (ENG && ENG.hush) ENG.hush(); note('F'); if (gap > 5000 && !W.told) { W.told = 1; trouble('The picture stopped. Please send a picture of this.', 'F', true); } frame(.016); } }, 400);
// if this device cannot draw the new street, carry on in the old one
function giveUp(e) { if (REAL.broken) return; note('X', e); REAL.broken = true; const on = document.querySelector('#s-race').classList.contains('on'), tid = W && W.tid; try { stop(); } catch (_) { W = null; } resize(); renderer.domElement.style.visibility = ''; if (REN) REN.domElement.style.display = 'none'; if (on) { stopEngine(); if (tid) startRace(tid); else startCity(); } }
function step(dt) {
  if (W.show) { const c = W; c.time += dt; G.uTime.value = c.time; c.car.h += dt * 0.32; c.view = SHOW.showView(c.sp.close || 1); return; } if (W.track) { raceStep(dt); return; } if (W.car.foot) { footStep(dt); return; }
  const c = W, car = c.car, def = car.def; c.time += dt; G.uTime.value = c.time; readInput(); const boost = INP.nitro && car.nitro > 0.01 && INP.gas, vmax = (def.top / 3.6) * (boost ? 1.2 : 1), v0 = car.v;
  if (INP.gas) car.v += Math.max(0, (4 + def.accel * 0.9) * (1 - car.v / vmax) * (boost ? 1.4 : 1)) * dt;
  if (INP.brake) { if (car.v > 0.5) car.v = Math.max(0, car.v - (12 + def.brake * 2) * dt); else if (!BTN.stop && !(INP.hold && !INP.rev)) car.v = Math.max(car.v - (INP.rev ? 7 : 5) * dt, -11); else car.v = Math.min(0, car.v + 16 * dt); }
  const drag = (0.03 * Math.abs(car.v) + 0.35) * dt; if (car.v > 0) car.v = Math.max(0, car.v - drag); else if (car.v < 0 && !INP.brake) car.v = Math.min(0, car.v + drag); car.v = clamp(car.v, -12, vmax * 1.25); car.nitro = boost ? Math.max(0, car.nitro - dt * 0.22) : Math.min(1, car.nitro + dt * 0.05);
  car.steer += (INP.steer - car.steer) * (1 - Math.exp(-dt * 9)); if (Math.abs(car.v) > 1) car.h -= INP.steer * (def.kind === 'bike' ? 0.72 : 1) * (1.4 + def.grip * 0.1) * Math.min(1, Math.abs(car.v) / 12) * Math.sign(car.v) * dt;
  let nx = car.x + Math.sin(car.h) * car.v * dt, nz = car.z + Math.cos(car.h) * car.v * dt, hit = false;
  const nx0 = nx, nz0 = nz; [nx, nz, hit] = c.area.hit(nx, nz);
  if (hit) { if (BUMP) BUMP.wall(car, nx0, nz0, nx, nz, dt); else car.v *= .4; } car.crashT -= dt; const lm = c.area.lim, cx = clamp(nx, lm[0], lm[1]), cz = clamp(nz, lm[2], lm[3]); if (cx !== nx || cz !== nz) car.v *= 0.2; car.x = cx; car.z = cz;
  if (!c.area.onRoad(car.x, car.z)) car.v *= Math.pow(0.97, dt * 60);
  c.area.rules(c, car);
  const acc = (car.v - v0) / dt; car.pitch += (clamp(acc * -0.0035, -0.03, 0.045) - car.pitch) * (1 - Math.exp(-dt * 6)); const bk = c.sp.kind === 'bike'; car.roll += ((bk ? clamp(car.steer * Math.min(1, Math.abs(car.v) / 15) * 0.62, -0.72, 0.72) : clamp(-car.steer * Math.min(1, Math.abs(car.v) / 22) * 0.04, -0.045, 0.045)) - car.roll) * (1 - Math.exp(-dt * (bk ? 4.5 : 6))); car.spin += car.v * dt / (c.sp.r || 0.385);
  // smoke, spray and exhaust
  const sx = Math.sin(car.h), cz_ = Math.cos(car.h), back = c.sp.axle || 1.55, ty = c.sp.tyres === undefined ? 0.95 : c.sp.tyres, ex = c.sp.exhaust || [0.35, 0.32, 2.05], sm = c.smoke; const slip = (INP.gas && car.v < 9 && car.v > 0.1) || (INP.brake && car.v > 9) || (Math.abs(INP.steer) > 0.5 && car.v > 17); if (slip && Math.random() < dt * 55) for (const s of ty ? [-ty, ty] : [0]) sm.emit(car.x - sx * back + cz_ * s, 0.18, car.z - cz_ * back - sx * s, sx * car.v * 0.15 + (Math.random() - .5), 0.5 + Math.random() * 0.5, cz_ * car.v * 0.15 + (Math.random() - .5), 0.55, 0.22); if (car.v > 13 && Math.random() < dt * 34) { const s = Math.random() < .5 ? -ty : ty; sm.emit(car.x - sx * 1.9 + cz_ * s, 0.2, car.z - cz_ * 1.9 - sx * s, sx * car.v * 0.35, 0.9, cz_ * car.v * 0.35, 0.4, 0.09); } if (car.v < 4 && Math.random() < dt * 9) sm.emit(car.x - sx * ex[2] + cz_ * ex[0], ex[1], car.z - cz_ * ex[2] - sx * ex[0], -sx * 0.7, 0.25, -cz_ * 0.7, 0.16, 0.13); sm.step(dt);
  c.area.traffic(dt, c); if (BUMP) BUMP.cars(c, dt);
  folk(c, dt);
  if (FOOT && c.hero) FOOT.drive(c, dt); if (car.foot) return; police(dt); engineSpeed(Math.abs(car.v), INP.gas, !INP.brake && car.v < 9 && INP.gas && car.v > .1 && Math.abs(car.v) < def.top / 40 ? .3 : INP.brake && car.v > 9 ? .5 : Math.abs(INP.steer) > .5 && car.v > 20 ? .4 : 0, boost); if (SND.ready) SND.around(c.traffic, car.x, car.z, car.h, dt);
  $('#hSpeed').textContent = Math.round(Math.abs(car.v) * 3.6); $('#hPos').textContent = car.v < -0.5 ? 'REVERSE' : TOWNHERE ? 'IRINJALAKUDA' : 'DUBAI'; $('#hLap').textContent = 'FREE DRIVE'; $('#hTime').textContent = SHOW_FPS && c.ms ? Math.round(1000 / c.ms) + ' FPS' : ''; $('#hNitro').style.width = (car.nitro * 100) + '%';
}
/* the race itself runs in index.html; here every car is put where the race says it is */
const slopeOf = p => { const T = R.T, i = ((Math.floor(p) % T.N) + T.N) % T.N; return -Math.atan((T.elev[(i + 2) % T.N] - T.elev[(i - 1 + T.N) % T.N]) / (3 * T.ds)); };
function follow(v, o, dt) { const m = o.mesh; v.x = m.position.x; v.y = m.position.y; v.z = m.position.z; const s = slopeOf(o.prog), side = ((o.off - (v.off ?? o.off)) / Math.max(dt, .001)); v.off = o.off; v.sv = (v.sv || 0) + (side - (v.sv || 0)) * Math.min(1, dt * 6); v.h = m.rotation.y - Math.atan2(v.sv, Math.max(12, o.v)) * .8; v.slope = (v.slope || 0) + (s - (v.slope || 0)) * Math.min(1, dt * 12); v.brake = o.v < (v.v || 0) - 6 * dt; v.v = o.v; v.spin = (v.spin || 0) + o.v * dt / (v.r || .36); return v; }
function grid() { // cars at the start line
  const c = W; c.rivals = R.cars.filter(o => !o.isPlayer).map(o => { const sp = vehicle(o.def, { body: o.def.color, wheel: '#cfd6e0', accent: o.accent }, c.t, c.night); for (const k in sp.M) { const m = sp.M[k]; if (m.isMeshStandardMaterial) { m.envMap = c.carEnv; m.needsUpdate = true; } } c.S.add(sp.g); return { o, sp, r: sp.r || .385, roll: 0 }; }); c.onc = []; if (R.T.def.median) { const ty = ['sedan', 'suv', 'hatch', 'sedan', 'van', 'suv']; for (let i = 0; i < (QUAL === Q.high ? 11 : 7); i++) { const type = i % 4 === 1 ? 'sedan' : ty[i % 6]; c.onc.push({ type, kind: i % 4 === 1 ? 1 : 0, color: CAR_COLORS[i * 5 % CAR_COLORS.length], d: FLEET[type], s: (i + .3) * c.Lp.len / 11, o: -[3.1, 6.1, 9.2][i % 3], v: 17 + i % 4 * 2, spin: 0, r: FLEET[type].r }); } } raceStep(0); }
const RT = { Sports: 'hatch', Sedan: 'sedan', Taxi: 'sedan', Van: 'van', Pickup: 'suv', Hatchback: 'hatch', SUV: 'suv', Ambulance: 'van', Bus: 'van', Truck: 'van', Firetruck: 'suv', Limousine: 'sedan' };
function footStep(dt) { const c = W, car = c.car; c.time += dt; G.uTime.value = c.time; readInput(); INP.gas = INP.brake = INP.nitro = false; INP.steer = 0; FOOT.walk(c, dt); if (car.foot && SND.ready) SND.around(c.traffic, car.x, car.z, car.yawC, dt); c.smoke.step(dt); c.area.traffic(dt, c); if (BUMP) { BUMP.slide(c, c.traffic.concat(c.left, c.garage, c.area.parked || []), dt); if (c.bits) c.bits.step(dt); } folk(c, dt); police(dt); if (c.car.foot) $('#hTime').textContent = SHOW_FPS && c.ms ? Math.round(1000 / c.ms) + ' FPS' : ''; void car; }
function raceStep(dt) {
  const c = W, car = c.car, v0 = car.v; c.time += dt; G.uTime.value = c.time; if (!R) return; if (dt) updateRace(dt); if (W !== c || !R) return;
  if (SND.ready && c.rivals) SND.around(c.rivals.map(r => Object.assign(r.snd || (r.snd = { type: 'rival' }), { x: r.o.mesh.position.x, z: r.o.mesh.position.z, v: r.o.v })), R.player.mesh.position.x, R.player.mesh.position.z, R.player.mesh.rotation.y, dt); const p = R.player, k = 1 - Math.exp(-dt * 9), acc = dt ? (p.v - v0) / dt : 0, bk = c.sp.kind === 'bike'; car.steer += ((R.phase === 'race' ? INP.steer : 0) - car.steer) * k; car.x = p.mesh.position.x; car.y = p.mesh.position.y; car.z = p.mesh.position.z; car.h = p.mesh.rotation.y; car.v = p.v; car.nitro = p.nitro; car.slope = (car.slope || 0) + (slopeOf(p.prog) - (car.slope || 0)) * Math.min(1, dt * 12 + (dt ? 0 : 1)); car.yaw = -car.steer * .13 * Math.min(1, p.v / 14); const lean = car.steer + clamp((R.T.curv[Math.floor(p.prog % R.T.N)] || 0) * p.v * p.v * -.02, -.6, .6);
  car.pitch += (clamp(acc * -.0035, -.03, .045) - car.pitch) * (1 - Math.exp(-dt * 6)); car.roll += ((bk ? clamp(lean * Math.min(1, p.v / 15) * .62, -.72, .72) : clamp(-lean * Math.min(1, p.v / 22) * .04, -.045, .045)) - car.roll) * (1 - Math.exp(-dt * (bk ? 4.5 : 6))); car.spin += p.v * dt / (c.sp.r || .385);
  if (dt && Math.abs(p.off) > R.T.def.width / 2 && p.v > 9 && Math.random() < dt * 40) kick(car, .35, .14); else if (dt && ((INP.gas && p.v < 9 && p.v > .1) || (INP.brake && p.v > 9) || (Math.abs(INP.steer) > .5 && p.v > 30)) && Math.random() < dt * 50) kick(car, .5, .2); c.smoke.step(dt);
  for (const q of c.rivals || []) { const f = follow(q, q.o, dt), g = q.sp.g; g.position.set(f.x, f.y, f.z); g.rotation.set(f.slope, f.h, 0, 'YXZ'); q.sp.wheels.forEach((w, i) => { w.rotation.x = f.spin; w.rotation.y = i < 2 ? clamp(-f.sv * .05, -.3, .3) : 0; }); q.sp.body.rotation.z = clamp(f.sv * .006, -.04, .04); if (q.sp.brake) q.sp.brake(f.brake); q.sp.M.tail.color.setRGB(...(f.brake ? [9, .12, .1] : c.night ? [3.4, .05, .05] : [1.5, .03, .03])); const d = Math.hypot(f.x - car.x, f.z - car.z); g.visible = d < 420; const cs = d < 55; if (q.cs !== cs) { q.cs = cs; g.traverse(o => { if (o.isMesh && o.material.colorWrite !== false) { if (o.userData.sh === undefined) o.userData.sh = o.castShadow; o.castShadow = cs && o.userData.sh; } }); } }
  c.traffic = (R.traffic || []).map(o => { if (!o.vis) { const type = RT[o.name] || 'sedan', taxi = o.name === 'Taxi' || o.name === 'Limousine'; o.vis = { type, kind: taxi ? 1 : 0, color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)], d: FLEET[type], r: FLEET[type].r, stop: 0 }; } return follow(o.vis, o, dt); });
  for (const o of c.onc) { o.s -= o.v * dt; const a = c.Lp.at(o.s, o.o); o.x = a.x; o.y = a.y; o.z = a.z; o.h = a.h + Math.PI; o.slope = Math.atan(a.slope); o.spin += o.v * dt / o.r; c.traffic.push(o); }
  c.police = (R.police || []).map((o, i) => { if (!o.vis) { const type = i ? 'suv' : 'sedan'; o.vis = { type, kind: 2, color: 0xffffff, d: FLEET[type], r: FLEET[type].r }; } return follow(o.vis, o, dt); }); if (c.train && dt) c.train(dt);
}
function kick(car, size, a) { const s = Math.sin(car.h), z = Math.cos(car.h), b = W.sp.axle || 1.55, w = W.sp.tyres === undefined ? .95 : W.sp.tyres; for (const q of w ? [-w, w] : [0]) W.smoke.emit(car.x - s * b + z * q, (car.y || 0) + .18, car.z - z * b - s * q, s * car.v * .2 + Math.random() - .5, .5 + Math.random() * .5, z * car.v * .2 + Math.random() - .5, size, a); }
/* nitro: blue flames at the pipes */
function flames(c) { c.burn = 0; if (c.sp.fire) { c.fire = c.sp.fire; return; } if (c.sp.kind === 'fleet' || c.sp.borrowed || c.sp.kind === 'foot') { c.fire = null; return; } const e = c.sp.exhaust || [.42, .325, 1.96], g = c.fire = c.sp.fire = new THREE.Group(), ge = new THREE.CylinderGeometry(.095, .012, 1.25, 14, 1, true).rotateX(Math.PI / 2).translate(0, 0, -.62), mk = (col, p) => { const m = coneMat(col, p); return m; }; const A = mk([.9, 1.7, 7], '0.7'), B = mk([4, 1.3, .35], '1.8'); for (const x of c.sp.kind === 'bike' ? [e[0]] : [-e[0], e[0]]) { const a = new THREE.Mesh(ge, A), b = new THREE.Mesh(ge, B); a.position.set(x, e[1], -e[2]); b.position.copy(a.position); b.scale.set(1.7, 1.7, 1.5); g.add(a, b); } g.visible = false; c.sp.g.add(g); c.burn = 0; }
function burn(c, dt) { if (!c.fire) return; const on = INP.nitro && INP.gas && c.car.nitro > .02 && !(c.track && R && R.phase !== 'race'); c.burn += ((on ? 1 : 0) - c.burn) * (dt > 0 ? 1 - Math.exp(-dt * 14) : 1); c.fire.visible = c.burn > .03; if (c.fire.visible) c.fire.children.forEach((m, i) => { m.scale.z = (i % 2 ? 1.5 : 1.0) * c.burn * (.75 + .5 * Math.random()); }); }
function moveTraffic(dt) {
  const c = W; for (const t of c.traffic) { const n0 = t.s / P, nN = t.dir > 0 ? Math.floor(n0 + 1e-6) + 1 : Math.ceil(n0 - 1e-6) - 1, dist = Math.abs(nN * P - t.s); let target = t.cruise; if (t.stop > 0) { t.stop -= dt; target = 0; } else if (nN >= 0 && nN <= K) { const ln = Math.round(t.line / P), ph = t.axis === 'X' ? lightPhase(nN, ln, c.time) !== 'X' : lightPhase(ln, nN, c.time) !== 'Z'; if (ph && dist < 17 && dist > 10) target = 0; }
    for (const o of c.traffic) if (o !== t && o.axis === t.axis && o.line === t.line && o.dir === t.dir) { const g = (o.s - t.s) * t.dir; if (g > 0 && g < 9 + t.v * 0.6) target = Math.min(target, o.v * 0.8); } { const X = t.axis === 'X', a = (X ? c.car.x : c.car.z) - t.s, b = (X ? c.car.z : c.car.x) - t.line; if (Math.abs(b) < 2.2 && a * t.dir > 0 && a * t.dir < 11) target = 0; for (const o of c.still) { const p = (X ? o.x : o.z) - t.s, q = (X ? o.z : o.x) - t.line; if (Math.abs(q) < 1.9 && p * t.dir > 0 && p * t.dir < 9) target = 0; } }
    t.v += clamp(target - t.v, -12 * dt, 4 * dt); t.s += t.dir * t.v * dt; if (t.s > L + 5) t.s = -5; if (t.s < -5) t.s = L + 5; if (t.kl || t.kh) { const k = Math.exp(-dt * Math.min(1.1, t.v * .22)); t.kl *= k; t.kh *= k; if (Math.abs(t.kl) + Math.abs(t.kh) < .004) t.kl = t.kh = 0; } const kl = t.kl || 0, kh = t.kh || 0; if (t.axis === 'X') { t.x = t.s; t.z = t.line + kl; t.h = (t.dir > 0 ? Math.PI / 2 : -Math.PI / 2) + kh; } else { t.x = t.line + kl; t.z = t.s; t.h = (t.dir > 0 ? 0 : Math.PI) + kh; } t.spin += t.v * dt / t.d.r; t.brake = target < t.v - 0.5; }
}
const folk = (c, dt) => { if (BUMP) BUMP.back(c); c.area.people(dt, c); if (BUMP) { BUMP.front(c); BUMP.aside(c, dt); } };
// not used any more: nobody is ever hurt, people hop aside
function jail() { const c = W, car = c.car; banner('JAIL! You hit someone.', 3000); beep(160, 0.6); save.money = Math.max(0, save.money - 5000); persist(); refreshMoney(); [car.x, car.z, car.h] = c.area.start; car.v = 0; c.people.forEach(w => { if (Math.hypot(w.x - car.x, w.z - car.z) < 6) w.s += 20; }); POST.first = true; endChase2(); }
function chase() { const c = W; if (!POLICE || c.chase) return; const car = c.car; c.chase = { t: 0, lost: 0 }; banner('POLICE CHASE! Drive fast and get 250 m ahead!', 3000); startSiren(); [[45, -3], [70, 3]].forEach(([b, s], n) => { const type = n ? 'suv' : 'sedan'; c.police.push({ type, kind: 2, color: 0xffffff, d: FLEET[type], spin: 0, x: car.x - Math.sin(car.h) * b + Math.cos(car.h) * s, z: car.z - Math.cos(car.h) * b - Math.sin(car.h) * s, h: car.h, v: car.v }); }); }
function police(dt) { const c = W; if (!c.chase) { $('#hChase').style.display = 'none'; return; } const car = c.car, ch = c.chase; ch.t += dt; let near = 1e9; for (const k of c.police) { const dx = car.x - k.x, dz = car.z - k.z, d = Math.hypot(dx, dz); near = Math.min(near, d); k.v += clamp(clamp(car.v + (d - 12) * 0.5, 0, 52) - k.v, -12 * dt, 14 * dt); let dh = Math.atan2(dx, dz) - k.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); k.h += clamp(dh, -2.5 * dt, 2.5 * dt); k.x = clamp(k.x + Math.sin(k.h) * k.v * dt, c.area.lim[0], c.area.lim[1]); k.z = clamp(k.z + Math.cos(k.h) * k.v * dt, c.area.lim[2], c.area.lim[3]); k.spin += k.v * dt / k.d.r; }
  $('#hChase').style.display = 'block'; $('#hChase').textContent = 'POLICE ' + Math.round(near) + ' m'; if (ch.t > 1.5 && car.v < 18 && c.police.some(k => Math.hypot(car.x - k.x, car.z - k.z) < 14)) { banner('BUSTED!', 2500); beep(180, 0.5); save.money = Math.max(0, save.money - 3000); persist(); refreshMoney(); car.v = 0; endChase2(); return; } ch.lost = near > 250 ? ch.lost + dt : 0; if (ch.lost > 6) { banner('ESCAPED! +$4000', 2500); beep(980, 0.2); save.money += 4000; persist(); refreshMoney(); endChase2(); } }
function endChase2() { W.chase = null; W.police = []; stopSiren(); }

const hitCar = (a, t) => { const dx = a.x - t.x, dz = a.z - t.z; if (dx * dx + dz * dz > 40) return false; const s = Math.sin(t.h), c = Math.cos(t.h), along = Math.abs(dx * s + dz * c), side = Math.abs(dx * c - dz * s), ca = Math.abs(Math.cos(a.h - t.h)); const sl = W && a === W.car && W.sp.size ? W.sp.size : [1.0, 2.1]; return along < t.d.L / 2 + 0.5 + (sl[1] - 0.5) * ca && side < t.d.W + sl[0] + 1.0 * (1 - ca); };
const _p = V3(), _n = V3(), _c = new THREE.Color();
function draw(dt) {
  if (!(dt > 0)) POST.first = true;
  const c = W, car = c.car, r = REN, cam = c.cam, sp = c.sp; c.frame++; const y = car.y ?? c.area.groundY(car.x, car.z); sp.g.position.set(car.x, y, car.z); sp.g.rotation.set(car.slope || 0, car.h + (car.yaw || 0), 0, 'YXZ'); burn(c, dt); sp.body.rotation.set(car.pitch, 0, car.roll); sp.body.position.y = 0; if (sp.kind === 'bike') sp.body.position.y = -0.02 * Math.abs(car.roll); sp.wheels.forEach((w, i) => { w.rotation.x = car.spin; w.rotation.y = i < 2 ? -car.steer * (sp.steerK || 0.42) : 0; }); if (sp.brake) sp.brake(INP.brake && car.v > -0.5); sp.M.tail.color.setRGB(...(INP.brake ? [9, 0.12, 0.10] : c.night ? [3.4, 0.05, 0.05] : [1.5, 0.03, 0.03]));
  // chase camera: low and close, with a little lag
  const ch = car.foot ? car.yawC : car.h; const o0_ = c.view || sp.cam && (VIEW.h > VIEW.w ? { ...sp.cam, back: sp.cam.back + 1.1, up: sp.cam.up + .35, side: 0 } : { ...sp.cam, side: 0 }) || (VIEW.h < 480 ? { back: 7.6, up: 2.3, look: 5.5, h: 0.35, side: 0 } : VIEW.h > VIEW.w ? { back: 8.2, up: 2.7, look: 5.5, h: 0.5, side: 0 } : { back: 6.9, up: 2.25, look: 5.5, h: 0.8, side: 0 }), L0_ = REAL.look || { y: 0, p: 0, far: 0 }, o = o0_.abs || c.show ? o0_ : { ...o0_, back: o0_.back * (L0_.far ? 1.75 : 1), up: o0_.up * (L0_.far ? 1.7 : 1) };
  if (L0_.step && !c.show && !car.foot) L0_.step(dt, car.v); const oy_ = o.abs || c.show ? 0 : L0_.y, op_ = o.abs || c.show ? 0 : L0_.p, off_ = Math.min(1, Math.abs(oy_) / .7 + Math.abs(op_) / .5), dx = Math.sin(ch + oy_), dz = Math.cos(ch + oy_), sh = Math.min(1, Math.abs(car.v) / 60); if (!o.abs && (oy_ || op_)) { const R_ = Math.hypot(o.back, o.up), a_ = Math.max(.05, Math.atan2(o.up, o.back) + op_); o.back = R_ * Math.cos(a_); o.up = R_ * Math.sin(a_); o.look *= 1 - off_; o.h += (.55 - o.h) * off_; } _p.set(car.x - dx * (o.back + sh * 1.6) + dz * o.side, o.up + y + sh * 0.2, car.z - dz * (o.back + sh * 1.6) - dx * o.side); if (!o.abs && !c.track && !c.show && c.area && c.area.hit) { const L_ = Math.hypot(_p.x - car.x, _p.z - car.z); for (let q = 1.6; q < L_; q += .5) if (c.area.hit(car.x + (_p.x - car.x) * q / L_, car.z + (_p.z - car.z) * q / L_, .2)[2]) { const k_ = Math.max(2.4, q - .5) / L_; if (k_ < 1) { _p.x = car.x + (_p.x - car.x) * k_; _p.z = car.z + (_p.z - car.z) * k_; _p.y += (1 - k_) * 1.1; } break; } } if (dt > 0 && c.frame > 2) { const kk_ = 1 - Math.exp(-dt * (REAL.look && REAL.look.id !== null ? 22 : 7)); cam.position.lerp(_p, kk_); } else cam.position.copy(_p); cam.lookAt(car.x + dx * o.look, o.h + y, car.z + dz * o.look); if (o.abs) { cam.position.set(o.abs[0], o.abs[1], o.abs[2]); cam.lookAt(o.abs[3], o.abs[4], o.abs[5]); } const fov = Math.min((VIEW.w > VIEW.h ? 56 : 72) + Math.min(16, Math.abs(car.v) * 0.2), 114.6 * Math.atan(1.42 / (VIEW.w / VIEW.h))); if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * (dt > 0 ? 1 - Math.exp(-dt * 4) : 1); cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
  c.lods.forEach(l => l.update(car, dx, dz)); c.crowd.draw(c.people, cam.position); c.dust.material.uniforms.uC.value.copy(cam.position);
  for (const l of c.lights) { const ph = lightPhase(l.i, l.j, c.time); for (const b of l.b) { const go = (ph === 'X') === !b.ax; if (c.bulbC[b.id] === go) continue; c.bulbC[b.id] = go; [[!go, 9, 0.25, 0.12], [false, 6, 3, 0.2], [go, 0.25, 7, 1.6]].forEach(([on, R_, g, b_], q) => c.bulb.setColorAt(b.id + q, on ? _c.setRGB(R_, g, b_) : _c.setRGB(R_ * 0.006, g * 0.006, b_ * 0.006))); c.bulb.instanceColor.needsUpdate = true; } }
  const cs = G.uCars.value, sz = G.uCarSize.value; cs[0].set(car.x, car.z, car.h, 1); sz[0].set(...(sp.size || [1.12, 2.1])); let k = 1; if (c.mine) { const m = c.mine; m.x = car.x; m.y = y; m.z = car.z; m.h = car.h; m.v = car.v; m.spin = car.spin; m.steer = -car.steer * .4; m.brake = INP.brake && car.v > 0; m.tilt = sp.kind === 'bike' ? car.roll || .0001 : 0; m.me = 1; } const list = c.traffic.concat(c.police, c.left, c.mine || []).filter(t => Math.hypot(t.x - car.x, t.z - car.z) < 330); if (c.fleet) c.fleet.draw(list, c.time, cam.position); const all = list.map(t => [Math.hypot(t.x - cam.position.x, t.z - cam.position.z), t]).sort((a, b) => a[0] - b[0]); for (const [, t] of all) { if (k > 9) break; if (t === c.mine) continue; cs[k].set(t.x, t.z, t.h, 1); sz[k].set(t.d.W, t.d.L / 2); k++; } for (; k < 10; k++) cs[k].w = -1;
  const lt = POST.lite = REAL.fixed ? REAL.lite || 0 : lite, half = lt > 0 && dt > 0 && c.frame > 3 && (c.frame & 1); focusSun(); r.info.reset(); r.shadowMap.autoUpdate = !(half && lt > 1);
  // mirror image of the street for the wet road
  if (!half) { const rc = c.rcam; rc.projectionMatrix.copy(cam.projectionMatrix); rc.projectionMatrixInverse.copy(cam.projectionMatrixInverse); rc.position.set(cam.position.x, -cam.position.y, cam.position.z); rc.up.set(0, -1, 0); cam.getWorldDirection(_n); rc.lookAt(_p.set(rc.position.x + _n.x, rc.position.y - _n.y, rc.position.z + _n.z)); rc.updateMatrixWorld(); G.uReflM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse); G.uReflLod.value = 5.5;
  const hid = []; c.S.children.forEach(o => { if ((o.isPoints || o === c.smoke.o || (o.material && (o.material.name === 'nr' || /^road|^pave|^ground/.test(o.material.customProgramCacheKey && o.material.customProgramCacheKey() || '')))) && o.visible) { o.visible = false; hid.push(o); } }); G.uReflOn.value = 0; r.setRenderTarget(POST.refl); r.clear(); r.render(c.S, rc); hid.forEach(o => { o.visible = true; }); G.uReflOn.value = 1; r.shadowMap.autoUpdate = false; }
  POST.shift(cam); r.setRenderTarget(POST.rt.main); r.clear(); r.render(c.S, cam); c.calls = r.info.render.calls; c.tris = r.info.render.triangles; r.shadowMap.autoUpdate = true;
  POST.U.uExp.value = c.night ? 1.25 : 0.74; POST.U.uVolI.value = c.night ? 0.8 : 1; POST.U.uBloomI.value = c.night ? 0.20 : 0.11; POST.run(cam, c.sun, c.sun2, sp.g.matrixWorld, dt || 0.016);
}
/* Keeps the game smooth and as sharp as this phone can do. The picture sits on a ladder: more pixels at the top, fewer pixels and fewer effects
   further down (lite 1: no light shafts, half the mirror frames; 2: no contact shade or dust, fewer far plants; 3: smallest picture).
   Late frames take a step down, steady ones a step up again. A screen that is held at 30 pictures a second (Low Power Mode) is not a slow phone. */
const LADDER = [[1.3, 0], [1.14, 0], [1, 0], [.88, 0], [.88, 1], [.78, 1], [.78, 2], [.68, 2], [.6, 2], [.52, 3]], KEY_P = 'redline.pace2';
let lite = 0, rung = 2, BASE = 16.7; try { localStorage.removeItem('redline.lite'); rung = clamp(Math.round(JSON.parse(localStorage.getItem(KEY_P) || '{}').n ?? 2), 0, 7); } catch (e) {}
const topRung = () => QUAL.top > 1 ? 0 : 2;
function setLite(n) { lite = n; const c = W; if (!c) return; if (c.dust) c.dust.visible = n < 2; for (const l of c.lods) { if (!l.levels) { l.far0 = l.far0 || l.far; l.far = l.far0 * (n > 1 ? .55 : 1); continue; } l.levels.forEach(v => { v.r0 = v.r0 || v.r; v.r = v.r0 * (n > 1 ? .62 : 1); }); } }
function setRung(n, keep) { const c = W; rung = clamp(n, topRung(), LADDER.length - 1); if (!c) return; c.scale = c.show ? Math.min(1, LADDER[rung][0]) : LADDER[rung][0]; c.ft.length = 0; c.win = 1; setLite(LADDER[rung][1]); sizeAll(); if (keep) try { localStorage.setItem(KEY_P, JSON.stringify({ n: rung, t: Date.now() })); } catch (e) {} }
// how often this screen asks for a picture when there is nothing to draw
async function screenBeat() { if (REAL.fixed) return; const a = []; let l = 0; await new Promise(y => { const f = t => { if (l) a.push(t - l); l = t; if (a.length < 14) requestAnimationFrame(f); else y(); }; requestAnimationFrame(f); setTimeout(y, 1500); }); if (a.length < 8) return; a.sort((x, y) => x - y); BASE = clamp(a[Math.floor(a.length * .35)], 16.7, 34); }
function pace(ms) {
  if (!W) return; const c = W; c.ft.push(ms); if (c.ft.length < 45) return; const s = c.ft.slice().sort((a, b) => a - b), m = s[22], hi = s[36]; c.ms = m; c.ft.length = 0; if (REAL.fixed) return; c.win = (c.win || 0) + 1; if (c.win < 3) return;          // the first second is loading, and a new size needs a moment
  if (m < BASE * .8) BASE = Math.max(16.7, m); const now = performance.now(), late = m > BASE * 1.32 || hi > BASE * 1.9;
  if (late) { c.ok = 0;
    if (c.t0 && rung - c.t0.n >= 2 && Math.abs(m - 33.3) < 1.3 && hi < 36 && c.t0.m < 36) { BASE = 33.4; const n = c.t0.n; c.t0 = null; c.bad = null; setRung(n, true); return; }          // fewer pixels changed nothing and every frame takes exactly 1/30 s: the screen is held there
    if (!c.t0) c.t0 = { n: rung, m }; c.bad = { n: rung, t: now, w: Math.min(240e3, (c.bad && c.bad.n === rung ? c.bad.w * 2 : 30e3)) }; if (rung < LADDER.length - 1) setRung(rung + (m > BASE * 2.4 ? 2 : 1), true); return; }
  c.t0 = null; c.ok = (c.ok || 0) + 1; if (c.ok >= 5 && rung > topRung() && !(c.bad && rung - 1 <= c.bad.n && now - c.bad.t < c.bad.w)) { c.ok = 0; setRung(rung - 1, true); }
}
Object.defineProperties(REAL, Object.getOwnPropertyDescriptors({ ready: true, broken: false, fixed: REAL.fixed || false, start, stop, show: show_, frame, step, draw, pace, get world() { return W; }, get ren() { return REN; }, get post() { return POST; }, get quality() { return QUAL.name; }, G, THREE }));
dispatchEvent(new Event('real-ready'));
export const KIT = { FACADE_OPTS, FLEET, GL, THREE, G, V3, P, mixv, fx, merge, paintG, box, cyl, inst, Lod, rng, palm, leafMat, barkMat, leafyTree, frond, metal, tex, once, groundTex, GLSL_GROUND, GROUND_NORMAL, GROUND_REFL, GROUND_END, FACADE, A, get Q() { return QUAL; }, get high() { return QUAL === Q.high; }, get night() { return NIGHT; } };
