import { Game, HIDDEN, W } from './engine.js?v=3';
import { HostRoom, GuestRoom, cleanCode, cleanName, MAX_PLAYERS } from './net.js?v=3';
import * as draw from './draw.js?v=3';
import { play, buzz, unlock, soundOn, toggleSound } from './sound.js?v=3';

const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const load = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* modo privado */ } };

const MS_PER_LEVEL_VERSUS = 35000;
const SEND_MS = 110;

let room = null;
let players = [];
let game = null;         // partida local
let mode = 'solo';
let round = 0;
let running = false;     // el reloj del tablero avanza
let paused = false;
let screen = 'home';
let boards = {};         // tableros de los rivales
let fx = [];
let cell = 20, miniCell = 5, sideCell = 12;
let dirty = true;
let lastSent = '', lastSentAt = 0;
let countTimer, strayTimer;
let drag = null;
let wake = null;

/* ---------- Pantallas ---------- */

function show(name) {
  screen = name;
  for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== name;
  if (name === 'home') renderHome();
  if (name === 'game') layout();
  keepAwake();
  scrollTo(0, 0);
}

async function keepAwake() {
  try {
    if (screen === 'home') { await wake?.release(); wake = null; }
    else if (!document.hidden && (!wake || wake.released)) wake = await navigator.wakeLock?.request('screen');
  } catch { /* no disponible */ }
}

function renderHome() {
  draw.drawTitle($('title'), Math.min(innerWidth - 48, 368));
  renderVersion();
  const best = +load('bloques.record');
  $('best').textContent = best ? `Tu récord jugando solo: ${best.toLocaleString('es-MX')}` : '';
}

function panel(title, body, buttons) {
  $('pTitle').textContent = title;
  $('pBody').replaceChildren(...body.map((b) => (typeof b === 'string' ? el('p', b) : b)));
  $('pButtons').replaceChildren(...buttons.map(([text, fn, cls = '']) => {
    const b = el('button', text, `btn ${cls}`);
    if (fn) b.onclick = fn; else b.disabled = true;
    return b;
  }));
  $('panel').hidden = false;
}
const closePanel = () => { $('panel').hidden = true; };

/* ---------- Sala ---------- */

function myName() {
  const n = cleanName($('name').value);
  save('bloques.nombre', $('name').value.trim() ? n : '');
  return n;
}

function setUrl(code) {
  const u = new URL(location.href);
  if (code) u.searchParams.set('sala', code); else u.searchParams.delete('sala');
  history.replaceState(null, '', u);
}

function invitation() {
  const u = new URL(location.href);
  u.searchParams.delete('v');
  u.searchParams.set('sala', room.code);
  return u.href;
}

