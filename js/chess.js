// Pantalla de Ajedrez: tablero, piezas, controles y la espera de la computadora.
import { replay, name, from, to, promo, uci, P, N, B, R, Q, K } from './chess-engine.js?v=24';
import { play as sound, buzz, unlock } from './sound.js?v=24';

const $ = (id) => document.getElementById(id);
const board = $('cBoard');
const NAMES = ['', 'peón', 'caballo', 'alfil', 'torre', 'dama', 'rey'];
const VALUE = [0, 1, 3, 3, 5, 9, 0];
const LEVEL_NAMES = { facil: 'Fácil', medio: 'Medio', dificil: 'Difícil' };
const BASE = '<path d="M10 39.5v-2.6A3.4 3.4 0 0 1 13.4 33.5h18.2a3.4 3.4 0 0 1 3.4 3.4v2.6z"/>';
const SHAPES = {
  [P]: '<path d="M18.6 21h7.8c.4 5.5 2.6 9 5 12.5H13.6c2.4-3.5 4.6-7 5-12.5z"/><circle cx="22.5" cy="14.6" r="6.6"/>',
  [N]: '<path d="M13.5 33.5c-.4-6 2.6-9.4 7-12.8-2.6.2-4.4 1.4-6 3.3-1.9 2.2-5.7 1.3-5.7-1.9 0-3.3 4.4-5.3 5.4-9.4.4-1.8 1.3-3 2.5-4l.6-4.7 4.9 3.2c8.6.6 13.3 7.3 13.3 16.3 0 4-.9 7-.9 10z"/><path class="ink" d="M27 11.5c3.3 2.6 4.7 6.4 4.7 11"/><circle class="dot" cx="18.6" cy="13.5" r="1.5"/>',
  [B]: '<path d="M18 26h9c.4 3 2.2 5.3 4.2 7.5H13.8c2-2.2 3.8-4.5 4.2-7.5z"/><path d="M22.5 8.5c5.4 3.9 8 7.6 8 11.7 0 3.2-1.9 5.3-4.2 6.3h-7.6c-2.3-1-4.2-3.1-4.2-6.3 0-4.1 2.6-7.8 8-11.7z"/><circle cx="22.5" cy="7" r="2.7"/><path class="ink" d="M25.8 14.5l-4.6 5.3"/>',
  [R]: '<path d="M15 19.5h15l1.8 14H13.2z"/><path d="M11.5 7.5h5.3v3.6h3.2V7.5h5v3.6h3.2V7.5h5.3v8.3L30.3 20H14.7l-3.2-4.2z"/>',
  [Q]: '<path d="M8.5 13.5l6.3 5.7 2.7-9 5 7.5 5-7.5 2.7 9 6.3-5.7-4.7 20H13.2z"/><circle cx="8.3" cy="12.3" r="2.5"/><circle cx="17.3" cy="8.6" r="2.5"/><circle cx="27.7" cy="8.6" r="2.5"/><circle cx="36.7" cy="12.3" r="2.5"/><path class="ink" d="M13.8 28.3h17.4"/>',
  [K]: '<path class="cross" d="M22.5 3.5v9M18.7 7.2h7.6"/><path d="M22.5 17.5c2-5.5 13-6 13 1.7 0 5-3.8 8.3-4.5 14.3H14c-.7-6-4.5-9.3-4.5-14.3 0-7.7 11-7.2 13-1.7z"/><path d="M22.5 11.5c2.7 1.8 3.7 3.7 3.7 5.7 0 2.4-1.6 4.6-3.7 6.8-2.1-2.2-3.7-4.4-3.7-6.8 0-2 1-3.9 3.7-5.7z"/><path class="ink" d="M14.5 29h16"/>',
};
const svg = (p) => `<svg viewBox="0 0 45 45" aria-hidden="true">${SHAPES[Math.abs(p)]}${BASE}</svg>`;
const side = (p) => (p > 0 ? 'w' : 'b');

