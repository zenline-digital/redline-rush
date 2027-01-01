/* RedLine Rush: fingers on the glass. Steering wheel on the left, pedals on the right, one finger on the picture to look round the car. */
const $1 = id => document.getElementById(id), race = $1('s-race');
const stop = e => { if (e.cancelable) e.preventDefault(); };
// two thumbs at once must never zoom, scroll or select
for (const n of ['gesturestart', 'gesturechange', 'gestureend', 'dblclick']) document.addEventListener(n, stop, { passive: false });
document.addEventListener('touchmove', e => { if (e.touches.length > 1 || race.classList.contains('on')) stop(e); }, { passive: false });
document.addEventListener('contextmenu', e => { if (PHONE) stop(e); });
for (const n of ['touchstart', 'touchend']) race.addEventListener(n, e => { if (!(e.target.closest && e.target.closest('[data-go],#fAct,#fCol,#camBtn'))) stop(e); }, { passive: false });

/* ---------- steering wheel: the thumb's place left or right of the middle turns it ---------- */
const pad = $1('wheelPad'), wheel = $1('wheel'); let wid = null, turn = 0, shown = 0;
const steer = e => { const b = VIEW.box(pad), p = VIEW.pt(e), x = (p.x - (b.l + b.r) / 2) / ((b.r - b.l) * .36); const a = Math.abs(x); turn = a < .10 ? 0 : Math.sign(x) * Math.min(1, Math.pow((Math.min(1, a) - .10) / .9, 1.15)); BTN.st = turn; };
pad.addEventListener('pointerdown', e => { stop(e); wid = e.pointerId; try { pad.setPointerCapture(e.pointerId); } catch (_) {} pad.classList.add('dn'); steer(e); });
pad.addEventListener('pointermove', e => { if (e.pointerId === wid) steer(e); });
const free = e => { if (e.pointerId !== wid) return; wid = null; turn = BTN.st = 0; pad.classList.remove('dn'); }; for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(n, free);
function letGo() { wid = null; turn = BTN.st = 0; for (const k in BTN) BTN[k] = k === 'st' ? 0 : false; document.querySelectorAll('.dn').forEach(x => x.classList.remove('dn')); look.id = null; }
addEventListener('blur', letGo); document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });
// pedals and round buttons show that they are pressed
for (const b of document.querySelectorAll('#pedals [data-hold],#hornBtn')) { b.addEventListener('pointerdown', () => b.classList.add('dn')); for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, () => b.classList.remove('dn')); }

/* ---------- gear: D goes forward, R goes back; a tap or a slide changes it, and every start is in D ---------- */
const gearB = $1('gear'), gear = REAL.gear = r => { INP.R = !!r; document.documentElement.classList.toggle('revg', INP.R); }; let g0 = null;
gearB.addEventListener('pointerdown', e => { stop(e); g0 = { y: VIEW.pt(e).y, r: !!INP.R, d: 0 }; try { gearB.setPointerCapture(e.pointerId); } catch (_) {} });
gearB.addEventListener('pointermove', e => { if (!g0) return; const d = VIEW.pt(e).y - g0.y; if (Math.abs(d) > 14) { g0.d = 1; gear(d > 0); } });
gearB.addEventListener('pointerup', () => { if (g0 && !g0.d) gear(!g0.r); g0 = null; }); gearB.addEventListener('pointercancel', () => { g0 = null; });