function createRoom() {
  room = new HostRoom(myName(), onNet);
  enterLobby('Preparando la sala…');
  const q = window.qrcode(0, 'M');
  q.addData(invitation());
  q.make();
  $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

function joinRoom(code) {
  room = new GuestRoom(myName(), code, onNet);
  setUrl(room.code);
  enterLobby('Buscando la sala…');
}

function enterLobby(msg) {
  mode = 'versus';
  players = [];
  $('roomCode').textContent = room.code;
  $('invite').hidden = !room.isHost;
  $('start').hidden = !room.isHost;
  room.note = msg;
  renderLobby();
  show('lobby');
}

function renderLobby() {
  const others = players.length - 1;
  $('players').replaceChildren(...players.map((p) => {
    const li = el('li');
    li.append(el('b', p.name + (p.id === room.id ? ' (tú)' : '')), el('span', p.wins ? `${p.wins} ${p.wins === 1 ? 'ganada' : 'ganadas'}` : ''));
    return li;
  }));
  $('start').disabled = others < 1;
  $('lobbyMsg').textContent = room.note
    || (room.isHost
      ? others < 1 ? 'Deja esta pantalla abierta mientras entran.' : `Ya pueden empezar. Caben hasta ${MAX_PLAYERS}.`
      : room.playing ? 'Hay una partida en curso. Entras en la siguiente.' : `Ya estás dentro. ${players[0]?.name || 'El anfitrión'} inicia la partida.`);
}

function leaveRoom() {
  clearTimeout(strayTimer);
  room?.leave();
  room = null;
  setUrl(null);
  stopGame();
  closePanel();
  show('home');
}

$('share').onclick = async () => {
  const url = invitation();
  if (navigator.share) {
    try { await navigator.share({ title: 'Bloques', text: 'Te reto a una partida de Bloques', url }); } catch { /* canceló */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    $('share').textContent = 'Liga copiada';
    setTimeout(() => { $('share').textContent = 'Mandar invitación'; }, 1800);
  } catch {
    $('lobbyMsg').textContent = url;
  }
};

const CLOSED = {
  host: ['Se cerró la sala', 'Quien la creó se salió.'],
  full: ['La sala está llena', `Caben hasta ${MAX_PLAYERS} jugadores.`],
  version: ['Hay una versión nueva', 'Recarguen la página en los dos celulares y vuelvan a entrar.'],
  browser: ['Este navegador no puede jugar en línea', 'Abre la liga en Safari o Chrome.'],
};

function onNet(m) {
  const ingame = screen === 'game' && mode === 'versus';
  switch (m.t) {
    case 'ready':
      room.note = '';
      renderLobby();
      break;
    case 'signal':
      if (screen === 'lobby') { room.note = 'No hay conexión con el servicio de salas. Reintentando…'; renderLobby(); }
      break;
    case 'searching':
      if (ingame) $('status').textContent = 'Reconectando…';
      else {
        room.note = m.again ? 'Se cortó la conexión. Reconectando…' : 'Buscando la sala… Pide que la dejen abierta en pantalla.';
        renderLobby();
      }
      break;
    case 'lobby': {
      players = m.players;
      room.playing = m.playing;
      if (!room.isHost || players.length > 1) room.note = '';
      renderLobby();
      clearTimeout(strayTimer);
      if (!ingame) break;
      renderStatus();
      const me = players.find((p) => p.id === room.id);
      if (m.playing && m.round === round && !me?.alive && game && !game.over) game.over = true;
      buildRivals();
      // Si se perdió el aviso del final, de vuelta a la sala
      if (!$('panel').dataset.end && (!m.playing || m.round !== round)) {
        strayTimer = setTimeout(() => { stopGame(); closePanel(); show('lobby'); }, 2000);
      }
      if ($('panel').dataset.end && !$('panel').hidden) renderEnd();
      break;
    }
    case 'start':
      clearTimeout(strayTimer);
      round = m.round;
      startGame('versus', m.seed);
      break;
    case 'state':
      if (m.round === round && boards[m.id]) { boards[m.id].b = m.b; boards[m.id].dirty = true; }
      break;
    case 'garbage':
      if (m.round === round) game?.addGarbage(m.n);
      break;
    case 'ko':
      if (m.round === round && boards[m.id]) {
        boards[m.id].dead = boards[m.id].dirty = true;
        boards[m.id].node.classList.add('out');
        if (m.id !== room.id && !game?.over) toast(`${boards[m.id].name} quedó fuera`);
      }
      break;
    case 'end':
      if (m.round === round && ingame) endVersus(m.winner);
      break;
    case 'closed': {
      const [t, b] = CLOSED[m.why] || CLOSED.host;
      stopGame();
      room = null;
      setUrl(null);
      show('home');
      panel(t, [b], [['Entendido', closePanel, 'main']]);
      break;
    }
  }
}

/* ---------- Partida ---------- */

function startGame(kind, seed) {
  mode = kind;
  delete $('panel').dataset.end;
  closePanel();
  fx = [];
  boards = {};
  lastSent = '';
  paused = false;
  game = new Game({ seed, msPerLevel: kind === 'versus' ? MS_PER_LEVEL_VERSUS : 0, onEvent });
  buildRivals();
  renderStatus();
  show('game');
  countdown();
}

function countdown() {
  clearTimeout(countTimer);
  running = false;
  const c = $('count');
  c.className = '';
  let n = 3;
  const step = () => {
    if (n > 0) {
      c.textContent = n--;
      play('tick');
      countTimer = setTimeout(step, 700);
    } else {
      c.textContent = '';
      play('go');
      running = true;
    }
  };
  step();
}

function stopGame() {
  clearTimeout(countTimer);
  running = false;
  game = null;
  delete $('panel').dataset.end;
}

function renderStatus() {
  if (mode === 'solo') { $('status').textContent = ''; return; }
  const rivals = players.filter((p) => p.id !== room.id);
  const me = players.find((p) => p.id === room.id);
  $('status').textContent = rivals.length === 1 && me ? `Tú ${me.wins} – ${rivals[0].wins} ${rivals[0].name}` : 'Todos contra todos';
}

function buildRivals() {
  const rivals = mode === 'versus' ? players.filter((p) => p.id !== room.id) : [];
  const next = {};
  for (const p of rivals) {
    // Quien entró a media partida todavía no juega
    if (!boards[p.id] && !p.alive) continue;
    next[p.id] = boards[p.id] || { b: '.'.repeat(200), dead: false };
    const r = next[p.id];
    r.name = p.name;
    r.dirty = true;
    if (!r.node) { r.node = el('div', null, 'rival'); r.cv = el('canvas'); r.label = el('p'); r.node.append(r.cv, r.label); }
    r.label.textContent = p.name;
  }
  boards = next;
  $('rivals').replaceChildren(...Object.values(next).map((r) => r.node));
  if (screen === 'game') layout();
}

const SPIN = { full: 'Giro T', mini: 'Mini giro T' };
const COUNT = ['', '', 'Doble', 'Triple', '¡Cuádruple!'];

function onEvent(type, d) {
  dirty = true;
  if (type === 'move' || type === 'rotate' || type === 'hold') play(type);
  else if (type === 'drop') { play('drop'); buzz(12); }
  else if (type === 'clear') {
    play('clear', d.rows.length);
    buzz(d.rows.length === 4 ? 60 : 25);
    fx.push({ rows: d.rows, at: performance.now(), ms: 260, color: d.rows.length === 4 || d.spin ? '#f6b92c' : '#fdf3dc' });
    const text = [SPIN[d.spin], COUNT[d.rows.length], d.chained && 'Seguidilla', d.combo > 1 && `Combo ${d.combo}`, d.perfect && '¡Tablero limpio!'].filter(Boolean);
    if (mode === 'versus' && d.send) text.push(`Mandas ${d.send}`);
    if (text.length) toast(text.slice(-3).join('\n'));
    if (mode === 'versus' && d.send) room?.send({ t: 'attack', n: d.send, round });
  } else if (type === 'garbage') { play('garbage'); buzz(40); }
  else if (type === 'board') { if (drag) drag.noDown = true; }
  else if (type === 'over') setTimeout(gameOver, 0);
}

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.remove('on');
  void t.offsetWidth;
  t.classList.add('on');
}

function gameOver() {
  if (!game?.over) return;
  play('ko');
  releaseAll();
  if (mode === 'versus') {
    sendState(true);
    $('count').className = 'word';
    $('count').textContent = 'Quedaste fuera';
    room?.send({ t: 'ko', round });
    return;
  }
  const best = +load('bloques.record');
  const record = game.score > best;
  if (record) save('bloques.record', game.score);
  running = false;
  panel(record ? '¡Nuevo récord!' : 'Fin del juego',
    [`${game.score.toLocaleString('es-MX')} puntos`, `${game.lines} líneas, nivel ${game.level}`],
    [['Otra vez', () => startGame('solo'), 'main'], ['Salir', leaveSolo, 'quiet']]);
}

function leaveSolo() { stopGame(); closePanel(); show('home'); }

function endVersus(winner) {
  clearTimeout(strayTimer);
  running = false;
  if (game) game.over = true;
  releaseAll();
  dirty = true;
  $('count').textContent = '';
  const p = players.find((q) => q.id === winner);
  const mine = winner === room.id;
  play(mine ? 'win' : 'ko');
  $('panel').dataset.end = mine ? '¡Ganaste!' : p ? `Ganó ${p.name}` : 'Empate';
  renderEnd();
}

function renderEnd() {
  const ul = el('ul');
  for (const p of [...players].sort((a, b) => b.wins - a.wins)) {
    const li = el('li');
    li.append(el('b', p.name), el('span', `${p.wins} ${p.wins === 1 ? 'ganada' : 'ganadas'}`));
    ul.append(li);
  }
  const enough = players.length > 1;
  const again = room.isHost
    ? [enough ? 'Revancha' : 'Ya no hay rivales', enough ? () => room.start() : null, 'main']
    : [`Esperando a ${players[0]?.name || 'quien creó la sala'}`, null];
  panel($('panel').dataset.end, [ul], [again, ['Volver a la sala', () => { stopGame(); closePanel(); show('lobby'); }, 'quiet']]);
}

function openMenu() {
  if (!game || !$('panel').hidden) return;
  releaseAll();
  if (mode === 'solo') {
    if (game.over) return;
    clearTimeout(countTimer);
    $('count').textContent = '';
    paused = true;
    running = false;
    panel('Pausa', [], [['Seguir', () => { closePanel(); paused = false; countdown(); }, 'main'], ['Salir', leaveSolo, 'quiet']]);
  } else {
    panel('¿Salir de la sala?', ['La partida sigue mientras decides.'], [['Seguir jugando', closePanel, 'main'], ['Salir', leaveRoom, 'quiet']]);
  }
}

function sendState(force) {
  const now = performance.now();
  if (!force && now - lastSentAt < SEND_MS) return;
  const b = game.snapshot();
  if (b === lastSent) return;
  lastSent = b;
  lastSentAt = now;
  room?.send({ t: 'state', b, round });
}

/* ---------- Dibujo ---------- */

function layout() {
  if (screen !== 'game') return;
  // Más de 2 píxeles por punto no se nota y sí hace trabajar de más al celular
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const well = $('well').getBoundingClientRect();
  const px = Math.max(8, Math.floor(Math.min((well.width - 18) / W, (well.height - 6) / 20) * dpr));
  cell = px / dpr;
  const b = $('board');
  draw.fit(b, px * W, px * 20);
  b.style.width = `${cell * W}px`;
  b.style.height = $('meter').style.height = `${cell * 20}px`;

  const side = $('left').clientWidth;
  sideCell = Math.max(5, Math.floor(Math.min(side / 4.6, cell * 0.9, innerHeight / 42) * dpr));
  const count = 4;
  for (const [id, h] of [['hold', 2.8], ['next', 2.8 * count]]) {
    const cv = $(id);
    draw.fit(cv, Math.floor(sideCell * 4.4), Math.floor(sideCell * h));
    cv.style.width = `${cv.width / dpr}px`;
  }

  const list = Object.values(boards);
  if (list.length) {
    const box = $('rivals').getBoundingClientRect();
    const h = box.height / list.length - 26;
    miniCell = Math.max(2, Math.floor(Math.min(side / W, h / 20) * dpr));
    for (const r of list) {
      draw.fit(r.cv, miniCell * W, miniCell * 20);
      r.cv.style.width = `${(miniCell * W) / dpr}px`;
      r.dirty = true;
    }
  }
  dirty = true;
}

function render(now) {
  const c = $('board').getContext('2d');
  draw.drawGame(c, game, $('board').width / W, fx, now);
  fx = fx.filter((f) => now - f.at < f.ms);

  const h = $('hold');
  draw.drawPiece(h.getContext('2d'), game.hold, h.width, h.height, sideCell, !game.canHold);
  const n = $('next'), nc = n.getContext('2d'), step = n.height / 4;
  nc.clearRect(0, 0, n.width, n.height);
  if (!nextTmp) nextTmp = document.createElement('canvas');
  for (let i = 0; i < 4; i++) {
    const tc = draw.fit(nextTmp, n.width, Math.floor(step));
    draw.drawPiece(tc, game.queue[i], nextTmp.width, nextTmp.height, sideCell);
    nc.drawImage(nextTmp, 0, Math.floor(i * step));
  }
  setText('score', game.score.toLocaleString('es-MX'));
  setText('lines', game.lines);
  setText('level', game.level);
  $('meter').firstElementChild.style.height = `${Math.min(20, game.pending) * 5}%`;
}
let nextTmp;
const setText = (id, v) => { v = String(v); if ($(id).textContent !== v) $(id).textContent = v; };

let lastPose = '';
// Medición sencilla para saber si un celular va lento: se ve en la pantalla de inicio
const stats = { frames: 0, ms: 0, taps: 0, delay: 0 };
let pressAt = 0;
function renderVersion() {
  const speed = stats.ms > 3000 && stats.taps ? ` · ${Math.round((stats.frames * 1000) / stats.ms)} cuadros/s · respuesta ${Math.round(stats.delay / stats.taps)} ms` : '';
  $('version').textContent = `Versión ${window.VERSION}${speed}`;
}
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  // En versus el tiempo no se detiene al cambiar de app; jugando solo, sí.
  const gap = now - last;
  const dt = Math.min(Math.max(0, now - last), mode === 'versus' ? 15000 : 60);
  last = now;
  if (screen !== 'game' || !game) return;
  if (running && !game.over) {
    game.update(dt);
    if (mode === 'versus') sendState();
  }
  // Solo se redibuja si algo cambió: en celulares modestos responde mejor
  const { t, r, x, y } = game.cur;
  const pose = `${t}${r},${x},${y},${game.pending},${game.level},${game.over}`;
  if (pose !== lastPose) { lastPose = pose; dirty = true; }
  if (dirty || fx.length) { dirty = false; render(now); }
  if (running && gap < 1000) { stats.frames++; stats.ms += gap; }
  if (pressAt) { stats.taps++; stats.delay += performance.now() - pressAt; pressAt = 0; }
  for (const r of Object.values(boards)) if (r.dirty) {
    r.dirty = false;
    draw.drawMini(r.cv.getContext('2d'), r.b, miniCell, r.dead);
  }
}
requestAnimationFrame(frame);

