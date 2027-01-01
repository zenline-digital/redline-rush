/* RedLine Rush: soft hits. Anything the player drives into is pushed away and gets a light dent; the player's own car stays whole.
   Nobody is hurt: people hop aside. No messages, no jail, no money lost. */
import { KIT } from './city-real.js';
const { THREE, V3, fx } = KIT, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const MASS = { bus: 7, van: 1.7, suv: 1.5, sedan: 1.2, hatch: 1, auto: .55, scooter: .24, sport: .28 };
const mass = o => o.sp ? (o.sp.kind === 'bike' ? .3 : 1.3) : MASS[o.type] || 1;
/* two boxes on the ground: how far and which way b has to move to be free of a */
export function overlap(ax, az, ah, aw, al, bx, bz, bh, bw, bl, out) {
  const s1 = Math.sin(ah), c1 = Math.cos(ah), s2 = Math.sin(bh), c2 = Math.cos(bh), dx = bx - ax, dz = bz - az; let best = 1e9;
  for (let k = 0; k < 4; k++) { const ux = k === 0 ? c1 : k === 1 ? s1 : k === 2 ? c2 : s2, uz = k === 0 ? -s1 : k === 1 ? c1 : k === 2 ? -s2 : c2; const d = dx * ux + dz * uz, r = aw * Math.abs(c1 * ux - s1 * uz) + al * Math.abs(s1 * ux + c1 * uz) + bw * Math.abs(c2 * ux - s2 * uz) + bl * Math.abs(s2 * ux + c2 * uz), p = r - Math.abs(d); if (p <= 0) return 0; if (p < best) { best = p; const g = d < 0 ? -1 : 1; out.x = ux * g; out.z = uz * g; } }
  return best; }
const N = { x: 0, z: 0 };

/* small loose pieces */
class Bits { constructor(S) { const n = this.n = 22; this.p = Array.from({ length: n }, () => ({ t: 0 })); this.i = 0; this.m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), fx(new THREE.MeshStandardMaterial({ roughness: .6 }), { key: 'bits' }), n); this.m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(.1), 3); this.m.frustumCulled = false; this.m.castShadow = true; this.m.count = 0; S.add(this.m); this.d = new THREE.Object3D(); this.c = new THREE.Color(); }
  add(x, y, z, vx, vz, col, big) { const q = this.p[this.i = (this.i + 1) % this.n], r = Math.random; Object.assign(q, { t: 7, x, y, z, vx: vx + (r() - .5) * 2.2, vy: 1.2 + r() * 1.8, vz: vz + (r() - .5) * 2.2, a: r() * 6, b: r() * 6, w: (r() - .5) * 11, s: big ? [1.05, .09, .05] : [.06 + r() * .14, .02 + r() * .03, .05 + r() * .09], g: 0 }); this.m.setColorAt(this.i, this.c.set(big || r() < .5 ? 0x15161a : col)); this.m.instanceColor.needsUpdate = true; this.live = 1; }
  step(dt) { if (!this.live) return; let any = 0; this.p.forEach((q, i) => { const d = this.d; if (q.t > 0) { any = 1; q.t -= dt; if (!q.rest) { q.vy -= 9.8 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; q.a += q.w * dt; if (q.y < .03) { q.y = .03; q.vy *= -.28; const f = Math.exp(-dt * 30 - .25); q.vx *= f; q.vz *= f; q.w *= .6; if (Math.abs(q.vy) < .3) q.vy = 0; } } d.position.set(q.x, q.y, q.z); d.rotation.set(q.y > .05 ? q.a : 0, q.b, q.y > .05 ? q.a * .7 : 0); const k = Math.min(1, q.t * 2); d.scale.set(q.s[0] * k, q.s[1] * k, q.s[2] * k); } else { d.position.set(0, -40, 0); d.scale.setScalar(.001); } d.updateMatrix(); this.m.setMatrixAt(i, d.matrix); }); this.m.count = this.n; this.m.instanceMatrix.needsUpdate = true; if (!any) { this.live = 0; this.m.count = 0; } } }