let opts = null;        // { me: 1, -1 o 0 (los dos aquí), level, online, onMove, onOver, onSave }
let game = null;
let flip = false;       // negras abajo
let pieces = new Map(); // casilla -> dibujo
let picked = -1, targets = [];
let drag = null;
let players = [];
let sent = null;        // mi jugada que la sala aún no confirma: { n, move, at }
let offer = null, away = null, note = '';
let worker = null, asked = 0, thinkTimer = 0, thinking = false;
let done = false;
let promoting = null;

/* ---------- Tablero ---------- */

const squares = new Map();
for (let i = 0; i < 64; i++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.tabIndex = -1;
  board.append(b);
}

const xy = (s) => (flip ? [7 - (s & 7), s >> 4] : [s & 7, 7 - (s >> 4)]);
const at = (x, y) => (flip ? y * 16 + 7 - x : (7 - y) * 16 + x);

function layBoard() {
  squares.clear();
  [...board.querySelectorAll('button')].forEach((b, i) => {
    const x = i & 7, y = i >> 3, s = at(x, y);
    squares.set(s, b);
    b.className = ((s >> 4) + s) & 1 ? 'light' : 'dark';
    b.dataset.s = s;
    b.dataset.file = y === 7 ? name(s)[0] : '';
    b.dataset.rank = x === 0 ? name(s)[1] : '';
  });
}

function setPiece(n, p) {
  n.className = `pc ${side(p)}`;
  n.dataset.p = p;
  n.innerHTML = svg(p);
}
function putAt(n, s) {
  const [x, y] = xy(s);
  n.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
}

// Deja el tablero igual a la partida; lo que ya está bien no se toca
function sync() {
  for (const [s, n] of pieces) if (+n.dataset.p !== game.board[s]) { n.remove(); pieces.delete(s); }
  for (let s = 0; s < 120; s++) {
    if (s & 0x88 || !game.board[s]) continue;
    let n = pieces.get(s);
    if (!n) { n = document.createElement('i'); setPiece(n, game.board[s]); pieces.set(s, n); board.append(n); }
    putAt(n, s);
  }
  mark();
}

function slide(a, b) {
  const n = pieces.get(a);
  if (!n) return;
  pieces.get(b)?.remove();
  pieces.delete(a);
  pieces.set(b, n);
  putAt(n, b);
}

// Mueve los dibujos de una jugada ya hecha
function show(move) {
  const a = from(move.m), b = to(move.m);
  if (move.taken && move.at !== b) { pieces.get(move.at)?.remove(); pieces.delete(move.at); }
  slide(a, b);
  if (Math.abs(move.piece) === K && Math.abs(b - a) === 2) { if (b > a) slide(b + 1, b - 1); else slide(b - 2, b + 1); }
  if (promo(move.m)) setPiece(pieces.get(b), promo(move.m) * Math.sign(move.piece));
  sync();
}

function mark() {
  const last = game.played.at(-1);
  const check = game.inCheck() ? game.kings[game.side > 0 ? 0 : 1] : -1;
  for (const [s, b] of squares) {
    const p = game.board[s];
    b.classList.toggle('last', !!last && (s === from(last.m) || s === to(last.m)));
    b.classList.toggle('picked', s === picked);
    b.classList.toggle('check', s === check);
    b.classList.toggle('go', targets.includes(s) && !p);
    b.classList.toggle('eat', targets.includes(s) && !!p);
    b.setAttribute('aria-label', `${name(s)}${p ? `, ${NAMES[Math.abs(p)]} ${Math.abs(p) === Q || Math.abs(p) === R ? (p > 0 ? 'blanca' : 'negra') : p > 0 ? 'blanco' : 'negro'}` : ''}${targets.includes(s) ? ', puede ir' : ''}`);
  }
}

/* ---------- Partida ---------- */

export function start(o) {
  stop();
  opts = o;
  game = replay(o.moves || []);
  flip = o.me < 0;
  done = false;
  $('chess').classList.toggle('facing', !o.me && !!o.facing);
  $('cUndo').hidden = !!o.online;
  $('cDraw').hidden = $('cResign').hidden = !o.online;
  $('cAgain').hidden = true;
  $('cToast').classList.remove('on');
  layBoard();
  sync();
  render();
  next();
}

