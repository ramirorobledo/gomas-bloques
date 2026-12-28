// Pantalla de Serpiente: mueve la serpiente propia, dibuja a las demás y lee los
// controles. Las otras llegan por la red, a destiempo; se dibujan un paso atrás
// para que avancen parejo aunque los avisos lleguen a tirones.
import { Snake, Arena, COLS, ROWS, DIRS, OPPOSITE, encode, decode, soloDelay, roomDelay } from './snake-engine.js?v=24';
import { fit, COLORS } from './draw.js?v=24';
import { play, buzz, unlock } from './sound.js?v=24';

const $ = (id) => document.getElementById(id);
const board = $('sBoard');
// Cada lugar tiene color y dibujo propios, para distinguirlas sin depender del color
const SKINS = ['S', 'O', 'J', 'T', 'L', 'I'].map((k) => COLORS[k]);
const DASHES = [[0, 1], [0.5, 0.5], [], [0, 0.5], [1, 1], null];
const SWIPE = 14;        // píxeles de dedo que ya cuentan como vuelta
const MAX_LAG = 4;       // pasos de atraso con que se dibuja a otra, cuando mucho

let opts = null;         // { me, solo, elapsed, onStep, onOver }
let arena = null;        // solo jugando solo
let mine = null;         // Snake propia
let actors = [];         // lo que se dibuja, por lugar
let food = [];           // [número, casilla]
let ate = [];            // números de mis últimas frutas
let playing = false;
let seen = 0;            // último cuadro recibido
let goAt = 0, nextAt = 0, lastFrame = 0;
let names = {};
let px = 16, bg = null;
let ghosts = [];         // serpientes que acaban de chocar
let want = null, wantAt = 0;
let swipe = null;
let dirty = true;

export function start(o) {
  opts = o;
  arena = o.solo ? new Arena({ ids: [o.me] }) : null;
  mine = null;
  actors = [];
  food = [];
  ate = [];
  seen = 0;
  playing = false;
  ghosts = [];
  names = {};
  want = swipe = null;
  $('sPlayers').replaceChildren();
  $('sToast').classList.remove('on');
  $('sCount').textContent = '';
  if (arena) apply(arena.frame());
  dirty = true;
}
export function go() {
  playing = true;
  const now = performance.now();
  if (!goAt || !opts.solo) goAt = now - (opts.elapsed || 0);
  nextAt = now + delay(now);
  lastFrame = now;
}
export function pause() { playing = false; }
export function halt() { playing = false; dirty = true; }
export function stop() { halt(); opts = arena = mine = null; actors = []; }
export const active = () => !!opts;
export const over = () => !!opts?.solo && !mine?.alive;

const delay = (now) => (opts.solo ? soloDelay(mine?.eaten || 0) : roomDelay(now - goAt));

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
  if (!opts) return;
  const box = $('sPlayers');
  box.classList.toggle('solo', !!opts.solo);
  actors.forEach((a, i) => {
    if (!box.children[i]) {
      const n = document.createElement('p');
      n.append(document.createElement('i'), document.createElement('span'), document.createElement('b'));
      n.firstChild.style.background = SKINS[i][0];
      box.append(n);
    }
    const n = box.children[i];
    const [, name, count] = n.children;
    a.name = opts.solo ? 'Frutas' : a.id === opts.me ? 'Tú' : names[a.id] || a.name || 'Se fue';
    if (name.textContent !== a.name) name.textContent = a.name;
    if (count.textContent !== String(a.eaten)) count.textContent = a.eaten;
    n.classList.toggle('out', !a.alive && !opts.solo);
  });
}

/* ---------- Partida ---------- */

// Un actor recuerda por dónde pasó (path) y qué tan atrás va su dibujo (lag, en pasos)
function place(a, body) {
  const m = a.path ? body.indexOf(a.body[0]) : -1;
  if (m < 0 || m > MAX_LAG + 2) Object.assign(a, { path: body, lag: 0, len: body.length });
  else if (m) {
    a.path = [...body.slice(0, m), ...a.path].slice(0, body.length + MAX_LAG + 2);
    a.lag = Math.min(MAX_LAG, a.lag + m);
  }
  a.body = body;
}

function fall(a) {
  if (!a?.alive) return;
  a.alive = false;
  if (a.path) ghosts.push({ ...a, at: performance.now() });
  dirty = true;
}

// La propia chocó, o la sala avisa que quedó fuera
export function crash() {
  const a = actors.find((q) => q.id === opts?.me);
  if (!a?.alive) return;
  if (mine) mine.alive = false;
  fall(a);
  play('ko');
  buzz(80);
  renderPlayers();
  if (opts.solo) playing = false;
  opts.onOver?.(a.eaten);
}

// Llega de la sala cómo van todos y dónde hay fruta
export function apply(f) {
  if (!opts || !Array.isArray(f.s) || !Array.isArray(f.f) || !(f.n > seen)) return;
  seen = f.n;
  food = f.f.filter((q) => Array.isArray(q) && !ate.includes(q[0]));
  f.s.slice(0, SKINS.length).forEach((s, i) => {
    const a = (actors[i] ||= { id: s.id, skin: i, eaten: 0, alive: true });
    const body = decode(s.b);
    if (s.id === opts.me) {
      // La mía la llevo yo; de la sala solo tomo dónde empieza
      if (mine || body.length < 2) return;
      a.eaten = Math.max(0, Math.floor(+s.e) || 0);
      mine = new Snake(body, a.eaten);
      place(a, body);
      return;
    }
    if (!a.alive) return;
    if (!body.length) { if (a.path) play('garbage'); return fall(a); }
    a.eaten = Math.max(0, Math.floor(+s.e) || 0);
    place(a, body);
  });
  // Alguien ya estaba en la casilla a la que llegué
  if (playing && mine?.alive && actors.some((a) => a.id !== opts.me && a.alive && a.body.includes(mine.body[0]))) crash();
  renderPlayers();
  dirty = true;
}

