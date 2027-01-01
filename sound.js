/* RedLine Rush: sounds. Each engine is a row of short recordings, one for each engine speed. The game plays the two nearest
   ones together, a little faster or slower, so the note climbs and falls with the car. Sources: assets/snd/CREDITS.txt */
const DIR = new URL('./assets/snd/', import.meta.url).href;
const steps = (k, n) => Array.from({ length: n }, (_, i) => [k + '-' + (i + 2), (i + 2) * 1000]);
const SETS = {
  sport: { loops: [['v8-idle', 1200], ['v8-pull', 1510], ...steps('v8', 8)], idle: 950, max: 8700, gears: [.17, .28, .41, .56, .75, 1.03], up: 14000, down: 9000, vol: 1, horn: 'horn-sport' },
  super: { loops: [['v8-idle', 1200], ['v8-pull', 1510], ...steps('v12', 8)], idle: 1000, max: 9000, gears: [.16, .26, .38, .52, .70, 1.03], up: 15000, down: 10000, vol: 1, horn: 'horn-sport' },
  family: { loops: [['i4-idle', 790], ['i4-mid', 1290], ['i4-high', 2475]], idle: 800, max: 5400, gears: [.20, .36, .55, .78, 1.04], up: 5200, down: 4200, vol: .8, horn: 'horn-family' },
  bike: { loops: [['bike-idle', 1150], ['bike-high', 3650]], idle: 1250, max: 10400, gears: [.20, .33, .47, .62, .80, 1.03], up: 17000, down: 13000, vol: .85, horn: 'horn-bike' },
  diesel: { loops: [['diesel-idle', 650], ['diesel-high', 1500]], idle: 620, max: 2500, gears: [.16, .30, .48, .70, 1.04], up: 1900, down: 1600, vol: .9, horn: 'horn-family', hornRate: .72 },
  moped: { loops: [['moped', 1300]], idle: 1300, max: 4600, gears: [.34, .64, 1.04], up: 5200, down: 4200, vol: .7, horn: 'horn-bike', hornRate: 1.12 }
};
const KIND = { family: 'family', bike: 'bike', corvanta: 'super', nightfang: 'super' }, BORROWED = { bus: 'diesel', van: 'diesel', auto: 'moped', scooter: 'moped', sport: 'bike' };
const bufs = {}, clampN = (v, a, b) => Math.max(a, Math.min(b, v)), on = () => save.settings.sound !== 'off';
let out = null, noise = null;
function master(a) { if (out) return out; const c = a.createDynamicsCompressor(); c.threshold.value = -14; c.ratio.value = 5; c.attack.value = .004; c.release.value = .18; out = a.createGain(); out.gain.value = on() ? 1 : 0; out.connect(c); c.connect(a.destination); return out; }
const load = (a, n) => bufs[n] || (bufs[n] = fetch(DIR + n + '.wav').then(r => { if (!r.ok) throw Error(n); return r.arrayBuffer(); }).then(b => new Promise((y, x) => a.decodeAudioData(b, y, x))).catch(e => { delete bufs[n]; throw e; }));
const gain = (a, v, to) => { const g = a.createGain(); g.gain.value = v; g.connect(to); return g; };
const looped = (a, b, to, rate = 1) => { const s = a.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(0, Math.random() * b.duration); return s; };
function hiss(a) { if (noise) return noise; noise = a.createBuffer(1, a.sampleRate * 2, a.sampleRate); const d = noise.getChannelData(0); let p = 0; for (let i = 0; i < d.length; i++) { p = p * .96 + (Math.random() * 2 - 1) * .2; d[i] = p; } const n = 4000; for (let i = 0; i < n; i++) d[i] = d[i] * i / n + d[d.length - n + i] * (1 - i / n); return noise; }

/* which engine belongs to what the player drives now */
function kindNow() { const W = REAL.world; if (W && W.mine) return BORROWED[W.mine.type] || 'family'; const d = W && !W.show && W.def && W.def.id ? W.def : R ? R.player.def : carDef(save.car); return KIND[(d || {}).kind] || 'sport'; }
function topNow() { const W = REAL.world, d = W && !W.show && W.def ? W.def : R ? R.player.def : carDef(save.car); return ((d || {}).top || 250) / 3.6; }

