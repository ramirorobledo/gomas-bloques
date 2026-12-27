// Pantalla de Serpiente: dibuja la arena y lee los controles. Jugando solo
// lleva la partida aquí; en sala la lleva el celular de quien la creó.
import { SnakeGame, COLS, ROWS, DIRS, decode } from './snake-engine.js?v=22';
import { fit, COLORS } from './draw.js?v=22';
import { play, buzz, unlock } from './sound.js?v=22';

const $ = (id) => document.getElementById(id);
const board = $('sBoard');
// Cada lugar tiene color y dibujo propios, para distinguirlas sin depender del color
const SKINS = ['S', 'O', 'J', 'T', 'L', 'I'].map((k) => COLORS[k]);
const DASHES = [[0, 1], [0.5, 0.5], [], [0, 0.5], [1, 1], null];
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const SWIPE = 14;        // píxeles de dedo que ya cuentan como vuelta

let opts = null;         // { me, solo, onTurn, onOver }
let sim = null;          // solo jugando solo
let playing = false;
let view = null;         // último cuadro recibido
let since = 0, simAt = 0, ms = 170;
let names = {};
let px = 16, bg = null;
let ghosts = [];         // serpientes que acaban de chocar
let want = null, wantAt = 0;
let swipe = null;
let dirty = true;

export function start(o) {
  opts = o;
  sim = o.solo ? new SnakeGame({ ids: [o.me] }) : null;
  playing = false;
  view = null;
  ghosts = [];
  names = {};
  want = swipe = null;
  $('sPlayers').replaceChildren();
  $('sToast').classList.remove('on');
  $('sCount').textContent = '';
  if (sim) apply(sim.frame());
  dirty = true;
}
export function go() { playing = true; simAt = performance.now(); if (!sim) since = simAt; }
export function pause() { playing = false; }
export function halt() { playing = false; dirty = true; }
export function stop() { halt(); opts = sim = view = null; }
export const active = () => !!opts;
export const over = () => !!sim && !sim.alive.length;

export function toast(text) {
  const t = $('sToast');
  t.textContent = text;
  t.classList.remove('on');
  void t.offsetWidth;
  t.classList.add('on');
}

export function setPlayers(list) {
  names = Object.fromEntries(list.map((p) => [p.id, p.name]));
  renderPlayers();
}

function renderPlayers() {
  if (!view) return;
  const box = $('sPlayers');
  box.classList.toggle('solo', !!opts.solo);
  while (box.children.length < view.s.length) {
    const n = document.createElement('p');
    n.append(document.createElement('i'), document.createElement('span'), document.createElement('b'));
    n.firstChild.style.background = SKINS[box.children.length % SKINS.length][0];
    box.append(n);
  }
  view.s.forEach((s, i) => {
    const n = box.children[i];
    const [, name, count] = n.children;
    if (s.name === undefined || names[s.id]) s.name = opts.solo ? 'Frutas' : s.id === opts.me ? 'Tú' : names[s.id] || s.name || 'Se fue';
    if (name.textContent !== s.name) name.textContent = s.name;
    if (count.textContent !== String(s.e)) count.textContent = s.e;
    n.classList.toggle('out', !s.body.length && !opts.solo);
  });
}

// Llega un paso nuevo de la partida
export function apply(f) {
  if (!opts || !Array.isArray(f.s) || (view && f.n <= view.n)) return;
  const old = view;
  const follows = old && f.n === old.n + 1;
  const now = performance.now();
  view = {
    n: f.n,
    food: decode(f.f),
    s: f.s.slice(0, SKINS.length).map((s, i) => {
      const body = decode(s.b);
      const was = old?.s[i];
      if (was?.body.length && !body.length) {
        ghosts.push({ body: was.body, skin: i, at: now });
        if (s.id === opts.me) { play('ko'); buzz(80); } else play('garbage');
      }
      const eaten = Math.max(0, Math.floor(+s.e) || 0);
      if (was && eaten > was.e && s.id === opts.me) { play('eat'); buzz(12); }
      const tail = follows && was?.body.length === body.length ? was.body.at(-1) : body.at(-1);
      return { id: s.id, e: eaten, body, tail, name: was?.name };
    }),
  };
  ms = Math.min(500, Math.max(60, +f.ms || 170));
  since = now;
  dirty = true;
  if (!opts.solo && $('sCount').textContent === WAITING) $('sCount').textContent = '';
  renderPlayers();
}