/* dent: where on the car (an angle round it) and how deep; the drawing reads o.da and o.dn */
function dent(o, px, pz, hard) { if (o.sp || o.type === 'bus') return; const s = Math.sin(o.h), c = Math.cos(o.h), dx = px - o.x, dz = pz - o.z, a = Math.atan2((dx * c - dz * s) / o.d.W, (dx * s + dz * c) / (o.d.L / 2)); if (!o.dn || Math.abs(wrap(a - o.da)) < .9) { o.da = o.dn ? o.da + wrap(a - o.da) * .4 : a; } else if (hard * .9 > o.dn) o.da = a; o.dn = Math.min(1, Math.max(o.dn || 0, .25) + hard * .5); }

/* the player's box against one vehicle */
function push(c, o, P, v, dt) {
  const p = overlap(P.x, P.z, P.h, P.w, P.l, o.x, o.z, o.h, o.d.W, o.d.L / 2, N); if (!p) return 0; const m = mass(o), share = P.m / (P.m + m), nx = N.x, nz = N.z;
  // never one inside the other: both give way, the lighter one more; a bus or a wall behind it stops the player
  let qx = o.x + nx * p * share, qz = o.z + nz * p * share; const [hx, hz, wall] = c.area.hit(qx, qz, Math.min(.9, o.d.W)); const free = !wall && m < 5; if (free) { o.x = qx; o.z = qz; } else if (m < 5) { o.x = hx; o.z = hz; }
  if (!free) P.wall = [-nx, -nz]; const rest = free ? p * (1 - share) : p; P.x -= nx * rest; P.z -= nz * rest;
  const into = v.x * nx + v.z * nz - (o.ux || 0) * nx - (o.uz || 0) * nz - (o.v || 0) * (Math.sin(o.h) * nx + Math.cos(o.h) * nz); if (into < .25) return 0;
  const give = into * share * (free ? .85 : .25), px = P.x + nx * P.w, pz = P.z + nz * P.w, cx = (o.x - nx * o.d.W + px) / 2, cz = (o.z - nz * o.d.W + pz) / 2; o.ux = (o.ux || 0) + nx * give; o.uz = (o.uz || 0) + nz * give; const sp = Math.hypot(o.ux, o.uz); if (sp > 9.5) { o.ux *= 9.5 / sp; o.uz *= 9.5 / sp; }
  // a hit off the middle turns it round a little
  const ax = P.x - o.x, az = P.z - o.z; o.ur = Math.max(-2.6, Math.min(2.6, (o.ur || 0) + (az * nx - ax * nz) * give * .16 / Math.max(.8, o.d.L * .5)));
  if (into > 1.2) o.v = 0; if (into > 1.2 && o.stop < 1e8) o.stop = Math.max(o.stop || 0, 2.2 + Math.min(2.5, into * .15)); o.wait = 0; o.tw = Math.min(.12, into * .012) * (Math.random() < .5 ? -1 : 1);
  if (into > 2.2 && !(o.hitT > 0)) { o.hitT = .45; const hard = Math.min(1, into / 22); dent(o, cx, cz, hard); if (c.bits && o.type) { const n = 2 + Math.round(hard * 5); for (let i = 0; i < n; i++) c.bits.add(cx, .35 + Math.random() * .4, cz, nx * into * .35, nz * into * .35, o.color || 0x888888); if (hard > .4 && !o.lost && MASS[o.type] >= 1) { o.lost = 1; c.bits.add(cx, .45, cz, nx * into * .3, nz * into * .3, 0, true); } } thud(hard); }
  return into * (1 - share) * (free ? .75 : .95); }

let last = 0;
export function thud(hard) { if ((save.settings.sound || 'on') === 'off') return; const now = performance.now(); if (now - last < 140) return; last = now; if (SND.ready && SND.soft) SND.soft(hard); }

/* after the player has moved: who is in the way? */
export function cars(c, dt) { const car = c.car, sz = c.sp.size || [.95, 2.1], P = { x: car.x, z: car.z, h: car.h, w: sz[0], l: sz[1], m: c.sp.kind === 'bike' ? .9 : c.sp.kind === 'foot' ? .3 : Math.max(1.5, mass({ type: c.mine && c.mine.type })) }, v = { x: Math.sin(car.h) * car.v, z: Math.cos(car.h) * car.v }; let lose = 0; c.bits = c.bits || new Bits(c.S);
  const near = (o, r) => Math.abs(o.x - P.x) < r && Math.abs(o.z - P.z) < r; const L = c.traffic.concat(c.left, c.garage, c.area.parked || []);
  for (const o of L) { if (o.hitT > 0) o.hitT -= dt; if (!near(o, 14)) continue; if (!o.d) o.d = c.area.dims[o.type]; if (near(o, 9)) lose = Math.max(lose, push(c, o, P, v, dt)); }
  if (lose) { const k = Math.max(.25, 1 - lose / Math.max(1, Math.abs(car.v))); car.v *= k; car.pitch += Math.min(.035, lose * .004); } car.x = P.x; car.z = P.z; if (P.wall) along(car, P.wall[0], P.wall[1], dt); slide(c, L, dt); c.bits.step(dt); help(c, L, dt); }
