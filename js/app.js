import { Game, HIDDEN, W } from './engine.js?v=24';
import { HostRoom, GuestRoom, cleanCode, cleanName, wasHosting, MAX_PLAYERS, MOVE_SECONDS } from './net.js?v=24';
import * as draw from './draw.js?v=24';
import * as blast from './blast.js?v=24';
import * as snake from './snake.js?v=24';
import * as chess from './chess.js?v=24';
import { play, buzz, unlock, soundOn, toggleSound } from './sound.js?v=24';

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
let mode = 'solo';      // solo o versus
const cleanKind = (k) => (Object.hasOwn(MAX_PLAYERS, k) ? k : 'clasico');
let kind = cleanKind(load('bloques.juego'));
const SNAKE_RULES = 'Come y crece. Sale quien choca con la orilla o con una serpiente. Gana la última que quede.';
const RULES = {
  puntos: 'Juegan hasta que ya no quepan piezas. Gana el puntaje mayor.',
  aguante: `Sale quien ya no puede poner piezas o tarda más de ${MOVE_SECONDS} segundos. Gana el último que quede.`,
  mixto: 'Sale quien ya no puede poner piezas. Gana el último, si ya rebasó a todos en puntos.',
};
const cleanRule = (r) => (Object.hasOwn(RULES, r) ? r : 'puntos');
let rule = cleanRule(load('bloques.regla'));
const LEVELS = { facil: 'Fácil', medio: 'Medio', dificil: 'Difícil' };
const cleanLevel = (l) => (Object.hasOwn(LEVELS, l) ? l : 'facil');
let level = cleanLevel(load('bloques.nivel'));
const CHESS_RULES = 'Ajedrez para dos, sin reloj. Las blancas se turnan en cada partida.';
let endScores = null;
let endWhy = '';
let lastWinner = null;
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

const ingameScreen = () => ['game', 'blast', 'snake', 'chess'].includes(screen);

function show(name) {
  screen = name;
  for (const s of ['home', 'lobby', 'game', 'blast', 'snake', 'chess']) $(s).hidden = s !== name;
  if (name === 'home') renderHome();
  if (ingameScreen()) { layout(); blast.layout(); snake.layout(); chess.layout(); }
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
  renderKind();
  $('homeRules').hidden = kind !== 'blast';
  $('homeLevels').hidden = $('local').hidden = kind !== 'ajedrez';
  $('homeNote').hidden = kind === 'clasico';
  $('homeNote').textContent = kind === 'ajedrez' ? 'Solo: contra la computadora, en ese nivel.' : kind === 'serpiente' ? 'Desliza el dedo para dar vuelta. Come y no choques.' : soloRule() === 'aguante' ? `Solo: tienes ${MOVE_SECONDS} segundos para poner cada pieza.` : 'Solo: juegas sin reloj, hasta que ya no quepan piezas.';
  const best = kind === 'ajedrez' ? 0 : +load(recordKey());
  $('best').textContent = best ? `Tu récord jugando solo: ${kind === 'serpiente' ? fruits(best) : best.toLocaleString('es-MX')}` : '';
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

/* ---------- Elegir juego ---------- */
// En el código, 'clasico' es Tetris y 'blast' es Bloques: así se quedan los récords guardados

// Combinado necesita rivales: jugando solo cuenta como Más puntos
const soloRule = () => (rule === 'aguante' ? 'aguante' : 'puntos');
const fruits = (n) => `${n.toLocaleString('es-MX')} ${n === 1 ? 'fruta' : 'frutas'}`;
const recordKey = () => (kind === 'serpiente' ? 'bloques.record.serpiente' : kind !== 'blast' ? 'bloques.record' : soloRule() === 'aguante' ? 'bloques.record.blast.aguante' : 'bloques.record.blast');

function renderKind() {
  for (const b of document.querySelectorAll('.kinds button')) {
    if (b.dataset.level) { b.setAttribute('aria-pressed', b.dataset.level === level); continue; }
    b.setAttribute('aria-pressed', b.dataset.kind ? b.dataset.kind === kind : b.dataset.rule === (room ? rule : soloRule()));
    b.disabled = !!room && (!room.isHost || (!!b.dataset.kind && players.length > MAX_PLAYERS[b.dataset.kind]));
  }
}
for (const b of document.querySelectorAll('.kinds button')) {
  b.onclick = () => {
    if (b.dataset.kind) save('bloques.juego', kind = b.dataset.kind);
    else if (b.dataset.level) save('bloques.nivel', level = b.dataset.level);
    else save('bloques.regla', rule = b.dataset.rule);
    if (room) room.setKind(kind, rule);
    else renderHome();
  };
}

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
  if (!room.playing) {
    room.kind = kind;
    room.rule = rule;
  }
  enterLobby('Preparando la sala…');
  const q = window.qrcode(0, 'M');
  q.addData(invitation());
  q.make();
  $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  if (room.playing) room.resume();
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
  $('share').hidden = $('qr').hidden = !room.isHost;
  $('start').hidden = !room.isHost;
  room.note = msg;
  renderLobby();
  show('lobby');
}

