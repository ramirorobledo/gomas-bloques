// Pantalla de Blast: arrastrar piezas de la charola al tablero.
import { BlastGame, N, moveLimit } from './blast-engine.js?v=4';
import { drawTile, fit, COLORS } from './draw.js?v=4';
import { play, buzz, unlock } from './sound.js?v=4';

const $ = (id) => document.getElementById(id);
const board = $('bBoard'), floater = $('bDrag');
const slots = [...document.querySelectorAll('.slot')];

let g = null;            // BlastGame
let opts = {};
let playing = false;
let endAt = 0, left = 0; // reloj (solo contra amigos)
let goAt = 0, moveAt = 0; // aguante: inicio de la partida y límite de la jugada
let px = 40, cell = 40, dpr = 1, tray = 12;
let drag = null;
let fx = [];
let dirty = true;
let shown = 0;

export function start(o) {
  opts = o;
  g = new BlastGame({ seed: o.seed });
  playing = false;
  endAt = 0;
  left = o.seconds || (o.endure ? moveLimit(0) : 0);
  fx = [];
  shown = 0;
  cancelDrag();
  renderClock();
  $('bToast').classList.remove('on');
  dirty = true;
}
export function go() {
  playing = true;
  goAt = Date.now();
  if (opts.seconds) endAt = goAt + opts.seconds * 1000;
  resetMove();
}
function resetMove() {
  if (opts.endure) moveAt = Date.now() + moveLimit((Date.now() - goAt) / 1000) * 1000;
}

function dropStone() {
  if (!g.stone()) return;
  play('garbage');
  buzz(40);
  if (drag?.at && !g.fits(drag.p, drag.at.x, drag.at.y)) drag.at = null;
  dirty = true;
  resetMove();
  opts.onPlace?.();
  if (g.over) finish('full');
}

export function pause(on) { playing = !on; if (on) cancelDrag(); }
export function stop() { playing = false; cancelDrag(); g = null; }
export function halt() { playing = false; cancelDrag(); dirty = true; }
export const game = () => g;
export const timeLeft = () => left;

export function toast(text) {
  const t = $('bToast');
  t.textContent = text;
  t.classList.remove('on');
  void t.offsetWidth;
  t.classList.add('on');
}

export function layout() {
  if (!g) return;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = $('bWell').getBoundingClientRect();
  px = Math.max(16, Math.floor(((Math.min(r.width, r.height) - 8) / N) * dpr));
  cell = px / dpr;
  fit(board, px * N, px * N);
  board.style.width = board.style.height = `${cell * N}px`;
  const s = slots[0].getBoundingClientRect();
  tray = Math.max(6, Math.floor(Math.min(s.width / 5.3, s.height / 5.3, cell * 0.62) * dpr));
  for (const el of slots) {
    const cv = el.firstElementChild;
    fit(cv, tray * 5, tray * 5);
    cv.style.width = cv.style.height = `${(tray * 5) / dpr}px`;
  }
  dirty = true;
}

function renderClock() {
  const c = $('bClock');
  c.hidden = !opts.seconds && !opts.endure;
  const s = Math.max(0, Math.ceil(left));
  const text = opts.endure ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (c.textContent !== text) {
    if (playing && !opts.endure && s <= 5 && s > 0) play('tick');
    c.textContent = text;
  }
  c.classList.toggle('soon', s <= (opts.endure ? 3 : 15));
}

function render(now) {
  const c = board.getContext('2d');
  c.fillStyle = '#0a1233';
  c.fillRect(0, 0, px * N, px * N);
  c.fillStyle = '#141f4c';
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) c.fillRect(x * px + 1, y * px + 1, px - 2, px - 2);

  const hot = drag?.at ? g.linesWith(drag.p, drag.at.x, drag.at.y) : null;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const t = g.grid[y][x];
    if (t) drawTile(c, t, x * px, y * px, px);
  }
  if (drag?.at) {
    c.globalAlpha = 0.45;
    for (const [x, y] of drag.p.cells) drawTile(c, drag.p.t, (drag.at.x + x) * px, (drag.at.y + y) * px, px);
    c.globalAlpha = 0.38;
    c.fillStyle = COLORS[drag.p.t][2];
    for (const r of hot.rows) c.fillRect(0, r * px, px * N, px);
    for (const k of hot.cols) c.fillRect(k * px, 0, px, px * N);
    c.globalAlpha = 1;
  }
  for (const f of fx) {
    const k = Math.min(1, Math.max(0, (now - f.at) / f.ms));
    if (k >= 1) continue;
    const s = Math.max(1, Math.round(px * (1 - k * k)));
    c.globalAlpha = 1 - k * 0.6;
    c.drawImage(f.img, 0, 0, px, px, f.x * px + (px - s) / 2, f.y * px + (px - s) / 2, s, s);
  }
  c.globalAlpha = 1;
  if (g.over || (opts.seconds && left <= 0)) { c.fillStyle = 'rgba(10,18,51,.5)'; c.fillRect(0, 0, px * N, px * N); }

  slots.forEach((el, i) => {
    const cv = el.firstElementChild, tc = cv.getContext('2d'), p = g.tray[i];
    tc.clearRect(0, 0, cv.width, cv.height);
    if (!p || drag?.i === i) return;
    tc.globalAlpha = g.fitsAnywhere(p) ? 1 : 0.35;
    const ox = Math.floor((cv.width - p.w * tray) / 2), oy = Math.floor((cv.height - p.h * tray) / 2);
    for (const [x, y] of p.cells) drawTile(tc, p.t, ox + x * tray, oy + y * tray, tray);
    tc.globalAlpha = 1;
  });
}