/* ---------- Controles ---------- */

const active = () => running && game && !game.over && $('panel').hidden;
const held = { left: false, right: false };

function press(k) {
  unlock();
  if (k === 'left' || k === 'right') {
    held[k] = true;
    if (active()) game.setDir(k === 'left' ? -1 : 1);
    return;
  }
  if (!active()) return;
  if (k === 'soft') game.setSoft(true);
  else if (k === 'cw') game.rotate(1);
  else if (k === 'ccw') game.rotate(-1);
  else if (k === 'drop') game.hardDrop();
  else if (k === 'hold') game.holdPiece();
}

function release(k) {
  if (k === 'left' || k === 'right') {
    held[k] = false;
    game?.setDir(held.left ? -1 : held.right ? 1 : 0);
  } else if (k === 'soft') game?.setSoft(false);
}

function releaseAll() {
  held.left = held.right = false;
  drag = null;
  game?.setDir(0);
  game?.setSoft(false);
  for (const b of document.querySelectorAll('.pad .on')) b.classList.remove('on');
}

for (const b of document.querySelectorAll('.pad button')) {
  const k = b.dataset.k;
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { b.setPointerCapture(e.pointerId); } catch { /* nada */ }
    b.classList.add('on');
    if (active()) pressAt = e.timeStamp;
    press(k);
  });
  const up = () => { if (b.classList.contains('on')) { b.classList.remove('on'); release(k); } };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('lostpointercapture', up);
}
$('holdBox').addEventListener('pointerdown', (e) => { e.preventDefault(); press('hold'); });

