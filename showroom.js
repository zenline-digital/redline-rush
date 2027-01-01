/* RedLine Rush: the garage. A dark hall with long lights over a polished floor; what you own turns slowly in the middle. */
import { KIT } from './city-real.js';
const { THREE, V3, fx, merge, box } = KIT;
export function buildShow(t) {
  const S = new THREE.Scene(); S.fog = new THREE.Fog(0, 1, 2);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 64).rotateX(-Math.PI / 2), fx(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }), { key: 'groundS', uniforms: KIT.groundTex(t), fpars: KIT.GLSL_GROUND,
    color: `vec2 p = vWP.xz; carShade( p ); vec4 f1_ = texture2D( uNoise, p / 5.0 ), f2_ = texture2D( uNoise, p / 0.9 ); float r_ = length( p ); vec3 c_ = vec3( 0.050, 0.052, 0.056 ) * ( 0.75 + 0.5 * f1_.r ); vec2 jq_ = abs( fract( p / 3.2 ) - 0.5 ) * 3.2; float j_ = smoothstep( 1.585, 1.597, max( jq_.x, jq_.y ) ); c_ *= 1.0 - 0.6 * j_; float rg_ = 1.0 - smoothstep( 0.012, 0.03, abs( r_ - 3.1 ) ); c_ = mix( c_, vec3( 0.7, 0.03, 0.05 ), rg_ ); gN = vec3( 0.0, 1.0, 0.0 ); gN = normalize( gN + vec3( f2_.r - 0.5, 0.0, f2_.g - 0.5 ) * 0.012 ); gRough = 0.10 + 0.16 * f1_.g + 0.2 * j_; gWet = 0.8; diffuseColor.rgb = c_;`,
    rough: 'roughnessFactor = gRough;', normal: KIT.GROUND_NORMAL, maps: KIT.GROUND_REFL, end: KIT.GROUND_END })); floor.receiveShadow = true; S.add(floor);
  // round wall of dark panels, with thin upright lights
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 15, 96, 1, true).translate(0, 3.5, 0), fx(new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: .62, metalness: .3, side: THREE.BackSide }), { key: 'swall', color: `float a_ = atan( vWP.x, vWP.z ) * 13.0; vec2 w_ = abs( fract( vec2( a_ / 2.0, vWP.y / 1.7 ) ) - 0.5 ) * vec2( 2.0, 1.7 ); diffuseColor.rgb *= ( 0.7 + 0.6 * texture2D( uNoise, vec2( a_, vWP.y ) / 6.0 ).r ) * ( 1.0 - 0.7 * smoothstep( 0.97, 0.99, w_.x ) ) * ( 1.0 - 0.7 * smoothstep( 0.82, 0.84, w_.y ) );` })); wall.receiveShadow = true; S.add(wall);
  const lamp = (g, r, gg, b) => { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(r, gg, b), side: THREE.DoubleSide })); S.add(m); return m; };
  const tubes = [], red = []; for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2; (k % 6 === 3 ? red : tubes).push(box(.07, 5.2, .07).translate(Math.sin(a) * 12.8, 3.4, Math.cos(a) * 12.8)); } lamp(merge(tubes), 1.5, 1.7, 2.0); lamp(merge(red), 5, .14, .22);
  const soft = []; for (const x of [-2.6, 0, 2.6]) soft.push(new THREE.PlaneGeometry(.8, 9).rotateX(Math.PI / 2).translate(x, 6.6, 0)); soft.push(new THREE.PlaneGeometry(9, .5).rotateX(Math.PI / 2).translate(0, 6.6, 6), new THREE.PlaneGeometry(9, .5).rotateX(Math.PI / 2).translate(0, 6.6, -6)); lamp(merge(soft), 7, 7.2, 7.6);
  lamp(new THREE.CircleGeometry(13, 48).rotateX(Math.PI / 2).translate(0, 11, 0), .01, .011, .014);
  const area = { start: [0, 0, .6], lim: [-9, 9, -9, 9], far: [0, 0], farR: 24, az: 118, el: 58, groundY: () => 0, sun: [new THREE.Color(1, .97, .93), 3.1], env: .30, sky(G) { G.uFogD.value = 0; }, hit: (x, z) => [x, z, false], onRoad: () => true, rules() {}, populate() {}, traffic() {}, people() {} };
  return { S, colliders: [], lights: [], bulb: null, lods: [], area, show: true };
}
// where the camera stands: the car sits in the free part of the screen
export function showView(k_ = 1) {
  if (document.querySelector('#s-title').classList.contains('on') && VIEW.w > VIEW.h) { const q = Math.min(2.2, VIEW.w / VIEW.h); return { abs: [-.2, 1.02, 7.0 * (k_ + 1) / 2, -2.05 * q / 1.9, .86, 0] }; }
  const tall = VIEW.h > VIEW.w * 1.05, gar = document.querySelector('#s-garage').classList.contains('on'); if (tall) return { abs: [0, 1.9, 11.5 * k_, 0, gar ? .1 - 1.85 * k_ + .35 * (1 - k_) : .1, 0] }; const k = Math.min(1.7, VIEW.w / VIEW.h) / 1.7; return { abs: [gar ? .6 : .4, 1.45, (gar ? 6.7 : 7.6) * k_, (gar ? 1.85 : 3.1) * k * k_, gar ? .75 : .85, 0] };
}