/* ---------- Dibujo ---------- */

export function layout() {
  if (!opts) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = $('sWell').getBoundingClientRect();
  px = Math.max(8, Math.floor(Math.min((r.width - 6) / COLS, (r.height - 6) / ROWS) * dpr));
  fit(board, px * COLS, px * ROWS);
  board.style.width = `${(px * COLS) / dpr}px`;
  board.style.height = `${(px * ROWS) / dpr}px`;
  bg = document.createElement('canvas');
  const c = fit(bg, board.width, board.height);
  c.fillStyle = '#0a1233';
  c.fillRect(0, 0, bg.width, bg.height);
  c.fillStyle = '#141f4c';
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if ((x + y) % 2) c.fillRect(x * px, y * px, px, px);
  dirty = true;
}

const pos = (i) => [((i % COLS) + 0.5) * px, (Math.floor(i / COLS) + 0.5) * px];
const mix = (a, b, k) => { const p = pos(a), q = pos(b); return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]; };

function drawSnake(c, body, tail, skin, k, mine) {
  const [base, dark, light] = SKINS[skin];
  const neck = body[1] ?? body[0];
  const head = mix(neck, body[0], k);
  const pts = [head, ...body.slice(1).map(pos), mix(tail, body.at(-1), k)];
  const line = (w, color) => {
    c.lineWidth = w * px;
    c.strokeStyle = color;
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
    c.stroke();
  };
  c.lineCap = c.lineJoin = 'round';
  line(0.9, dark);
  line(0.7, base);
  const dash = DASHES[skin];
  if (dash) {
    c.setLineDash(dash.map((d) => d * px));
    line(0.2, light);
    c.setLineDash([]);
  }
  // Cabeza, con los ojos hacia donde va; la tuya voltea en cuanto lo pides
  const [hx, hy] = head;
  c.fillStyle = dark;
  c.beginPath(); c.arc(hx, hy, px * 0.58, 0, 7); c.fill();
  c.fillStyle = base;
  c.beginPath(); c.arc(hx, hy, px * 0.48, 0, 7); c.fill();
  let dx = Math.sign((body[0] % COLS) - (neck % COLS)), dy = Math.sign(Math.floor(body[0] / COLS) - Math.floor(neck / COLS));
  if (mine && want && performance.now() - wantAt < 350) [dx, dy] = DIRS[want];
  for (const side of [-1, 1]) {
    const ex = hx + (dx * 0.14 - dy * 0.24 * side) * px, ey = hy + (dy * 0.14 + dx * 0.24 * side) * px;
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(ex, ey, px * 0.19, 0, 7); c.fill();
    c.fillStyle = '#0a1233';
    c.beginPath(); c.arc(ex + dx * px * 0.07, ey + dy * px * 0.07, px * 0.1, 0, 7); c.fill();
  }
}

function drawFruit(c, i) {
  const [x, y] = pos(i);
  c.fillStyle = '#8b1f20';
  c.beginPath(); c.arc(x, y + px * 0.06, px * 0.4, 0, 7); c.fill();
  c.fillStyle = '#e4574a';
  c.beginPath(); c.arc(x, y + px * 0.02, px * 0.36, 0, 7); c.fill();
  c.fillStyle = '#ffd2c4';
  c.beginPath(); c.arc(x - px * 0.13, y - px * 0.1, px * 0.09, 0, 7); c.fill();
  c.fillStyle = '#8fdc7c';
  c.beginPath(); c.ellipse(x + px * 0.12, y - px * 0.38, px * 0.17, px * 0.09, -0.5, 0, 7); c.fill();
}