// Gestos sobre el tablero: arrastrar mueve, tocar gira, deslizar rápido suelta
const well = $('well');
well.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  unlock();
  if (drag || !active()) return;
  try { well.setPointerCapture(e.pointerId); } catch { /* nada */ }
  drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, at: e.timeStamp, axis: '', noDown: false };
});
well.addEventListener('pointermove', (e) => {
  if (!drag || drag.done || e.pointerId !== drag.id || !active()) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  const stepX = Math.max(12, cell * 0.6);
  if (!drag.axis) {
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) drag.axis = 'x';
    else if (Math.abs(dy) > 12) drag.axis = 'y';
    else return;
  }
  if (drag.axis === 'x') {
    const n = Math.trunc(dx / stepX);
    for (let i = 0; i < Math.abs(n); i++) game.move(Math.sign(n));
    if (n) { drag.x += n * stepX; drag.y = e.clientY; }
    // Un arrastre puede doblar hacia abajo sin levantar el dedo
    else if (dy > cell * 2) { drag.axis = 'y'; drag.y = e.clientY; }
  } else {
    // Un tirón rápido hacia abajo suelta la pieza sin esperar a que levantes el dedo
    const fall = e.clientY - drag.y0;
    if (!drag.bent && !drag.noDown && fall > 55 && e.timeStamp - drag.at < 170) {
      drag.done = true;
      game.hardDrop();
      return;
    }
    const n = Math.trunc(dy / Math.max(12, cell * 0.6));
    if (n > 0 && !drag.noDown && e.timeStamp - drag.at > 110) {
      for (let i = 0; i < n; i++) game.softStep();
      drag.y = e.clientY;
      dirty = true;
    }
    if (Math.abs(dx) > stepX * 1.3) { drag.axis = 'x'; drag.x = e.clientX; drag.bent = true; }
  }
});
const endDrag = (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  if (d.done || e.type === 'pointercancel' || !active()) return;
  const dx = e.clientX - d.x0, dy = e.clientY - d.y0, ms = e.timeStamp - d.at;
  if (!d.axis) { if (ms < 350) game.rotate(1); return; }
  if (d.axis === 'y' && !d.bent && !d.noDown && ms < 320 && Math.abs(dy) > 45 && Math.abs(dy) > Math.abs(dx) * 1.5) {
    if (dy > 0) game.hardDrop(); else game.holdPiece();
  }
};
well.addEventListener('pointerup', endDrag);
well.addEventListener('pointercancel', endDrag);