const ease = (p, to, tc, dt) => { if (!(to === to)) return; const v = p.v_ === undefined ? p.value : p.v_, n = v + (to - v) * (1 - Math.exp(-Math.max(dt, .004) / tc)); p.v_ = n; p.value = n; };
class Engine {
  constructor(a, kind) {
    const q = this.q = SETS[kind]; this.a = a; this.kind = kind; this.rpm = 0; this.gear = 0; this.cut = 0; this.load = 0; this.t = a.currentTime; this.born = a.currentTime; this.top = topNow(); this.live = true; this.parts = [];
    this.vol = gain(a, 0, master(a)); this.lp = a.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 1200; this.lp.Q.value = .4; this.lp.connect(this.vol);
    Promise.all(q.loops.map(l => load(a, l[0]))).then(b => { if (!this.live) return; this.born = a.currentTime; b.forEach((x, i) => { const g = gain(a, 0, this.lp); this.parts.push({ rpm: q.loops[i][1], g, s: looped(a, x, g) }); }); this.crank(b[0]); }).catch(e => { console.warn('sound', e); });
    // the road and the wind, and the tyres when they slide
    this.road = gain(a, 0, master(a)); const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = .5; f.connect(this.road); this.roadS = looped(a, hiss(a), f); this.roadF = f;
    this.skid = gain(a, 0, master(a)); load(a, 'skid').then(b => { if (this.live) this.skidS = looped(a, b, this.skid); }).catch(() => {});
  }
  crank(b) { // the starter turns the engine over for a moment, then it catches and settles
    const a = this.a, t = a.currentTime, g = gain(a, 0, master(a)), s = a.createBufferSource(), n = 5, w = .105; s.buffer = b; s.loop = true; s.playbackRate.value = .42; s.connect(g); for (let i = 0; i < n; i++) { g.gain.setValueAtTime(.05, t + i * w); g.gain.linearRampToValueAtTime(.55 * this.q.vol, t + i * w + w * .35); g.gain.linearRampToValueAtTime(.05, t + (i + 1) * w); } g.gain.linearRampToValueAtTime(0, t + n * w + .05); s.start(t); s.stop(t + n * w + .1);
    const o = a.createOscillator(), og = gain(a, 0, master(a)), of = a.createBiquadFilter(); of.type = 'bandpass'; of.frequency.value = 900; of.Q.value = 1.2; o.type = 'sawtooth'; o.frequency.setValueAtTime(150, t); o.frequency.linearRampToValueAtTime(235, t + n * w); o.connect(of); of.connect(og); og.gain.linearRampToValueAtTime(.045, t + .03); og.gain.setValueAtTime(.045, t + n * w - .05); og.gain.linearRampToValueAtTime(0, t + n * w + .03); o.start(t); o.stop(t + n * w + .1);
    this.catchAt = t + n * w; }
  set(v, gas, slip, boost) { try { this.set_(v, gas, slip, boost); } catch (e) { if (!this.er) { this.er = 1; console.warn('sound', e); } } }
  // the picture stopped, so the sound stops as well until the next picture
  hush() { for (const g of [this.vol, this.road, this.skid]) { g.gain.v_ = 0; g.gain.value = 0; } quiet(); }
  set_(v, gas, slip, boost) {
    const a = this.a, now = a.currentTime, dt = clampN(now - this.t, 0, .1), q = this.q; this.t = now; if (!this.parts.length) return; const age = now - (this.catchAt || now);
    if (age < 0) { this.vol.gain.value = 0; return; }
    const top = this.top, G = q.gears; let g = this.gear, want;
    const at = i => v / (top * G[i]) * q.max; if (this.cut > 0) this.cut -= dt; else if (g < G.length - 1 && at(g) > q.max * .94) { this.gear = ++g; this.cut = .16; } else if (g > 0 && at(g) < q.max * (gas ? .42 : .34)) { this.gear = --g; this.cut = .09; this.blip = .12; }
    want = Math.max(q.idle, at(g)); if (g === 0 && gas) want = Math.max(want, q.max * (.36 + .10 * Math.sin(now * 2.1) * (v < 1 ? 1 : 0))); if (v < .6 && gas) want = Math.max(want, q.max * .55); if (this.blip > 0) { this.blip -= dt; want *= 1.12; } if (boost) want *= 1.05; if (age < .9) want = Math.max(want, q.idle * (1 + 1.5 * Math.sin(Math.min(1, age / .9) * Math.PI)));
    want = Math.min(want, q.max * 1.02); if (v < .6 && !gas) want *= 1 + .012 * Math.sin(now * 7) + .008 * Math.sin(now * 17.3);
    if (!this.rpm) this.rpm = q.idle * .5; this.rpm += clampN(want - this.rpm, -q.down * dt * (this.cut > 0 ? 2 : 1), q.up * dt); const r = this.rpm, push = (gas ? 1 : .12) * (this.cut > 0 ? .25 : 1); this.load += (push - this.load) * (1 - Math.exp(-dt * 14));
    const P = this.parts, x = Math.log(r); let k = 0; while (k < P.length - 1 && P[k + 1].rpm < r) k++; const j = Math.min(P.length - 1, k + 1), lo = Math.log(P[k].rpm), hi = Math.log(P[j].rpm), f = j === k ? 0 : clampN((x - lo) / (hi - lo), 0, 1);
    for (let i = 0; i < P.length; i++) { const w = i === k ? Math.cos(f * Math.PI / 2) : i === j ? Math.sin(f * Math.PI / 2) : 0; ease(P[i].g.gain, w, .018, dt); ease(P[i].s.playbackRate, clampN(r / P[i].rpm, .3, 3.6), .018, dt); }
    const e = clampN((r - q.idle) / (q.max - q.idle), 0, 1); ease(this.lp.frequency, 900 + this.load * 5200 + e * 4200, .04, dt); ease(this.vol.gain, q.vol * (.30 + .42 * this.load + .22 * e) * (boost ? 1.12 : 1), .035, dt);
    const s = clampN(v / 60, 0, 1); ease(this.road.gain, .34 * s * s + .05 * s, .08, dt); ease(this.roadF.frequency, 320 + 900 * s, .1, dt); if (this.skidS) { ease(this.skid.gain, clampN(slip || 0, 0, 1) * .75, slip ? .05 : .09, dt); ease(this.skidS.playbackRate, .92 + .16 * s, .1, dt); }
  }
  stop() { if (!this.live) return; this.live = false; const a = this.a, t = a.currentTime; for (const g of [this.vol, this.road, this.skid]) { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, .09); } for (const p of this.parts) p.s.playbackRate.setTargetAtTime(.35, t, .15); setTimeout(() => { for (const s of [...this.parts.map(p => p.s), this.roadS, this.skidS]) if (s) try { s.stop(); } catch (e) {} for (const g of [this.vol, this.road, this.skid]) g.disconnect(); }, 600); }
}