export function stop() {
  clearTimeout(thinkTimer);
  asked++;
  worker?.terminate();
  worker = null;
  thinking = false;
  opts = game = sent = offer = away = drag = promoting = null;
  note = '';
  $('cPromo').hidden = true;
  for (const n of pieces.values()) n.remove();
  pieces = new Map();
  unpick();
}
export const active = () => !!opts;
export const over = () => done;
export const moves = () => game?.list() || [];
export function setFacing(on) { opts.facing = on; $('chess').classList.toggle('facing', on); }
export function setPlayers(list) { players = list; render(); }
export function setNote(t) { note = t; render(); }

export function toast(text) {
  const t = $('cToast');
  t.textContent = text;
  t.classList.remove('on');
  void t.offsetWidth;
  t.classList.add('on');
}

const myTurn = () => !!opts && !done && !game.result() && !promoting && (!opts.me || game.side === opts.me);

function after(move, quiet) {
  unpick();
  show(move);
  if (!quiet) {
    const check = game.inCheck();
    sound(check ? 'check' : move.taken ? 'take' : 'place');
    buzz(move.taken || check ? 25 : 10);
    if (check && !game.result()) toast('Jaque');
  }
  render();
}

function commit(text) {
  const move = game.play(text);
  if (!move) return;
  after(move);
  if (opts.online) {
    sent = { n: game.played.length - 1, move: text, at: Date.now() };
    opts.onMove(sent.n, text);
    render();
    return;
  }
  opts.onSave();
  next();
}

// Sin sala: revisa si acabó y, si toca, pone a pensar a la computadora
function next() {
  if (!opts || opts.online) return;
  const r = game.result();
  if (r) return end(r);
  if (opts.me && game.side !== opts.me) askComputer();
}

function end(r) {
  if (done) return;
  done = true;
  render();
  opts.onOver(r);
}