function render(now) {
  const c = board.getContext('2d');
  c.drawImage(bg, 0, 0);
  const k = view.n ? Math.min(1, (now - since) / ms) : 1;
  for (const f of view.food) drawFruit(c, f);
  for (const g of ghosts) {
    // Parpadea y se desvanece donde chocó
    const t = (now - g.at) / 800;
    c.globalAlpha = Math.max(0, 1 - t) * (Math.floor(t * 8) % 2 ? 0.4 : 1);
    drawSnake(c, g.body, g.body.at(-1), g.skin, 1, false);
    c.globalAlpha = 1;
  }
  view.s.forEach((s, i) => { if (s.body.length) drawSnake(c, s.body, s.tail, i, k, s.id === opts.me); });
  // Al arrancar se dice cuál es la de cada quien
  if (!opts.solo && view.n < 10) {
    c.font = `${Math.round(px * 1.05)}px "Lilita One", sans-serif`;
    c.textAlign = 'center';
    c.lineWidth = px * 0.3;
    c.strokeStyle = '#0a1233';
    view.s.forEach((s, i) => {
      if (!s.body.length) return;
      const [x, y] = pos(s.body[0]);
      const up = s.body[0] < s.body.at(-1);
      const text = s.name || '';
      const half = c.measureText(text).width / 2 + px * 0.2;
      const tx = Math.min(board.width - half, Math.max(half, x)), ty = y + (up ? -px * 1.1 : px * 1.9);
      c.strokeText(text, tx, ty);
      c.fillStyle = SKINS[i][2];
      c.fillText(text, tx, ty);
    });
  }
}

const WAITING = 'Esperando señal…';
export function frame(now) {
  if (!opts || !view) return;
  if (sim && playing) {
    if (now - simAt >= ms) {
      // Si el celular se atoró, no se brinca pasos
      simAt = now - simAt > ms * 2 ? now : simAt + ms;
      sim.step();
      apply(sim.frame());
      if (!sim.alive.length) { playing = false; opts.onOver?.(sim.snakes[0].eaten); }
    }
  }
  if (!sim && playing && now - since > 2500) {
    since = now;
    $('sCount').className = 'word';
    $('sCount').textContent = WAITING;
  }
  ghosts = ghosts.filter((g) => now - g.at < 800);
  if (dirty || playing || ghosts.length) { dirty = false; if (bg) render(now); }
}

/* ---------- Controles ---------- */

export function turn(d) {
  if (!opts || !view || !$('panel').hidden) return;
  const me = view.s.find((s) => s.id === opts.me);
  if (!me?.body.length) return;
  const [a, b] = me.body;
  const now = Object.keys(DIRS).find((q) => a - b === DIRS[q][1] * COLS + DIRS[q][0]);
  if (d !== OPPOSITE[now] || (want && performance.now() - wantAt < 350)) { want = d; wantAt = performance.now(); dirty = true; }
  if (sim) sim.turn(opts.me, d); else opts.onTurn(d);
}

// Se desliza en cualquier parte, y se puede seguir girando sin levantar el dedo
const area = $('snake');
area.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) return;
  e.preventDefault();
  unlock();
  if (swipe) return;
  try { area.setPointerCapture(e.pointerId); } catch { /* nada */ }
  swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, d: null };
});
area.addEventListener('pointermove', (e) => {
  if (swipe?.id !== e.pointerId) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE) return;
  const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
  swipe.x = e.clientX;
  swipe.y = e.clientY;
  if (d === swipe.d) return;
  swipe.d = d;
  turn(d);
});
const end = (e) => { if (swipe?.id === e.pointerId) swipe = null; };
area.addEventListener('pointerup', end);
area.addEventListener('pointercancel', end);
area.addEventListener('lostpointercapture', end);
for (const b of document.querySelectorAll('#sPad button')) {
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    unlock();
    b.classList.add('on');
    turn(b.dataset.d);
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, () => b.classList.remove('on'));
}
area.addEventListener('touchstart', (e) => { if (!e.target.closest('.mini')) e.preventDefault(); }, { passive: false });
new ResizeObserver(layout).observe($('sWell'));