function renderLobby() {
  renderKind();
  $('lobbyKinds').hidden = !players.length;
  $('lobbyRules').hidden = !players.length || kind !== 'blast';
  $('ruleNote').hidden = !players.length || kind === 'clasico';
  $('ruleNote').textContent = kind === 'ajedrez' ? CHESS_RULES : kind === 'serpiente' ? SNAKE_RULES : RULES[rule];
  const others = players.length - 1;
  $('players').replaceChildren(...players.map((p) => {
    const li = el('li');
    li.append(el('b', p.name + (p.id === room.id ? ' (tú)' : '')), el('span', p.wins ? `${p.wins} ${p.wins === 1 ? 'ganada' : 'ganadas'}` : ''));
    return li;
  }));
  $('players').classList.toggle('many', players.length > 4);
  $('start').disabled = others < 1;
  $('lobbyMsg').textContent = room.note
    || (room.isHost
      ? others < 1 ? 'Deja esta pantalla abierta mientras entran.' : kind === 'ajedrez' ? 'Ya pueden empezar.' : `Ya pueden empezar. Caben hasta ${MAX_PLAYERS[kind]}.`
      : room.playing ? 'Hay una partida en curso. Entras en la siguiente.'
        : `Ya estás dentro. ${players[0]?.name || 'El anfitrión'} inicia la partida.${room.relayed ? ' (Conexión de respaldo.)' : ''}`);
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
    try { await navigator.share({ title: 'Gomas', text: 'Te reto a una partida en Gomas', url }); } catch { /* canceló */ }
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
  full: ['La sala está llena', 'Ya no caben más jugadores.'],
  version: ['Hay una versión nueva', 'Quien creó la sala tiene la versión anterior abierta. Que recargue su página y vuelve a entrar.'],
  replaced: ['Entraste desde otra ventana', 'Sigue jugando allá, o vuelve a abrir la liga aquí.'],
  browser: ['Este navegador no puede jugar en línea', 'Abre la liga en Safari o Chrome.'],
};

function setGame(m) {
  kind = cleanKind(m.kind);
  rule = cleanRule(m.rule);
}