function askComputer() {
  const id = ++asked, began = performance.now(), played = game.list();
  thinking = true;
  render();
  const answer = (text) => {
    if (id !== asked) return;
    // Un respiro: si contesta al instante no se alcanza a ver qué movió
    thinkTimer = setTimeout(() => {
      if (id !== asked) return;
      thinking = false;
      commit(text);
    }, Math.max(0, 650 - (performance.now() - began)));
  };
  // Los navegadores viejos no permiten pensar aparte: ahí piensa en la misma página
  const here = async () => {
    const { think } = await import('./chess-ai.js?v=24');
    setTimeout(() => { if (id === asked) answer(think(played, opts.level)); }, 60);
  };
  try {
    if (!worker) worker = new Worker(new URL('./chess-worker.js?v=24', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { if (e.data.id === id) answer(e.data.move); };
    worker.onerror = () => { worker = null; if (id === asked) here(); };
    worker.postMessage({ id, played, level: opts.level });
  } catch { here(); }
}

export function undo() {
  if (!opts || opts.online || promoting || !canUndo()) return;
  clearTimeout(thinkTimer);
  asked++;
  worker?.terminate();
  worker = null;
  thinking = false;
  done = false;
  $('cAgain').hidden = true;
  game.undo();
  // Contra la computadora se regresa hasta que te vuelva a tocar
  if (opts.me && game.side !== opts.me) game.undo();
  unpick();
  sync();
  sound('move');
  render();
  opts.onSave();
}
const canUndo = () => game.played.length > (opts.me < 0 ? 1 : 0);

// Llega de la sala la lista completa de jugadas
export function apply(m) {
  if (!opts?.online || typeof m.moves !== 'string') return;
  const list = m.moves ? m.moves.split(' ') : [], mine = game.list();
  if (offer !== m.offer && m.offer && m.offer !== opts.id) sound('eat');
  offer = m.offer || null;
  away = m.away || null;
  let same = 0;
  while (same < list.length && list[same] === mine[same]) same++;
  if (sent && list.length > sent.n) sent = null;
  if (same === list.length && mine.length === same + 1 && sent) {
    // La mía va en camino; si tarda, se manda otra vez
    if (Date.now() - sent.at > 2500) { sent.at = Date.now(); opts.onMove(sent.n, sent.move); }
  } else if (same === mine.length) {
    const fresh = list.slice(same);
    fresh.forEach((t, i) => { const move = game.play(t); if (move) after(move, i < fresh.length - 1); });
  } else {
    game = replay(list);
    sent = null;
    unpick();
    sync();
  }
  render();
}

// Terminó la partida en línea
export function halt() {
  if (!opts) return;
  done = true;
  offer = away = null;
  promoting = null;
  $('cPromo').hidden = true;
  unpick();
  mark();
  render();
}
export const showAgain = () => { if (opts) $('cAgain').hidden = false; };

/* ---------- Letreros ---------- */

function bar(box, color) {
  const taken = game.played.filter((x) => x.taken && Math.sign(x.taken) === -color).map((x) => Math.abs(x.taken)).sort((a, b) => b - a);
  let lead = 0;
  for (let s = 0; s < 120; s++) if (!(s & 0x88)) lead += VALUE[Math.abs(game.board[s])] * Math.sign(game.board[s]) * color;
  const [dot, who, loot, plus] = box.children;
  dot.className = side(color);
  let label = color > 0 ? 'Blancas' : 'Negras';
  if (opts.online) {
    const p = players.find((q) => (q.id === opts.id) === (color === opts.me));
    label = p ? (p.id === opts.id ? 'Tú' : p.name) : 'Se fue';
  } else if (opts.me) label = color === opts.me ? 'Tú' : `Computadora · ${LEVEL_NAMES[opts.level]}`;
  if (who.textContent !== label) who.textContent = label;
  const key = taken.join('');
  if (loot.dataset.key !== key + color) { loot.dataset.key = key + color; loot.className = `loot ${side(-color)}`; loot.innerHTML = taken.map(svg).join(''); }
  plus.textContent = lead > 0 ? `+${lead}` : '';
  box.classList.toggle('turn', !done && !game.result() && game.side === color);
}

function render() {
  if (!opts || !game) return;
  bar($('cTop'), flip ? 1 : -1);
  bar($('cLow'), flip ? -1 : 1);
  const rival = players.find((p) => p.id !== opts.id)?.name || 'tu rival';
  const color = game.side > 0 ? 'blancas' : 'negras';
  let t = '';
  if (note) t = note;
  else if (done || game.result()) t = 'Partida terminada';
  else if (opts.online && away && away !== opts.id) t = `${rival} no está en la página`;
  else if (!opts.me) t = `Mueven ${color}`;
  else if (game.side === opts.me) t = game.inCheck() ? 'Estás en jaque' : 'Te toca';
  else t = thinking ? 'Pensando…' : `Le toca a ${rival}`;
  if ($('cStatus').textContent !== t) $('cStatus').textContent = t;
  $('cUndo').disabled = !canUndo();
  $('cDraw').disabled = $('cResign').disabled = done;
  const asks = opts.online && !done && offer;
  $('cDraw').textContent = asks === opts.id ? 'Empate ofrecido' : asks ? 'Aceptar empate' : 'Ofrecer empate';
  $('cDraw').classList.toggle('hot', !!asks && asks !== opts.id);
  $('cOffer').hidden = !asks || asks === opts.id;
  $('cOffer').textContent = `${rival} ofrece empate. Si mueves, sigue la partida.`;
}

/* ---------- Controles ---------- */

function unpick() { picked = -1; targets = []; }

function pick(s) {
  picked = s;
  targets = [...new Set(game.moves().filter((m) => from(m) === s).map(to))];
  mark();
}

function tryMove(a, b) {
  const list = game.moves().filter((m) => from(m) === a && to(m) === b);
  if (!list.length) return false;
  if (list.length === 1) { commit(uci(list[0])); return true; }
  promoting = { a, b };
  const color = game.side;
  $('cPromo').className = color < 0 && opts.facing && !opts.me ? 'upside' : '';
  $('cPromo').replaceChildren(...[Q, R, B, N].map((p) => {
    const n = document.createElement('button');
    n.type = 'button';
    n.className = side(color);
    n.setAttribute('aria-label', NAMES[p]);
    n.innerHTML = svg(p);
    n.onclick = () => { promoting = null; $('cPromo').hidden = true; commit(uci(list.find((m) => promo(m) === p))); };
    return n;
  }));
  $('cPromo').hidden = false;
  $('cPromo').firstChild.focus({ preventScroll: true });
  return true;
}

// Tocar pieza y destino, o arrastrar
function tap(s) {
  if (!myTurn()) return;
  if (picked >= 0 && targets.includes(s)) { tryMove(picked, s); return; }
  if (game.board[s] * game.side > 0 && s !== picked) pick(s); else { unpick(); mark(); }
}

const under = (e) => {
  const r = board.getBoundingClientRect(), u = r.width / 8;
  const x = Math.floor((e.clientX - r.left) / u), y = Math.floor((e.clientY - r.top) / u);
  return x < 0 || y < 0 || x > 7 || y > 7 ? -1 : at(x, y);
};

function cancelPromo() {
  if (!promoting) return false;
  promoting = null;
  $('cPromo').hidden = true;
  unpick();
  sync();
  return true;
}

board.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  unlock();
  if (cancelPromo() || drag || !myTurn()) return;
  const s = under(e);
  if (s < 0) return;
  if (game.board[s] * game.side > 0) {
    drag = { id: e.pointerId, s, x: e.clientX, y: e.clientY, was: picked === s, on: false, over: -1 };
    try { board.setPointerCapture(e.pointerId); } catch { /* nada */ }
    if (!drag.was) pick(s);
  } else tap(s);
});
board.addEventListener('pointermove', (e) => {
  if (drag?.id !== e.pointerId) return;
  const n = pieces.get(drag.s);
  if (!n) return;
  if (!drag.on) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
    drag.on = true;
    n.classList.add('held');
    if (picked !== drag.s) pick(drag.s);
  }
  const r = board.getBoundingClientRect(), u = r.width / 8;
  // Con el dedo, la pieza va un poco arriba para que no la tape
  const lift = e.pointerType === 'mouse' ? 0.5 : 0.95;
  n.style.transform = `translate(${e.clientX - r.left - u / 2}px, ${e.clientY - r.top - u * lift}px) scale(1.35)`;
  const s = under(e), hit = targets.includes(s) ? s : -1;
  if (hit !== drag.over) { squares.get(drag.over)?.classList.remove('over'); squares.get(hit)?.classList.add('over'); drag.over = hit; }
});
const drop = (e) => {
  if (drag?.id !== e.pointerId) return;
  const d = drag;
  drag = null;
  squares.get(d.over)?.classList.remove('over');
  pieces.get(d.s)?.classList.remove('held');
  if (!opts) return;
  if (!d.on) { if (d.was && e.type === 'pointerup') { unpick(); mark(); } return; }
  const s = under(e);
  if (e.type !== 'pointerup' || !myTurn() || s === d.s || !targets.includes(s) || !tryMove(d.s, s)) putAt(pieces.get(d.s) || document.createElement('i'), d.s);
};
board.addEventListener('pointerup', drop);
board.addEventListener('pointercancel', drop);
board.addEventListener('lostpointercapture', drop);
// Con teclado: flechas para moverse por el tablero y Entrar para elegir
board.addEventListener('click', (e) => { if (!e.detail && e.target.dataset.s) tap(+e.target.dataset.s); });
export function key(e) {
  if (e.code === 'Escape' && cancelPromo()) return true;
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
  if (!d || promoting) return false;
  const here = document.activeElement?.dataset?.s;
  const [x, y] = here === undefined || !board.contains(document.activeElement) ? [4, 6] : xy(+here).map((v, i) => Math.min(7, Math.max(0, v + d[i])));
  squares.get(at(x, y)).focus({ preventScroll: true });
  return true;
}
$('chess').addEventListener('touchstart', (e) => { if (!e.target.closest('header, #cActions, #cPromo')) e.preventDefault(); }, { passive: false });

export function layout() {
  if (!opts) return;
  const r = $('cWell').getBoundingClientRect();
  const u = Math.max(20, Math.floor(Math.min(r.width, r.height) / 8));
  board.style.width = board.style.height = `${u * 8}px`;
  board.style.setProperty('--u', `${u}px`);
}
new ResizeObserver(layout).observe($('cWell'));