/* the nearest other vehicles: autos, scooters, buses, cars and rivals passing by */
const VO = { auto: ['moped', 1.15, .8], scooter: ['moped', 1.45, .6], sport: ['bike-high', .8, .6], bus: ['diesel-high', .62, 1], van: ['diesel-high', .8, .7], sedan: ['i4-mid', 1.1, .45], hatch: ['i4-mid', 1.2, .45], suv: ['i4-mid', .95, .5], rival: ['v8-5', 1.1, .9] };
const voices = []; let hornOn = null;
function around(...q) { try { around_(...q); } catch (e) { if (!around.er) { around.er = 1; console.warn('sound', e); } } }
function around_(list, x, z, h, dt) {
  const a = AC; if (!a || !out) return; const near = []; for (const o of list) { const d = Math.hypot(o.x - x, o.z - z); if (d < 42 && VO[o.type] && Math.abs(o.v || 0) > .5) near.push([d, o]); } near.sort((p, q) => p[0] - q[0]); const pick = near.slice(0, 3).map(n => n[1]);
  for (const v of voices) if (v.o && !pick.includes(v.o)) { v.o = null; v.free = a.currentTime + .4; }
  for (const o of pick) { if (voices.some(v => v.o === o)) continue; const n = VO[o.type][0]; let v = voices.find(v => !v.o && v.n === n && (v.free || 0) < a.currentTime) || null; if (!v) { if (voices.length >= 6) { const k = voices.findIndex(v => !v.o && (v.free || 0) < a.currentTime); if (k < 0) continue; try { voices[k].s && voices[k].s.stop(); } catch (e) {} voices.splice(k, 1); } v = { n, g: gain(a, 0, master(a)) }; if (a.createStereoPanner) { v.g.disconnect(); v.p = a.createStereoPanner(); v.g.connect(v.p); v.p.connect(out); } load(a, n).then(b => { v.s = looped(a, b, v.g); }).catch(() => {}); voices.push(v); } v.o = o; v.d = 0; }
  for (const v of voices) { const o = v.o; if (!o) { ease(v.g.gain, 0, .12, dt); continue; } if (!v.s) continue; const q = VO[o.type], dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz), side = dx * -Math.cos(h) + dz * Math.sin(h), dv = v.d ? (v.d - d) / Math.max(dt, .008) : 0; v.d = d; v.sm = (v.sm || 0) + (clampN(dv, -45, 45) - (v.sm || 0)) * .2; const t = a.currentTime; ease(v.g.gain, q[2] * .5 / (1 + (d / 5) ** 1.7), .06, dt); if (v.p) ease(v.p.pan, clampN(side / Math.max(d, 3), -1, 1) * .7, .06, dt); ease(v.s.playbackRate, q[1] * (.8 + Math.abs(o.v) * (o.type === 'rival' ? .012 : .03)) * (1 + v.sm / 340), .06, dt); }
}
function quiet() { for (const v of voices) { v.o = null; try { v.g.gain.value = 0; v.s && v.s.stop(); } catch (e) {} } voices.length = 0; horn(false); }
function horn(v) { const a = AC; if (!v) { if (hornOn) { const h = hornOn; hornOn = null; h.g.gain.setTargetAtTime(0, a.currentTime, .025); setTimeout(() => { try { h.s && h.s.stop(); } catch (e) {} }, 250); } return; } if (hornOn) return; const c = audio(), q = SETS[kindNow()], h = hornOn = { g: gain(c, 0, master(c)) }; load(c, q.horn).then(b => { if (hornOn !== h) return; h.s = looped(c, b, h.g, q.hornRate || 1); h.g.gain.setTargetAtTime(.8, c.currentTime, .012); }).catch(() => {}); }