function onNet(m) {
  const ingame = ingameScreen() && mode === 'versus';
  switch (m.t) {
    case 'ready':
      room.note = '';
      renderLobby();
      break;
    case 'signal':
      if (screen === 'lobby') { room.note = 'No hay conexión con el servicio de salas. Reintentando…'; renderLobby(); }
      break;
    case 'searching':
      if (ingame) setStatus('Reconectando…');
      else {
        room.note = m.again ? 'Se cortó la conexión. Reconectando…'
          : m.why === 'absent' ? `La sala ${room.code} no está abierta. Quien la creó debe tenerla en pantalla; si ya hizo otra, pídele la liga nueva.`
            : 'Encontré la sala, pero no logro conectar. Quien la creó debe tenerla en pantalla. Sigo intentando…';
        renderLobby();
      }
      break;
    case 'lobby': {
      players = m.players;
      room.playing = m.playing;
      if (!room.isHost && !ingame) setGame(m);
      if (!room.isHost || players.length > 1) room.note = '';
      renderLobby();
      clearTimeout(strayTimer);
      if (!ingame) break;
      renderStatus();
      const me = players.find((p) => p.id === room.id);
      if (m.playing && m.round === round && !me?.alive) {
        if (screen === 'blast') blast.halt();
        else if (screen === 'snake') snake.crash();
        else if (game && !game.over) game.over = true;
      }
      if (m.playing && m.round === round) for (const p of players) if (boards[p.id]) boards[p.id].dead = !p.alive;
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
      round = room.round = m.round;
      setGame(m);
      chessWhite = m.white;
      startGame('versus', m.seed, m.late, m.elapsed);
      break;
    case 'state':
      if (m.round === round && boards[m.id]) { boards[m.id].b = m.b; boards[m.id].score = m.s; boards[m.id].dirty = true; }
      break;
    case 'snake':
      if (m.round === round && screen === 'snake' && mode === 'versus') { snake.apply(m); renderStatus(); }
      break;
    case 'chess':
      if (m.round === round && screen === 'chess' && mode === 'versus') chess.apply(m);
      break;
    case 'garbage':
      if (m.round !== round) break;
      game?.addGarbage(m.n);
      break;
    case 'ko':
      if (kind === 'serpiente') {
        if (m.round !== round || !ingame) break;
        if (m.id === room.id) snake.crash();
        else snake.toast(`${players.find((p) => p.id === m.id)?.name || 'Alguien'} quedó fuera`);
        break;
      }
      if (m.round === round && boards[m.id]) {
        boards[m.id].dead = boards[m.id].dirty = true;
        boards[m.id].node.classList.add('out');
        if (kind === 'blast') { if (m.id !== room.id) blast.toast(`${boards[m.id].name} ${rule !== 'puntos' ? 'quedó fuera' : 'se quedó sin lugar'}`); }
        else if (m.id !== room.id && !game?.over) toast(`${boards[m.id].name} quedó fuera`);
      }
      break;
    case 'end':
      if (m.round === round && ingame) endVersus(m.winner, m.scores, m.why);
      break;
    case 'closed': {
      if (m.newer) { room = null; return update(true); }
      const [t, text] = CLOSED[m.why] || CLOSED.host;
      const b = m.why === 'full' && +m.max ? `Caben hasta ${+m.max} jugadores.` : text;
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

function startGame(how, seed, late, elapsed) {
  mode = how;
  delete $('panel').dataset.end;
  closePanel();
  fx = [];
  boards = {};
  lastSent = '';
  paused = false;
  endScores = null;
  if (kind === 'blast') return startBlast(seed, late);
  if (kind === 'serpiente') return startSnake(late, elapsed);
  if (kind === 'ajedrez') return startChess();
  game = new Game({ seed, msPerLevel: mode === 'versus' ? MS_PER_LEVEL_VERSUS : 0, onEvent });
  buildRivals();
  renderStatus();
  show('game');
  countdown();
}

function startBlast(seed, late) {
  game = null;
  let saved = null;
  if (late) { try { saved = JSON.parse(load('bloques.partida')); } catch { /* nada */ } }
  blastSeed = seed;
  const timed = rule === 'aguante';
  $('blast').classList.toggle('timed', timed);
  $('blast').classList.toggle('endure', mode === 'versus' && timed);
  blast.start({ seed, saved: saved && saved.seed === seed ? saved.state : null, endure: mode === 'versus' && rule === 'aguante',
    limit: timed ? MOVE_SECONDS : 0, moveAt: saved && saved.seed === seed ? saved.moveAt : 0, onPlace: sendBlast, onOver: blastOver });
  buildRivals();
  renderStatus();
  show('blast');
  if (mode === 'versus' && !late) return countdown();
  $('bCount').textContent = '';
  blast.go();
  if (!late) return;
  if (blast.game().over) { blast.halt(); blastOver(); } else sendBlast();
}

function startSnake(late, elapsed) {
  game = null;
  const me = mode === 'versus' ? room.id : 'yo';
  snake.start({ me, solo: mode === 'solo', elapsed: late ? Math.max(0, +elapsed - 2100) || 0 : 0,
    onStep: (m) => room?.send({ t: 'snake', ...m, round }), onOver: snakeOver });
  buildRivals();
  renderStatus();
  show('snake');
  if (late) snake.go(); else countdown();
}

/* Ajedrez: en sala, contra la computadora o dos en este mismo aparato */

let chessWhite = null;
let chessLocal = false;
const CHESS_WHY = {
  mate: 'Jaque mate.',
  ahogado: 'Rey ahogado: no está en jaque, pero ya no puede moverse nada.',
  material: 'Ya no quedan piezas para dar mate.',
  repeticion: 'La misma posición se repitió tres veces.',
  cincuenta: 'Van 50 jugadas sin comer ni mover peones.',
  acuerdo: 'Los dos aceptaron el empate.',
};
const chessKey = () => (chessLocal ? 'bloques.ajedrez.dos' : 'bloques.ajedrez.solo');
const facing = () => load('bloques.ajedrez.frente') === 'si';
let chessMe = 1, chessLevel = level;

function startChess(saved) {
  game = null;
  if (mode === 'versus') {
    chess.start({ me: chessWhite === room.id ? 1 : -1, id: room.id, online: true, onMove: (n, move) => room?.send({ t: 'move', n, move, round }) });
  } else {
    if (saved) { chessMe = saved.me; chessLevel = cleanLevel(saved.level); }
    chess.start({ me: chessLocal ? 0 : chessMe, level: chessLevel, facing: facing(), moves: saved?.moves, onSave: saveChess, onOver: chessOver });
  }
  buildRivals();
  renderStatus();
  show('chess');
}

function saveChess() {
  const moves = chess.moves();
  save(chessKey(), moves.length ? JSON.stringify({ me: chessMe, level: chessLevel, moves }) : '');
}

// Partida nueva sin sala; si quedó una a medias, primero se pregunta
function openChess(local) {
  mode = 'solo';
  chessLocal = local;
  let saved = null;
  try { saved = JSON.parse(load(chessKey())); } catch { /* nada */ }
  const fresh = () => {
    chessLevel = level;
    chessMe = load('bloques.ajedrez.color') === 'negras' ? -1 : 1;
    save(chessKey(), '');
    startGame('solo');
  };
  if (!Array.isArray(saved?.moves) || !saved.moves.length) return fresh();
  panel('Tienes una partida a medias', local ? [] : [`Nivel ${LEVELS[cleanLevel(saved.level)].toLowerCase()}, con ${saved.me < 0 ? 'negras' : 'blancas'}.`],
    [['Seguir', () => { closePanel(); startChess(saved); }, 'main'], ['Empezar otra', fresh], ['Cancelar', closePanel, 'quiet']]);
}

function chessOver(r) {
  save(chessKey(), '');
  if (!chessLocal) save('bloques.ajedrez.color', chessMe > 0 ? 'negras' : 'blancas');
  const mine = r.winner === chessMe;
  play(chessLocal ? (r.winner ? 'win' : 'ko') : mine ? 'win' : 'ko');
  const title = !r.winner ? 'Empate' : chessLocal ? `Ganan las ${r.winner > 0 ? 'blancas' : 'negras'}` : mine ? '¡Ganaste!' : 'Ganó la computadora';
  // Un momento para que se vea la última jugada
  countTimer = setTimeout(() => panel(title, [CHESS_WHY[r.why]],
    [['Otra vez', () => openChess(chessLocal), 'main'], ['Ver el tablero', seeBoard], ['Salir', leaveSolo, 'quiet']]), 1300);
}

function seeBoard() { closePanel(); chess.showAgain(); }

function chessMenu() {
  if (mode === 'versus') return false;
  const buttons = [['Seguir', closePanel, 'main']];
  if (chessLocal) buttons.push([facing() ? 'Poner piezas lado a lado' : 'Poner piezas frente a frente', () => { save('bloques.ajedrez.frente', facing() ? 'no' : 'si'); chess.setFacing(facing()); closePanel(); }]);
  buttons.push(['Empezar de nuevo', () => { save(chessKey(), ''); openChess(chessLocal); }], ['Salir', leaveSolo, 'quiet']);
  panel('Ajedrez', [chess.over() ? '' : 'Si sales, la partida se guarda.'].filter(Boolean), buttons);
  return true;
}

$('cUndo').onclick = () => { clearTimeout(countTimer); chess.undo(); };
$('cDraw').onclick = () => room?.send({ t: 'draw', round });
$('cResign').onclick = () => panel('¿Te rindes?', ['Gana tu rival.'], [['Seguir jugando', closePanel, 'main'], ['Rendirme', () => { closePanel(); room?.send({ t: 'ko', round }); }, 'quiet']]);
$('cAgain').onclick = () => { if (mode === 'versus') renderEnd(); else openChess(chessLocal); };

function snakeOver(eaten) {
  if (mode === 'versus') {
    $('sCount').className = 'word';
    $('sCount').textContent = 'Chocaste';
    setTimeout(() => { if ($('sCount').textContent === 'Chocaste') $('sCount').textContent = ''; }, 1500);
    room?.send({ t: 'ko', round });
    return;
  }
  // Un momento para que se vea el choque
  countTimer = setTimeout(() => soloEnd(eaten, ''), 800);
}

let blastSeed = 0;
function sendBlast() {
  if (mode !== 'versus') return;
  save('bloques.partida', JSON.stringify({ seed: blastSeed, moveAt: blast.deadline(), state: blast.game().save() }));
  room?.send({ t: 'state', b: blast.game().snapshot(), s: blast.game().score, round });
}

function blastOver(why) {
  play('ko');
  const g = blast.game();
  if (mode === 'versus') {
    $('bCount').className = 'word';
    $('bCount').textContent = why === 'time' ? 'Se te acabó el tiempo' : 'Ya no caben piezas';
    sendBlast();
    room?.send({ t: 'ko', round });
    return;
  }
  soloEnd(g.score, `${why === 'time' ? 'Se te acabó el tiempo' : 'Ya no caben piezas'}. ${g.lines} ${g.lines === 1 ? 'línea' : 'líneas'}.`);
}

function countdown() {
  clearTimeout(countTimer);
  running = false;
  const c = $({ blast: 'bCount', serpiente: 'sCount' }[kind] || 'count');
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
      if (kind === 'blast') blast.go(); else if (kind === 'serpiente') snake.go(); else running = true;
    }
  };
  step();
}

function stopGame() {
  clearTimeout(countTimer);
  running = false;
  game = null;
  blast.stop();
  snake.stop();
  chess.stop();
  delete $('panel').dataset.end;
}

function setStatus(t) { if (kind === 'ajedrez') return chess.setNote(t); for (const id of ['status', 'bStatus', 'sStatus']) setText(id, t); }

function renderStatus() {
  if (kind === 'ajedrez') return chess.setNote('');
  if (mode === 'solo') return setStatus(kind === 'serpiente' ? 'Serpiente' : kind !== 'blast' ? 'Tetris' : soloRule() === 'aguante' ? 'Más aguante' : 'Más puntos');
  const rivals = players.filter((p) => p.id !== room.id);
  const me = players.find((p) => p.id === room.id);
  setStatus(rivals.length === 1 && me ? `Tú ${me.wins} – ${rivals[0].wins} ${rivals[0].name}` : 'Todos contra todos');
}

function buildRivals() {
  if (kind === 'ajedrez') return chess.setPlayers(mode === 'versus' ? players : []);
  if (kind === 'serpiente') return snake.setPlayers(mode === 'versus' ? players : []);
  const rivals = mode === 'versus' ? players.filter((p) => p.id !== room.id) : [];
  const next = {};
  for (const p of rivals) {
    // Quien entró a media partida todavía no juega
    if (!boards[p.id] && !p.alive) continue;
    next[p.id] = boards[p.id] || { b: '.'.repeat(kind === 'blast' ? 64 : 200), score: 0, dead: false };
    const r = next[p.id];
    r.name = p.name;
    r.node?.classList.toggle('out', r.dead);
    r.dirty = true;
    if (!r.node) { r.node = el('div', null, 'rival'); r.cv = el('canvas'); r.label = el('p'); r.pts = el('b', '0'); r.node.append(r.cv, r.label, r.pts); }
    r.label.textContent = p.name;
  }
  boards = next;
  const list = Object.values(next);
  const box = $(kind === 'blast' ? 'bRivals' : 'rivals');
  box.replaceChildren(...list.map((r) => r.node));
  box.classList.toggle('many', list.length > 1);
  // Con más de tres rivales no caben los tableros: queda una tabla de puntos
  $('blast').classList.toggle('table', kind === 'blast' && list.length > 3);
  if (kind === 'blast') renderPlaces();
  layout();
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
  running = false;
  soloEnd(game.score, `${game.lines} líneas, nivel ${game.level}`);
}

function soloEnd(score, detail) {
  const record = score > +load(recordKey());
  if (record) save(recordKey(), score);
  panel(record ? '¡Nuevo récord!' : 'Fin del juego',
    [kind === 'serpiente' ? fruits(score) : `${score.toLocaleString('es-MX')} puntos`, detail].filter(Boolean),
    [['Otra vez', () => startGame('solo'), 'main'], ['Salir', leaveSolo, 'quiet']]);
}

function leaveSolo() { stopGame(); closePanel(); show('home'); }

function endVersus(winner, scores, why) {
  endScores = scores;
  lastWinner = winner;
  chess.halt();
  blast.halt();
  snake.halt();
  $('bCount').textContent = $('sCount').textContent = '';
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
  const loser = players.find((q) => q.id !== winner);
  endWhy = why === 'rindio' ? (mine ? `${loser?.name || 'Tu rival'} se rindió.` : 'Te rendiste.') : why === 'fue' ? 'Tu rival se salió.' : Object.hasOwn(CHESS_WHY, why || '') ? CHESS_WHY[why] : '';
  // En Serpiente y Ajedrez, un momento para que se vea lo último que pasó
  clearTimeout(countTimer);
  if (kind === 'serpiente') countTimer = setTimeout(renderEnd, 600);
  else if (kind === 'ajedrez') { closePanel(); countTimer = setTimeout(renderEnd, 1300); } else renderEnd();
}

function renderEnd() {
  const ul = el('ul');
  for (const p of [...players].sort((a, b) => (b.id === lastWinner) - (a.id === lastWinner) || (endScores ? (endScores[b.id] || 0) - (endScores[a.id] || 0) : 0) || b.wins - a.wins)) {
    const li = el('li');
    const won = `${p.wins} ${p.wins === 1 ? 'ganada' : 'ganadas'}`;
    li.append(el('b', p.name), el('span', endScores ? `${(endScores[p.id] || 0).toLocaleString('es-MX')} pts · ${won}` : won));
    ul.append(li);
  }
  ul.classList.toggle('many', players.length > 5);
  const enough = players.length > 1;
  const again = room.isHost
    ? [enough ? 'Revancha' : 'Ya no hay rivales', enough ? () => room.start() : null, 'main']
    : [`Esperando a ${players[0]?.name || 'quien creó la sala'}`, null];
  panel($('panel').dataset.end, [endWhy, ul].filter(Boolean), [again, ...(kind === 'ajedrez' ? [['Ver el tablero', seeBoard]] : []), ['Volver a la sala', () => { stopGame(); closePanel(); show('lobby'); }, 'quiet']]);
}

function openMenu() {
  if ((!game && !blast.game() && !snake.active() && !chess.active()) || !$('panel').hidden) return;
  releaseAll();
  if (kind === 'ajedrez' && chessMenu()) return;
  if (mode === 'solo' && kind === 'blast') {
    blast.pause(true);
    panel('Pausa', [], [['Seguir', () => { closePanel(); blast.pause(false); }, 'main'], ['Empezar de nuevo', () => startGame('solo')], ['Salir', leaveSolo, 'quiet']]);
  } else if (mode === 'solo') {
    if (kind === 'serpiente' ? snake.over() : game.over) return;
    clearTimeout(countTimer);
    snake.pause();
    $('count').textContent = $('sCount').textContent = '';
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
  if (b + game.score === lastSent) return;
  lastSent = b + game.score;
  lastSentAt = now;
  room?.send({ t: 'state', b, s: game.score, round });
}

/* ---------- Dibujo ---------- */

function layout() {
  if (screen === 'blast') return layoutBlastRivals();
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
    const h = box.height / list.length - (innerWidth >= 600 && innerHeight >= 600 ? 66 : 48);
    miniCell = Math.max(2, Math.floor(Math.min(side / W, h / 20) * dpr));
    for (const r of list) {
      draw.fit(r.cv, miniCell * W, miniCell * 20);
      r.cv.style.width = `${(miniCell * W) / dpr}px`;
      r.dirty = true;
    }
  }
  dirty = true;
}

const showPoints = (r) => { r.pts.textContent = (r.score || 0).toLocaleString('es-MX'); };

// Lugar en la partida cuando hay varios rivales en Blast
function renderPlaces() {
  const list = Object.values(boards);
  if (mode !== 'versus' || list.length < 2 || !blast.game()) return;
  const mine = blast.game().score;
  const place = 1 + list.filter((r) => r.score > mine).length;
  const alive = list.filter((r) => !r.dead).length + (blast.game().over ? 0 : 1);
  setStatus(rule === 'puntos' ? `Vas en ${place}.º de ${list.length + 1}` : `Quedan ${alive} de ${list.length + 1}`);
  [...list].sort((a, b) => (rule !== 'puntos' && a.dead - b.dead) || b.score - a.score).forEach((r, i) => { r.node.style.order = i; });
}

function layoutBlastRivals() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  for (const r of Object.values(boards)) {
    miniCell = Math.max(2, Math.floor(((Object.keys(boards).length > 1 ? r.node.clientWidth : parseFloat(getComputedStyle(document.documentElement).fontSize) * 4.2) * dpr) / 8));
    draw.fit(r.cv, miniCell * 8, miniCell * 8);
    r.cv.style.width = `${(miniCell * 8) / dpr}px`;
    r.dirty = true;
  }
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

let lastPose = '', lastMine = '';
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
  if (screen === 'blast') {
    blast.frame(now);
    const mine = `${blast.game()?.score},${blast.game()?.over}`;
    if (mine !== lastMine || Object.values(boards).some((r) => r.dirty)) { lastMine = mine; renderPlaces(); }
    for (const r of Object.values(boards)) if (r.dirty) {
      r.dirty = false;
      showPoints(r);
      draw.drawMini(r.cv.getContext('2d'), r.b, miniCell, r.dead, 8, 8);
    }
    return;
  }
  if (screen === 'snake') return snake.frame(now);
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
    showPoints(r);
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
document.addEventListener('contextmenu', (e) => { if (ingameScreen()) e.preventDefault(); });

const KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'soft', ArrowUp: 'cw', KeyX: 'cw', KeyZ: 'ccw', Space: 'drop', KeyC: 'hold', ShiftLeft: 'hold' };
const TURNS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'up', KeyA: 'left', KeyD: 'right', KeyS: 'down', KeyW: 'up' };
addEventListener('keydown', (e) => {
  if (screen === 'chess' && $('panel').hidden && chess.key(e)) return e.preventDefault();
  if (screen === 'snake' && $('panel').hidden && TURNS[e.code]) { e.preventDefault(); if (!e.repeat) snake.turn(TURNS[e.code]); return; }
  if (['blast', 'snake', 'chess'].includes(screen) && e.code === 'Escape' && $('panel').hidden) return openMenu();
  if (screen !== 'game' || !$('panel').hidden) return;
  if (e.code === 'Escape' || e.code === 'KeyP') return openMenu();
  const k = KEYS[e.code];
  if (!k) return;
  e.preventDefault();
  if (!e.repeat) press(k);
});
addEventListener('keyup', (e) => { const k = KEYS[e.code]; if (k && screen === 'game') release(k); });