/* wedged in a corner with the pedal down: it backs out by itself and turns to the open side */
function help(c, L, dt) { const car = c.car; if (c.out > 0) { c.out -= dt; car.v = -5.5; car.h += c.outT * dt; return; } if ((INP.gas || INP.rev) && Math.abs(car.v) < 1.6) c.wedge = (c.wedge || 0) + dt; else c.wedge = Math.max(0, (c.wedge || 0) - dt * 2); if (c.wedge < 1.3) return; c.wedge = 0; c.out = .75; const room = a => { let d = 1; for (; d < 9; d += 1) { const x = car.x + Math.sin(car.h + a) * d, z = car.z + Math.cos(car.h + a) * d; if (c.area.hit(x, z, 1)[2] || L.some(o => Math.abs(o.x - x) < 6 && Math.abs(o.z - z) < 6 && o.d && overlap(x, z, car.h + a, .9, .9, o.x, o.z, o.h, o.d.W, o.d.L / 2, N))) break; } return d; }; c.outT = room(1) >= room(-1) ? 1.5 : -1.5; if (INP.rev) { c.out = 0; car.v = 4; } }

/* pushed vehicles roll out, and nudge what stands in their way */
export function slide(c, L, dt) { for (const o of L) { const u = Math.hypot(o.ux || 0, o.uz || 0); if (o.tw) { o.tw *= Math.exp(-dt * 3); if (Math.abs(o.tw) < .002) o.tw = 0; } if (u < .03 && !o.ur) continue; if (!o.d) o.d = c.area.dims[o.type]; let x = o.x + o.ux * dt, z = o.z + o.uz * dt; const [hx, hz, hit] = c.area.hit(x, z, Math.min(.95, o.d.W + .1)); if (hit) { o.ux *= .25; o.uz *= .25; o.ur *= .4; x = hx; z = hz; } o.x = x; o.z = z; o.h = wrap(o.h + (o.ur || 0) * dt);
    // rolling along its own length is easy, sliding sideways is not
    const s = Math.sin(o.h), k = Math.cos(o.h); let f = o.ux * s + o.uz * k, l = o.ux * k - o.uz * s; const less = (q, a) => Math.sign(q) * Math.max(0, Math.abs(q) - a * dt); f = less(f, 5.5); l = less(l, 9); o.ux = f * s + l * k; o.uz = f * k - l * s; o.ur = less((o.ur || 0) * Math.exp(-dt * 1.2), 1.6); if (o.spin !== undefined) o.spin += f * dt / (o.d.r || .33);
    if (o.axis) { const X = o.axis === 'X'; o.s = X ? o.x : o.z; o.kl = (X ? o.z : o.x) - o.line; o.kh = wrap(o.h - (X ? (o.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : o.dir > 0 ? 0 : Math.PI)); }
    if (o.sp) place(c, o);
    if (u > .8) for (const q of L) if (q !== o && Math.abs(q.x - o.x) < 9 && Math.abs(q.z - o.z) < 9) { if (!q.d) q.d = c.area.dims[q.type]; const p = overlap(o.x, o.z, o.h, o.d.W, o.d.L / 2, q.x, q.z, q.h, q.d.W, q.d.L / 2, N); if (!p) continue; const sh = mass(o) / (mass(o) + mass(q)), v = o.ux * N.x + o.uz * N.z; q.x += N.x * p * sh; q.z += N.z * p * sh; o.x -= N.x * p * (1 - sh); o.z -= N.z * p * (1 - sh); if (v > 0) { q.ux = (q.ux || 0) + N.x * v * sh; q.uz = (q.uz || 0) + N.z * v * sh; q.ur = (q.ur || 0) + (Math.random() - .5) * .3; o.ux -= N.x * v * (1 - sh) * 1.2; o.uz -= N.z * v * (1 - sh) * 1.2; q.v = 0; if (q.stop < 1e8) q.stop = Math.max(q.stop || 0, 2); } if (q.sp) place(c, q); } } }
function place(c, o) { const g = o.sp.g; g.position.set(o.x, c.area.groundY(o.x, o.z), o.z); g.rotation.set(0, o.h, 0, 'YXZ'); }

/* a wall: slide along it; straight on, a soft bounce. nx, nz: where he wanted to be, rx, rz: where the wall lets him be */
export function wall(car, nx, nz, rx, rz, dt) { const dx = rx - nx, dz = rz - nz, d = Math.hypot(dx, dz); if (d < 1e-5) return; along(car, dx / d, dz / d, dt); }
function along(car, ux, uz, dt) { const g = Math.sign(car.v) || 1, fx_ = Math.sin(car.h) * g, fz_ = Math.cos(car.h) * g, into = -(fx_ * ux + fz_ * uz); if (into <= 0) return;
  const tx = fx_ + ux * into, tz = fz_ + uz * into, tl = Math.hypot(tx, tz), v = Math.abs(car.v); if (v > 3.5 && into > .3 && !(car.crashT > 0)) { car.crashT = .6; thud(Math.min(1, v * into / 24)); }
  if (into > .72 && v > 3) { car.v = -g * Math.min(3.2, v * .22); return; }
  // turn him along the wall, the way he already looks or steers
  let want = tl > .05 ? Math.atan2(tx, tz) : Math.atan2(uz * (INP.steer < 0 ? 1 : -1), -ux * (INP.steer < 0 ? 1 : -1)); if (g < 0) want = wrap(want + Math.PI); const t = wrap(want - car.h); car.h += Math.max(-2.6 * dt, Math.min(2.6 * dt, t * (1 - Math.exp(-dt * (4 + v * .3))))); car.v *= Math.exp(-dt * into * 2.2); }

/* people: they see the car coming and hop out of its way */
export function aside(c, dt) { const car = c.car, on = !car.foot, s = Math.sin(car.h), k = Math.cos(car.h), v = on ? car.v : 0, g = v < 0 ? -1 : 1, sz = c.sp.size || [.95, 2.1];
  for (const w of c.people) { const dx = w.x - car.x, dz = w.z - car.z; let tx = 0, go = 0; if (on && Math.abs(dx) < 30 && Math.abs(dz) < 30) { const f = (dx * s + dz * k) * g, l = dx * k - dz * s, reach = sz[1] + 1.2 + Math.abs(v) * .62; if (f > -sz[1] - .6 && f < reach && Math.abs(l) < sz[0] + .95) { const side = w.os && Math.abs(l) < sz[0] + .95 ? w.os : Math.abs(l) < .15 ? (w.x * 7 + w.z * 3) % 2 > 1 ? 1 : -1 : Math.sign(l); w.os = side; go = 1; const need = side * (sz[0] + 1.1) - l, sp = Math.max(4.2, Math.abs(v) * .5) * dt, m = Math.max(-sp, Math.min(sp, need)); tx = m; w.ax = (w.ax || 0) + k * m; w.az = (w.az || 0) - s * m; w.x += k * m; w.z -= s * m;
        // and if the car is quicker than his hop, he is still beside it, never under it
        const l2 = l + m; if (f < sz[1] + .35 && f > -sz[1] - .35 && Math.abs(l2) < sz[0] + .34) { const q = side * (sz[0] + .36) - l2; w.ax += k * q; w.az -= s * q; w.x += k * q; w.z -= s * q; } if (!(w.hop > 0) && Math.abs(v) > 1.2) { w.hopY = w.y || 0; w.hop = .62; } } }
    if (!go) { w.os = 0; if (w.ax || w.az) { const d = Math.hypot(w.ax, w.az), m = Math.min(d, 1.3 * dt); if (Math.hypot(dx, dz) > 3.4 || !on) { const q = d < .01 ? 0 : (d - m) / d; w.x += w.ax * (q - 1); w.z += w.az * (q - 1); w.ax *= q; w.az *= q; if (d < .01) w.ax = w.az = 0; } } } void tx; } }
// before people take their next step: their own place, without the step aside
export const back = c => { for (const w of c.people) if (w.ax || w.az) { w.x -= w.ax; w.z -= w.az; } };
export const front = c => { for (const w of c.people) if (w.ax || w.az) { w.x += w.ax; w.z += w.az; } };