// Safari de iPhone: evita la lupa, el zoom por doble toque y el rebote
$('game').addEventListener('touchstart', (e) => { if (!e.target.closest('.mini')) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => { if (screen === 'game') e.preventDefault(); });

const KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'soft', ArrowUp: 'cw', KeyX: 'cw', KeyZ: 'ccw', Space: 'drop', KeyC: 'hold', ShiftLeft: 'hold' };
addEventListener('keydown', (e) => {
  if (screen !== 'game' || !$('panel').hidden) return;
  if (e.code === 'Escape' || e.code === 'KeyP') return openMenu();
  const k = KEYS[e.code];
  if (!k) return;
  e.preventDefault();
  if (!e.repeat) press(k);
});
addEventListener('keyup', (e) => { const k = KEYS[e.code]; if (k && screen === 'game') release(k); });

function renderSound() {
  $('sound').innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>${soundOn() ? '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>' : '<path d="m16 9.5 5 5M21 9.5l-5 5"/>'}</svg>`;
  $('sound').setAttribute('aria-label', soundOn() ? 'Quitar sonido' : 'Poner sonido');
}
$('sound').onclick = () => { toggleSound(); unlock(); renderSound(); };
$('menu').onclick = openMenu;
$('create').onclick = () => { unlock(); createRoom(); };
$('solo').onclick = () => { unlock(); myName(); startGame('solo'); };
$('start').onclick = () => { unlock(); room.start(); };
$('leave').onclick = leaveRoom;
$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  unlock();
  const code = cleanCode($('code').value);
  if (code.length < 4) { $('code').focus(); return; }
  document.activeElement?.blur();
  joinRoom(code);
};

addEventListener('resize', () => { if (screen === 'home') renderHome(); layout(); });
new ResizeObserver(() => layout()).observe($('well'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { releaseAll(); if (screen === 'game' && mode === 'solo') openMenu(); } else { keepAwake(); unlock(); }
});
addEventListener('pagehide', (e) => { if (!e.persisted) room?.leave(); });

/* ---------- Arranque ---------- */

$('name').value = load('bloques.nombre');
renderSound();
show('home');

const invited = cleanCode(new URLSearchParams(location.search).get('sala'));
if (invited.length === 4) {
  // Quien ya tiene nombre entra directo; si no, primero se lo pedimos.
  if ($('name').value) joinRoom(invited);
  else {
    $('code').value = invited;
    const input = el('input');
    input.maxLength = 12;
    input.setAttribute('aria-label', 'Tu nombre');
    const go = () => { $('name').value = input.value; closePanel(); unlock(); joinRoom(invited); };
    input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    panel('Te invitaron a jugar', ['¿Cómo te llamas?', input], [['Entrar a la sala', go, 'main']]);
  }
}