/* the game talks to this */
Object.assign(SND, { ready: true, SETS, engine: null,
  start() { const a = audio(); wake(); if (SND.engine) SND.engine.stop(); SND.engine = new Engine(a, kindNow()); return SND.engine; },
  stop() { if (SND.engine) SND.engine.stop(); SND.engine = null; quiet(); },
  soft(h) { const a = audio(), n = Math.floor(a.sampleRate * .32), b = a.createBuffer(1, n, a.sampleRate), d = b.getChannelData(0); let y = 0; const k = .035 + .06 * h; for (let i = 0; i < n; i++) { const t = i / a.sampleRate; y += (Math.random() * 2 - 1 - y) * k; d[i] = y * 2.6 * Math.exp(-t * 17) + Math.sin(6.283 * (62 + 30 * Math.exp(-t * 30)) * t) * .5 * Math.exp(-t * 19); } const s = a.createBufferSource(), g = gain(a, .28 + .42 * h, master(a)); s.buffer = b; s.connect(g); s.start(); },
  hit(big) { const a = audio(); load(a, 'crash').then(b => { const s = a.createBufferSource(), g = gain(a, big ? 1 : .8, master(a)); s.buffer = b; s.playbackRate.value = (big ? .62 : .85) + Math.random() * .2; s.connect(g); s.start(); }).catch(() => {}); return true; },
  horn, around, quiet, volume() { if (out) out.gain.value = on() ? 1 : 0; if (!on()) horn(false); } });

/* phones only let a page make sound after a touch, and stop it when a call comes in or the screen is off */
function wake() { const a = AC; if (a && a.state !== 'running' && !document.hidden) a.resume().catch(() => {}); }
for (const n of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click']) addEventListener(n, () => { if (on()) { audio(); master(AC); wake(); } }, { passive: true, capture: true });
document.addEventListener('visibilitychange', () => { const a = AC; if (!a) return; if (document.hidden) { horn(false); a.suspend().catch(() => {}); } else wake(); });
addEventListener('pageshow', wake);
const hb = document.getElementById('hornBtn'); if (hb) { const off = () => horn(false); hb.addEventListener('pointerdown', e => { e.preventDefault(); horn(true); try { hb.setPointerCapture(e.pointerId); } catch (_) {} }); for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) hb.addEventListener(n, off); hb.addEventListener('contextmenu', e => e.preventDefault()); }
addEventListener('keydown', e => { if (e.code === 'KeyH' && !e.repeat && !/INPUT/.test((e.target || {}).tagName) && document.querySelector('#s-race').classList.contains('on')) horn(true); }); addEventListener('keyup', e => { if (e.code === 'KeyH') horn(false); });