function renderSound() {
  const icon = `<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>${soundOn() ? '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>' : '<path d="m16 9.5 5 5M21 9.5l-5 5"/>'}</svg>`;
  for (const id of ['sound', 'bSound', 'sSound', 'cSound']) {
    $(id).innerHTML = icon;
    $(id).setAttribute('aria-label', soundOn() ? 'Quitar sonido' : 'Poner sonido');
  }
}
$('sound').onclick = $('bSound').onclick = $('sSound').onclick = $('cSound').onclick = () => { toggleSound(); unlock(); renderSound(); };
$('menu').onclick = $('bMenu').onclick = $('sMenu').onclick = $('cMenu').onclick = openMenu;
$('create').onclick = () => { unlock(); createRoom(); };
// Crea la sala y abre de una vez el menú para mandar la liga
$('inviteHome').onclick = () => { unlock(); createRoom(); $('share').onclick(); };
$('solo').onclick = () => { unlock(); myName(); if (kind === 'ajedrez') openChess(false); else startGame('solo'); };
$('local').onclick = () => { unlock(); openChess(true); };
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

addEventListener('resize', () => { if (screen === 'home') renderHome(); layout(); blast.layout(); snake.layout(); chess.layout(); });
new ResizeObserver(() => layout()).observe($('well'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { releaseAll(); if (ingameScreen() && mode === 'solo' && screen !== 'chess') openMenu(); } else { keepAwake(); unlock(); }
});
// Sin despedida: si solo recargó o el navegador descartó la página, conserva su lugar
addEventListener('pagehide', (e) => { if (!e.persisted) room?.close(); });

// Fuera de una partida, si ya hay versión nueva se recarga sola y vuelve a la sala
function update(force) {
  fetch(`version.json?${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()).then(({ v }) => {
    if (!force && (v === window.VERSION || (screen !== 'home' && screen !== 'lobby') || !$('panel').hidden)) return;
    const u = new URL(location.href);
    if (!force && u.searchParams.get('v') === v) return;
    u.searchParams.set('v', v);
    location.replace(u);
  }).catch(() => {});
}
setInterval(() => { if (!document.hidden) update(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });

/* ---------- Arranque ---------- */

$('name').value = load('bloques.nombre');
renderSound();
show('home');

const invited = cleanCode(new URLSearchParams(location.search).get('sala'));
if (wasHosting() && !invited) createRoom();
else if (invited.length === 4) {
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