export function frame(now) {
  if (!g) return;
  if (playing && endAt) {
    left = (endAt - Date.now()) / 1000;
    renderClock();
    if (left <= 0) finish('time');
  }
  if (playing && opts.endure) {
    left = (moveAt - Date.now()) / 1000;
    renderClock();
    if (left <= 0) dropStone();
  }
  if (shown !== g.score) {
    const d = g.score - shown;
    shown += Math.sign(d) * Math.max(1, Math.ceil(Math.abs(d) / 8));
    if (d < 0) shown = g.score;
    $('bScore').textContent = shown.toLocaleString('es-MX');
  } else if (!shown) $('bScore').textContent = '0';
  if (dirty || fx.length) {
    dirty = false;
    fx = fx.filter((f) => now - f.at < f.ms);
    render(now);
  }
}

function finish(why) {
  halt();
  opts.onOver?.(why);
}

/* ---------- Arrastre ---------- */

function cancelDrag() {
  drag = null;
  floater.hidden = true;
  dirty = true;
}

function moveDrag(e) {
  const { p, lift } = drag;
  const w = p.w * cell, h = p.h * cell;
  const x = e.clientX - w / 2, y = e.clientY - h - lift;
  floater.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  const b = drag.rect;
  const fx0 = (x - b.left) / cell, fy0 = (y - b.top) / cell;
  // La casilla libre más cercana, con algo de tolerancia para el dedo
  let best = null, dist = 0.95;
  for (let gy = Math.floor(fy0); gy <= Math.floor(fy0) + 1; gy++) for (let gx = Math.floor(fx0); gx <= Math.floor(fx0) + 1; gx++) {
    const d = Math.hypot(gx - fx0, gy - fy0);
    if (d < dist && g.fits(p, gx, gy)) { best = { x: gx, y: gy }; dist = d; }
  }
  if (best?.x !== drag.at?.x || best?.y !== drag.at?.y) { drag.at = best; dirty = true; }
}

slots.forEach((el, i) => {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    unlock();
    const p = g?.tray[i];
    if (drag || !playing || !p) return;
    try { el.setPointerCapture(e.pointerId); } catch { /* nada */ }
    // Con el dedo, la pieza va un poco arriba para que no la tape
    drag = { id: e.pointerId, i, p, at: null, rect: board.getBoundingClientRect(), lift: e.pointerType === 'mouse' ? -(p.h * cell) / 2 : 44 };
    const c = fit(floater, p.w * px, p.h * px);
    c.clearRect(0, 0, floater.width, floater.height);
    for (const [x, y] of p.cells) drawTile(c, p.t, x * px, y * px, px);
    floater.style.width = `${p.w * cell}px`;
    floater.style.height = `${p.h * cell}px`;
    floater.hidden = false;
    play('rotate');
    moveDrag(e);
    dirty = true;
  });
  el.addEventListener('pointermove', (e) => { if (drag?.id === e.pointerId) moveDrag(e); });
  el.addEventListener('pointerup', (e) => {
    if (drag?.id !== e.pointerId) return;
    moveDrag(e);
    const { at, i: n } = drag;
    cancelDrag();
    if (at) drop(n, at); else play('hold');
  });
  const lost = (e) => { if (drag?.id === e.pointerId) cancelDrag(); };
  el.addEventListener('pointercancel', lost);
  el.addEventListener('lostpointercapture', lost);
});

function drop(i, at) {
  const p = g.tray[i];
  const r = g.place(i, at.x, at.y);
  if (!r) return;
  play('drop');
  buzz(r.n ? 40 : 12);
  if (r.n) {
    play('clear', Math.min(4, r.n));
    const now = performance.now();
    for (const [x, y, t] of r.cleared) {
      const img = document.createElement('canvas');
      drawTile(fit(img, px, px), t, 0, 0, px);
      fx.push({ x, y, img, at: now + (Math.abs(x - at.x) + Math.abs(y - at.y)) * 22, ms: 260 });
    }
    const text = [`+${r.points}`];
    if (r.n > 1) text.push(`${r.n} líneas`);
    if (r.combo > 1) text.push(`Combo x${r.combo}`);
    if (r.perfect) text.push('¡Tablero limpio!');
    toast(text.join('\n'));
  }
  dirty = true;
  resetMove();
  opts.onPlace?.();
  if (g.over) finish('full');
}

$('blast').addEventListener('touchstart', (e) => { if (!e.target.closest('.mini')) e.preventDefault(); }, { passive: false });
new ResizeObserver(layout).observe($('bWell'));