/* ---------- camera: one finger looks round, the button steps through the views ---------- */
const look = REAL.look = { id: null, y: 0, p: 0, t: 0, far: clamp(Math.round(Number(save.settings.cam) || 0), 0, 1) }, gl = $1('gl'); gl.style.touchAction = 'none';
const NAMES = ['CLOSE CAMERA', 'FAR CAMERA'];
$1('camBtn').addEventListener('click', () => { look.far = (look.far + 1) % NAMES.length; look.y = look.p = 0; save.settings.cam = look.far; persist(); banner(NAMES[look.far], 900); });
const surf = e => e.target === gl || gl.contains(e.target);
addEventListener('pointerdown', e => { const W = REAL.world; if (!W || W.car && W.car.foot || look.id !== null) return; if (!surf(e) && !(W.show && e.target.classList && e.target.classList.contains('screen'))) return; const p = VIEW.pt(e); look.id = e.pointerId; look.lx = p.x; look.ly = p.y; });
addEventListener('pointermove', e => { if (e.pointerId !== look.id) return; const W = REAL.world, p = VIEW.pt(e), dx = p.x - look.lx, dy = p.y - look.ly; look.lx = p.x; look.ly = p.y; if (!W) return; if (W.show) { W.car.h += dx * .009; look.hold = performance.now(); return; } look.y -= dx * .0085; look.p = clamp(look.p + dy * .005, -.32, .85); look.t = 1.1; });
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, e => { if (e.pointerId === look.id) look.id = null; });
// called by the picture for every frame: the view goes back behind the car once it drives on
look.step = (dt, v) => { if (look.id !== null) { look.t = 1.1; return; } if (Math.abs(v) < 1.5) return; look.t -= dt; if (look.t > 0) return; const k = Math.exp(-dt * 2.6); look.y = Math.atan2(Math.sin(look.y), Math.cos(look.y)) * k; look.p *= k; if (Math.abs(look.y) < .002) look.y = 0; if (Math.abs(look.p) < .002) look.p = 0; };

/* ---------- small things every frame ---------- */
const nos = document.querySelector('.rb.nos'); let n0 = -1;
function tick() { requestAnimationFrame(tick); if (!race.classList.contains('on')) return; const want = (turn || INP.steer || 0) * 95; shown += (want - shown) * .35; wheel.style.transform = `rotate(${shown.toFixed(1)}deg)`; const W = REAL.world, n = Math.round(((W && W.car && W.car.nitro) ?? (R && R.player.nitro) ?? 1) * 50) / 50; if (n !== n0) { n0 = n; nos.style.setProperty('--n', n); } } requestAnimationFrame(tick);

/* ---------- start page ---------- */
$1('credBtn').addEventListener('click', () => $1('credBox').classList.add('on')); $1('credX').addEventListener('click', () => $1('credBox').classList.remove('on'));
const tip = document.createElement('div'); tip.id = 'turnTip'; tip.innerHTML = '<i><svg viewBox="0 0 64 64" fill="none" stroke="#fff" stroke-width="4"><rect x="6" y="18" width="52" height="28" rx="6" fill="#16202f"/><path d="M12 27v10" stroke="#2de2ff"/></svg></i><span>Hold your phone sideways</span>'; $1('ui').appendChild(tip);
if (VIEW.rot) { tip.classList.add('on'); setTimeout(() => tip.classList.remove('on'), 6000); addEventListener('pointerdown', () => setTimeout(() => tip.classList.remove('on'), 900), { once: true }); }
document.documentElement.classList.toggle('arrows', save.settings.steer === 'arrows');

/* ---------- full screen: a browser allows it only on a tap ---------- */
const D_ = document.documentElement, home = matchMedia('(display-mode: fullscreen),(display-mode: standalone)').matches || navigator.standalone, req = D_.requestFullscreen || D_.webkitRequestFullscreen, inFs = () => document.fullscreenElement || document.webkitFullscreenElement; let left = 0;
const canFs = PHONE && !home && !!req && (document.fullscreenEnabled || document.webkitFullscreenEnabled); const mark = () => D_.classList.toggle('canfs', canFs && !inFs());
async function full() { if (!canFs || inFs()) return; try { await req.call(D_, { navigationUI: 'hide' }); } catch (e) { return; } try { await screen.orientation.lock('landscape'); } catch (e) {} }
mark(); for (const n of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(n, () => { mark(); if (!inFs()) left = performance.now(); setTimeout(() => dispatchEvent(new Event('resize')), 200); });
for (const b of document.querySelectorAll('.ico.fs')) b.addEventListener('click', full);
// Play, a race or the city opens it; in the game any later tap brings it back
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-city],[data-start],[data-free],[data-act=again],#fAct')) { gear(0); full(); } }, true);
race.addEventListener('pointerup', () => { if (canFs && !inFs() && performance.now() - left > 1500) full(); });