function step() {
  const walls = new Set();
  for (const a of actors) if (a.id !== opts.me && a.alive) for (const c of a.body.slice(0, -1)) walls.add(c);
  const got = mine.step(walls, food.map((f) => f[1]));
  if (!mine.alive) return crash();
  const a = actors.find((q) => q.id === opts.me);
  a.lag = 0;
  place(a, [...mine.body]);
  if (got !== null) {
    ate = [food.find((f) => f[1] === got)[0], ...ate].slice(0, 8);
    food = food.filter((f) => f[1] !== got);
    a.eaten = mine.eaten;
    play('eat');
    buzz(12);
    renderPlayers();
  }
  const m = { b: encode(mine.body), e: mine.eaten, a: ate };
  if (!arena) return opts.onStep(m);
  arena.take(opts.me, m);
  if (got !== null) apply(arena.frame());
}

export function frame(now) {
  if (!opts || !actors.length) return;
  const dt = Math.min(200, Math.max(0, now - lastFrame));
  lastFrame = now;
  if (playing) {
    // Si la página estuvo dormida sigue desde donde iba; un tropiezo corto sí se repone
    if (now - nextAt > 600) nextAt = now;
    while (playing && mine?.alive && now >= nextAt) { step(); if (opts) nextAt += delay(now); }
    if (!opts) return;
    const ms = delay(now);
    for (const a of actors) {
      if (!a.alive || !a.path) continue;
      // A las demás se les acerca o aleja un poco el paso para rondar un paso de atraso
      const pace = a.id === opts.me ? 1 : Math.min(2.2, Math.max(0.6, 1 + (a.lag - 1) * 0.6));
      a.lag = a.id === opts.me ? Math.min(1, Math.max(0, (nextAt - now) / ms)) : Math.max(0, a.lag - (dt / ms) * pace);
      a.len = Math.min(a.body.length, a.len + (dt / ms) * pace);
    }
  }
  ghosts = ghosts.filter((g) => now - g.at < 800);
  if (dirty || playing || ghosts.length) { dirty = false; if (bg) render(now); }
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
// Punto del camino a k pasos de la cabeza
function along(path, k) {
  const i = Math.min(path.length - 1, Math.floor(k));
  const p = pos(path[i]), q = pos(path[Math.min(path.length - 1, i + 1)]);
  const f = Math.min(1, k - i);
  return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
}

function drawSnake(c, a, isMine) {
  const [base, dark, light] = SKINS[a.skin];
  const { path } = a;
  const end = Math.min(path.length - 1, a.lag + a.len - 1);
  const head = along(path, a.lag);
  const pts = [head];
  for (let i = Math.floor(a.lag) + 1; i < end; i++) pts.push(pos(path[i]));
  pts.push(along(path, end));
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
  const dash = DASHES[a.skin];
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
  const i = Math.min(path.length - 2, Math.max(0, Math.ceil(a.lag) - 1));
  let dx = Math.sign((path[i] % COLS) - (path[i + 1] % COLS)), dy = Math.sign(Math.floor(path[i] / COLS) - Math.floor(path[i + 1] / COLS));
  if (isMine && want && performance.now() - wantAt < 350) [dx, dy] = DIRS[want];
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
  for (const f of food) drawFruit(c, f[1]);
  for (const g of ghosts) {
    // Parpadea y se desvanece donde chocó
    const t = (now - g.at) / 800;
    c.globalAlpha = Math.max(0, 1 - t) * (Math.floor(t * 8) % 2 ? 0.4 : 0.99);
    drawSnake(c, g, false);
    c.globalAlpha = 1;
  }
  const live = actors.filter((a) => a.alive && a.path);
  for (const a of live) drawSnake(c, a, a.id === opts.me);
  // Al arrancar se dice cuál es la de cada quien
  if (!opts.solo && (!playing || now - goAt < 1500) && !$('panel').dataset.end) {
    c.font = `${Math.round(px * 1.05)}px "Lilita One", sans-serif`;
    c.textAlign = 'center';
    c.lineWidth = px * 0.3;
    c.strokeStyle = '#0a1233';
    for (const a of live) {
      const [x, y] = along(a.path, a.lag);
      const up = a.body[0] < a.body.at(-1);
      const half = c.measureText(a.name).width / 2 + px * 0.2;
      const tx = Math.min(board.width - half, Math.max(half, x)), ty = y + (up ? -px * 1.1 : px * 1.9);
      c.strokeText(a.name, tx, ty);
      c.fillStyle = SKINS[a.skin][2];
      c.fillText(a.name, tx, ty);
    }
  }
}

/* ---------- Controles ---------- */

export function turn(d) {
  if (!opts || !mine?.alive || !$('panel').hidden) return;
  if (mine.turn(d)) { want = d; wantAt = performance.now(); dirty = true; }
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
