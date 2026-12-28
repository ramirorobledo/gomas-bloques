// Sala de juego. El celular que crea la sala es el anfitrión: los demás se
// conectan directo a él y él reparte los mensajes y decide quién gana.
import { RelayHost, RelayGuest } from './relay.js?v=24';
import { Arena } from './snake-engine.js?v=24';
import { replay } from './chess-engine.js?v=24';

const PREFIX = 'gomas-bloques-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const VERSION = 10;
export const MOVE_SECONDS = 10;    // Más aguante: tiempo para poner cada pieza
export const MAX_PLAYERS = { clasico: 4, blast: 10, serpiente: 6, ajedrez: 2 };
const SNAKE_SEND_MS = 45;       // cada cuánto se reparten las posiciones, cuando mucho
const SNAKE_SILENCE_MS = 6000;  // sin moverse = quedó fuera
const SILENCE_MS = 20000;     // sin señales = se fue
const CHESS_SILENCE_MS = 180000; // en Ajedrez se espera más: da tiempo de contestar un mensaje o una llamada
const AWAY_MS = 9000;         // sin señales = se avisa que no está en la página
const RELAY_MS = 4000;        // si lo directo no abre en esto, se intenta también el respaldo
const TRY_MS = 9000;          // lo que se espera a que abra una conexión
const PING_MS = 2000;
const RETRY_MS = 2500;

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* modo privado */ } },
};
const randomText = (n, abc) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (v) => abc[v % abc.length]).join('');
const page = {
  get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* nada */ } },
};
const newId = () => randomText(12, 'abcdefghijkmnpqrstuvwxyz0123456789');

const PAGE = newId();          // distinto cada vez que se carga la página

// El navegador suele descartar la página al irse a WhatsApp: con esto, al volver,
// quien creó la sala la recupera sola.
export const wasHosting = () => !!page.get('bloques.anfitrion');

export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
export const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 12) || 'Jugador';

// Cada sala nueva lleva código nuevo; solo se conserva si la página se recargó.
function ownRoom() {
  let r = page.get('bloques.sala');
  if (!wasHosting() || !/^[A-Z]{4}$/.test(r?.code)) {
    r = { code: randomText(4, ALPHABET), token: newId() };
    page.set('bloques.sala', r);
    page.set('bloques.ganadas', {});
  }
  return r;
}

// Para pruebas en la computadora: ?peer=9000 usa un servidor local
function peerOptions(token) {
  const o = { debug: 0 };
  if (token) o.token = token;
  const port = new URLSearchParams(location.search).get('peer');
  if (port && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    Object.assign(o, { host: 'localhost', port: +port, path: '/', secure: false, config: { iceServers: [] } });
  }
  return o;
}

class Room {
  constructor(name, on) {
    this.name = cleanName(name);
    this.listener = on;
    this.closed = false;
    this.onVisible = () => {
      if (!document.hidden) this.wake();
    };
    document.addEventListener('visibilitychange', this.onVisible);
    // Cambio de wifi a datos o al revés
    addEventListener('online', this.onVisible);
    navigator.connection?.addEventListener?.('change', this.onVisible);
  }

  emit(m) { if (!this.closed) this.listener(m); }

  // Al volver de WhatsApp el navegador pudo haber cortado la señal: se rehace.
  wake() {
    this.wakeRelay?.();
    const p = this.peer;
    if (!p || p.destroyed) return;
    if (!p.disconnected) p.disconnect();
    this.reconnect();
  }

  reconnect() {
    clearTimeout(this.reTimer);
    this.reTimer = setTimeout(() => {
      const p = this.peer;
      if (this.closed || !p || p.destroyed || !p.disconnected) return;
      try { p.reconnect(); } catch { this.reconnect(); }
    }, 400);
  }

  close() {
    this.closed = true;
    document.removeEventListener('visibilitychange', this.onVisible);
    removeEventListener('online', this.onVisible);
    navigator.connection?.removeEventListener?.('change', this.onVisible);
    clearInterval(this.timer);
    clearTimeout(this.reTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.openTimer);
    clearTimeout(this.relayTimer);
    clearTimeout(this.snakeTimer);
    clearTimeout(this.finishTimer);
    this.relay?.close();
    // un respiro para que alcance a salir la despedida
    const p = this.peer;
    setTimeout(() => p?.destroy(), 150);
  }
}

export class HostRoom extends Room {
  constructor(name, on) {
    super(name, on);
    const { code, token } = ownRoom();
    this.isHost = true;
    this.code = code;
    this.token = token;
    this.id = 'host';
    this.players = [{ id: 'host', name: this.name, wins: 0, alive: false, conn: null }];
    this.playing = false;
    this.kind = 'clasico';
    this.rule = 'puntos';   // Blast: 'puntos', 'aguante' o 'mixto' (aguante con puntos)
    this.round = 0;
    this.out = new Set();       // ya perdieron en esta partida
    this.entered = new Map();   // quienes han jugado esta partida y sus puntos
    this.wins = page.get('bloques.ganadas') || {};
    this.players[0].wins = this.wins.host || 0;
    this.freshAt = Date.now();
    page.set('bloques.anfitrion', true);
    this.timer = setInterval(() => this.check(), PING_MS);
    this.recover();
    this.relay = new RelayHost(code, (link) => this.accept(link));
    this.open();
  }

  wakeRelay() { this.relay?.wake(); }

  open() {
    if (this.closed) return;
    const peer = new Peer(PREFIX + this.code, peerOptions(this.token));
    this.peer = peer;
    peer.on('open', () => { this.emit({ t: 'ready' }); this.lobby(); });
    peer.on('connection', (c) => this.accept(c));
    peer.on('disconnected', () => { if (!peer.destroyed) this.reconnect(); });
    peer.on('error', (e) => {
      if (this.closed || this.peer !== peer) return;
      if (peer.destroyed || e.type === 'unavailable-id') {
        peer.destroy();
        this.emit({ t: 'signal' });
        this.retryTimer = setTimeout(() => this.open(), RETRY_MS);
      } else if (e.type === 'network' || e.type === 'server-error') {
        this.emit({ t: 'signal' });
        this.reconnect();
      }
    });
  }

  accept(conn) {
    this.freshAt = Date.now();
    let player = null;
    conn.on('data', (m) => {
      if (this.closed || !m || typeof m !== 'object') return;
      if (m.t === 'hello' && !player) {
        if (!(m.v >= VERSION)) return this.reject(conn, 'version');
        const id = String(m.id || '').slice(0, 24);
        if (!id || id === 'host') return;
        player = this.players.find((p) => p.id === id);
        if (player) {
          const old = player.conn;
          player.conn = conn;
          if (old && old !== conn) {
            if (m.page && player.page !== m.page) this.reject(old, 'replaced'); else old.close();
          }
        } else {
          if (this.players.length >= MAX_PLAYERS[this.kind]) return this.reject(conn, 'full');
          player = { id, wins: this.wins[id] || 0, alive: false, conn };
          this.players.push(player);
        }
        player.name = cleanName(m.name);
        player.page = m.page;
        player.seen = Date.now();
        const late = this.playing && this.rejoin(player, m.round);
        this.lobby();
        if (late) {
          this.to(player, { ...this.startMsg, late: true, elapsed: Date.now() - this.startedAt });
          if (this.kind === 'serpiente') this.sendSnakes();
        }
        this.sendChess();
        return;
      }
      if (!player || player.conn !== conn) return;
      player.seen = Date.now();
      if (m.t === 'bye') this.remove(player);
      else this.handle(player, m);
    });
    conn.on('close', () => {
      // Se le da un momento para volver antes de sacarlo.
      if (player && player.conn === conn) player.conn = null;
    });
    conn.on('error', () => {});
  }

  // Alguien llega o regresa con la partida empezada. Devuelve true si hay que
  // mandarle el inicio; en Blast puede retomar su tablero o empezar tarde.
  rejoin(p, round) {
    if (round === undefined || this.out.has(p.id)) return false;
    const before = this.entered.has(p.id);
    const back = () => {
      p.alive = p.inRound = true;
      p.movedAt ||= Date.now();
      p.score = this.entered.get(p.id) || 0;
      this.entered.set(p.id, p.score);
    };
    if (before && round === this.round) { back(); return false; }
    if (this.kind === 'serpiente' && before && this.arena?.isAlive(p.id)) { back(); return true; }
    if (this.kind === 'blast' && (before || this.byPoints())) { back(); return true; }
    if (this.kind === 'ajedrez' && before) { back(); return true; }
    if (p.alive) {
      p.alive = false;
      this.out.add(p.id);
      this.deliver({ t: 'ko', id: p.id, round: this.round });
      this.finish();
    }
    return false;
  }

  reject(conn, why) {
    conn.send({ t: 'reject', why, v: VERSION, max: MAX_PLAYERS[this.kind] });
    setTimeout(() => conn.close(), 500);
  }

  check() {
    const now = Date.now();
    // Si este celular estuvo dormido, el silencio fue suyo y no de los demás.
    if (this.lastCheck && now - this.lastCheck > PING_MS * 3) for (const p of this.players) p.seen = p.movedAt = now;
    this.lastCheck = now;
    // Cada celular lleva su reloj; esto saca a quien se quedó sin responder.
    if (this.playing && this.endures()) {
      for (const p of [...this.players]) if (p.alive && now - p.movedAt > (MOVE_SECONDS + 6) * 1000) this.handle(p, { t: 'ko', round: this.round });
    }
    // Una serpiente detenida es de alguien que se fue a otra app o perdió la señal
    if (this.playing && this.kind === 'serpiente') {
      for (const p of [...this.players]) if (p.alive && now - p.movedAt > SNAKE_SILENCE_MS) this.handle(p, { t: 'ko', round: this.round });
    }
    for (const p of this.players.slice(1)) if (now - p.seen > (this.chess ? CHESS_SILENCE_MS : SILENCE_MS)) this.remove(p);
    // Se repite por si se perdió un aviso
    this.sendChess();
    this.broadcast({ t: 'ping' });
    // Por el respaldo se puede perder un aviso: cada tanto se repite cómo va la sala
    this.beats = (this.beats || 0) + 1;
    if (this.beats % 4 === 0) for (const p of this.players) if (p.conn?.relayed) this.to(p, this.lobbyMsg());
    // En la sala se renueva la señal de vez en cuando, por si se cortó sin avisar
    if (!this.playing && !document.hidden && now - this.freshAt > 45000) { this.freshAt = now; this.wake(); }
  }

  remove(p) {
    if (!this.players.includes(p)) return;
    this.players = this.players.filter((q) => q !== p);
    const c = p.conn;
    p.conn = null;
    c?.close();
    this.arena?.kill(p.id);
    if (p.alive) { p.alive = false; this.deliver({ t: 'ko', id: p.id, round: this.round }); }
    this.lobby();
    this.finish();
  }

  to(p, m) {
    if (p.id === 'host') this.emit(m);
    // Con la red atorada no se amontonan posiciones viejas
    else if (m.t === 'snake' && p.conn?.dataChannel?.bufferedAmount > 3000) return;
    else if (p.conn?.open) p.conn.send(m);
  }

  broadcast(m, except) { for (const p of this.players) if (p !== except && p.id !== 'host') this.to(p, m); }
  deliver(m, except) { for (const p of [...this.players]) if (p !== except) this.to(p, m); }

  byPoints() { return this.kind === 'blast' && this.rule === 'puntos'; }
  endures() { return this.kind === 'blast' && this.rule === 'aguante'; }
  // Modalidades en que se comparan los puntos
  counts() { return this.kind === 'blast' && this.rule !== 'aguante'; }

  lobby() { this.deliver(this.lobbyMsg()); }

  lobbyMsg() {
    const players = this.players.map(({ id, name, wins, alive }) => ({ id, name, wins, alive }));
    return { t: 'lobby', players, playing: this.playing, round: this.round, kind: this.kind, rule: this.rule };
  }

  setKind(kind, rule) {
    if (this.playing || this.players.length > MAX_PLAYERS[kind]) return;
    this.kind = kind;
    this.rule = rule;
    this.lobby();
  }

  start() {
    if (this.playing || this.players.length < 2) return;
    this.playing = true;
    this.round++;
    this.out.clear();
    this.entered.clear();
    for (const p of this.players) { p.alive = p.inRound = true; p.score = 0; p.movedAt = Date.now(); this.entered.set(p.id, 0); }
    this.lobby();
    this.startedAt = Date.now();
    this.startMsg = { t: 'start', kind: this.kind, rule: this.rule, round: this.round, seed: crypto.getRandomValues(new Uint32Array(1))[0] };
    this.arena = null;
    clearTimeout(this.snakeTimer);
    this.snakeTimer = 0;
    clearTimeout(this.finishTimer);
    this.finishTimer = 0;
    this.chess = null;
    if (this.kind === 'ajedrez') {
      // Se turnan las blancas en cada partida
      this.startMsg.white = this.players[this.round % 2 ? 0 : 1].id;
      this.deal([]);
    }
    this.deliver(this.startMsg);
    if (this.kind !== 'serpiente') return;
    this.arena = new Arena({ seed: this.startMsg.seed, ids: this.players.map((p) => p.id) });
    this.sendSnakes();
  }

  /* Serpiente: cada quien manda su posición; aquí se juntan y se reparten completas,
     de modo que si una se pierde o se atrasa, la siguiente la suple */

  sendSnakes() {
    clearTimeout(this.snakeTimer);
    this.snakeTimer = 0;
    this.sentAt = performance.now();
    if (this.arena) this.deliver({ t: 'snake', round: this.round, ...this.arena.frame() });
  }

  soonSnakes() {
    if (performance.now() - this.sentAt >= SNAKE_SEND_MS) this.sendSnakes();
    else this.snakeTimer ||= setTimeout(() => this.sendSnakes(), SNAKE_SEND_MS);
  }

  /* Ajedrez: aquí está la partida buena. Se reparte siempre la lista completa de
     jugadas, así quien se perdió algo o recargó la página se pone al día solo */

  deal(moves) {
    this.chess = replay(moves);
    this.offer = null;          // quién ofrece empate
    this.offered = {};          // en qué jugada lo ofreció cada quien, para no insistir
    this.keepChess();
  }

  sendChess() {
    if (!this.playing || !this.chess) return;
    const away = this.players.find((p) => p.id !== 'host' && Date.now() - p.seen > AWAY_MS)?.id;
    this.deliver({ t: 'chess', round: this.round, moves: this.chess.list().join(' '), offer: this.offer, away });
  }

  // Si el navegador descarta la página del anfitrión, la partida no se pierde
  keepChess() {
    page.set('bloques.sala.ajedrez', this.playing && this.chess ? {
      code: this.code, start: this.startMsg, moves: this.chess.list(), players: this.players.slice(1).map(({ id, name }) => ({ id, name })),
    } : null);
  }

  recover() {
    const g = page.get('bloques.sala.ajedrez');
    if (g?.code !== this.code || g.start?.kind !== 'ajedrez' || g.players?.length !== 1) return;
    const [{ id, name }] = g.players;
    this.players.push({ id, name: cleanName(name), wins: this.wins[id] || 0, conn: null, seen: Date.now() });
    this.kind = 'ajedrez';
    this.round = g.start.round;
    this.startMsg = g.start;
    this.startedAt = Date.now();
    this.playing = true;
    for (const p of this.players) { p.alive = p.inRound = true; p.score = 0; this.entered.set(p.id, 0); }
    this.deal(g.moves);
  }

  // El anfitrión, ya con su pantalla lista, retoma la partida recuperada
  resume() {
    this.lobby();
    this.emit({ ...this.startMsg, late: true });
    this.sendChess();
  }

  chessMove(p, m) {
    const g = this.chess;
    // Una repetida o atrasada no se juega: basta con recordarle cómo va
    if (m.n !== g.played.length || p.id !== this.toMove() || !g.play(String(m.move))) return this.sendChess();
    // Mover es decir que no al empate que ofreció el otro
    if (this.offer !== p.id) this.offer = null;
    this.keepChess();
    this.sendChess();
    const r = g.result();
    if (!r) return;
    const white = this.startMsg.white;
    this.finish({ why: r.why, winner: r.winner ? this.players.find((q) => (q.id === white) === (r.winner > 0)) : null });
  }

  toMove() { return this.players.find((q) => (q.id === this.startMsg.white) === (this.chess.side > 0))?.id; }

  chessDraw(p) {
    if (this.offer && this.offer !== p.id) return this.finish({ why: 'acuerdo', winner: null });
    if (this.offered[p.id] === this.chess.played.length) return;
    this.offered[p.id] = this.chess.played.length;
    this.offer = p.id;
    this.sendChess();
  }

  // Mensajes del jugador local
  send(m) { this.handle(this.players[0], m); }

  handle(p, m) {
    if (m.t === 'ping' && m.ko) m = { t: 'ko', round: m.ko };
    if (!this.playing || m.round !== this.round || !p.alive) return;
    if (m.t === 'snake') {
      if (!this.arena?.take(p.id, m)) return;
      p.movedAt = Date.now();
      this.soonSnakes();
      return;
    }
    if (this.kind === 'ajedrez') {
      if (m.t === 'move') this.chessMove(p, m);
      else if (m.t === 'draw') this.chessDraw(p);
      else if (m.t === 'ko') { p.alive = false; this.finish({ why: 'rindio', winner: this.players.find((q) => q !== p) }); }
      return;
    }
    if (m.t === 'state' && this.kind === 'serpiente') return;
    if (m.t === 'state') {
      const blast = this.kind === 'blast';
      if (!(blast ? /^[IOTSZJLG.]{64}$/ : /^[IOTSZJLG.]{200}$/).test(m.b)) return;
      p.score = Math.max(0, Math.floor(+m.s) || 0);
      p.movedAt = Date.now();
      this.entered.set(p.id, p.score);
      this.deliver({ t: 'state', id: p.id, b: m.b, s: p.score, round: m.round }, p);
      if (this.counts()) this.finish();
    } else if (m.t === 'attack' && this.kind === 'clasico') {
      const n = Math.min(20, Math.floor(+m.n)) || 0;
      const rivals = this.players.filter((q) => q !== p && q.alive);
      if (n < 1 || !rivals.length) return;
      const target = rivals[Math.floor(Math.random() * rivals.length)];
      this.to(target, { t: 'garbage', n, from: p.id, round: m.round });
    } else if (m.t === 'ko') {
      p.alive = false;
      this.out.add(p.id);
      this.deliver({ t: 'ko', id: p.id, round: m.round });
      if (this.kind !== 'serpiente') return this.finish();
      this.arena?.kill(p.id);
      this.sendSnakes();
      // Un respiro por si las últimas chocaron a la vez: entonces es empate
      if (this.players.filter((q) => q.alive).length < 2) this.finishTimer ||= setTimeout(() => { this.finishTimer = 0; this.finish(); }, 350);
    }
  }

  // En Ajedrez llega ya decidido quién ganó y por qué
  finish(given) {
    if (!this.playing) return;
    const alive = this.players.filter((p) => p.alive);
    if (!given && alive.length > 1) return;
    let winner = given ? given.winner : alive[0];
    // En Clásico, en Serpiente y en Más aguante gana el último que quede.
    if (this.counts()) {
      // Gana el puntaje mayor. Si solo queda uno y ya va arriba, no hay que esperar.
      const all = this.players.filter((p) => p.inRound).sort((a, b) => b.score - a.score);
      const top = all.length === 1 || all[0]?.score > all[1]?.score ? all[0] : null;
      if (winner && winner !== top) return;
      winner = top;
    }
    this.playing = false;
    this.arena = null;
    const why = given?.why || (this.chess ? 'fue' : null);
    this.chess = null;
    this.keepChess();
    for (const p of this.players) p.alive = p.inRound = false;
    if (winner) {
      this.wins[winner.id] = ++winner.wins;
      page.set('bloques.ganadas', this.wins);
    }
    this.lobby();
    const scores = this.counts() ? Object.fromEntries(this.players.map((p) => [p.id, p.score || 0])) : null;
    this.deliver({ t: 'end', winner: winner?.id ?? null, scores, why, round: this.round });
  }

  leave() {
    this.broadcast({ t: 'bye' });
    page.set('bloques.anfitrion', false);
    page.set('bloques.ganadas', {});
    page.set('bloques.sala.ajedrez', null);
    this.close();
  }
}

export class GuestRoom extends Room {
  constructor(name, code, on) {
    super(name, on);
    this.isHost = false;
    page.set('bloques.anfitrion', false);
    this.code = cleanCode(code);
    this.round = 0;
    // Por celular: quien cierra la página y vuelve a abrir la liga es la misma persona
    this.id = String(store.get('bloques.id') || page.get('bloques.id') || newId());
    store.set('bloques.id', this.id);
    page.set('bloques.id', this.id);
    this.timer = setInterval(() => this.check(), PING_MS);
    this.open();
  }

  open() {
    if (this.closed) return;
    const peer = new Peer(peerOptions());
    this.startRelay();
    this.peer = peer;
    peer.on('open', () => { if (this.peer === peer && !this.conn?.open) this.connect(); });
    peer.on('disconnected', () => { if (this.peer === peer && !peer.destroyed) this.reconnect(); });
    peer.on('error', (e) => {
      if (this.closed || this.peer !== peer) return;
      if (e.type === 'browser-incompatible') return this.emit({ t: 'closed', why: 'browser' });
      if (e.type === 'peer-unavailable') this.emit({ t: 'searching', why: 'absent' });
      else if (!this.conn?.open) this.emit({ t: 'signal' });
      if (peer.destroyed) this.retryTimer = setTimeout(() => this.open(), RETRY_MS);
      else if (peer.disconnected) this.reconnect();
      else this.retry();
    });
  }

  startRelay() {
    if (this.relay || this.relayTimer) return;
    this.relayTimer = setTimeout(() => {
      this.relayTimer = 0;
      if (this.closed || this.conn?.open) return;
      const relay = new RelayGuest(this.code, (link) => {
        if (this.closed || this.relay !== relay || this.conn?.open) return link.close();
        this.adopt(link);
        this.greet(link);
      });
      this.relay = relay;
    }, RELAY_MS);
  }

  stopRelay() {
    clearTimeout(this.relayTimer);
    this.relayTimer = 0;
    this.relay?.close();
    this.relay = null;
  }

  // Tras dormirse el celular, por el respaldo se vuelve a saludar para ponerse al día
  wakeRelay() { if (this.conn?.relayed) this.lost(); }

  retry(ms = RETRY_MS) {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (!this.closed && !this.conn?.open) this.connect();
    }, ms);
  }

  connect() {
    if (this.closed || !this.peer || this.peer.destroyed || this.peer.disconnected) return;
    const conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
    if (!conn) return this.retry();
    this.adopt(conn);
    this.openTimer = setTimeout(() => {
      if (this.conn !== conn || conn.open) return;
      // Se empieza de cero: la señal pudo haberse quedado muerta
      this.emit({ t: 'searching', why: 'blocked' });
      this.conn = null;
      const p = this.peer;
      this.peer = null;
      p?.destroy();
      this.open();
    }, TRY_MS);
    conn.on('open', () => {
      if (this.conn !== conn) return;
      this.stopRelay();
      this.greet(conn);
    });
  }

  greet(conn) {
    clearTimeout(this.openTimer);
    clearTimeout(this.retryTimer);
    this.seen = Date.now();
    this.relayed = !!conn.relayed;
    conn.send({ t: 'hello', v: VERSION, id: this.id, page: PAGE, round: this.round, name: this.name });
  }

  adopt(conn) {
    clearTimeout(this.openTimer);
    const old = this.conn;
    this.conn = conn;
    old?.close();
    conn.on('data', (m) => {
      if (this.conn !== conn || !m || typeof m !== 'object') return;
      this.seen = Date.now();
      if (m.t === 'ping') return;
      if (m.t === 'bye') return this.finish('host');
      if (m.t === 'reject') return this.finish(m.why, m);
      this.emit(m);
    });
    conn.on('close', () => { if (this.conn === conn) this.lost(); });
    conn.on('error', () => {});
  }

  lost() {
    if (this.closed) return;
    const old = this.conn;
    this.conn = null;
    old?.close();
    this.stopRelay();
    this.startRelay();
    this.emit({ t: 'searching', again: true });
    this.retry(500);
  }

  finish(why, info) {
    this.emit({ t: 'closed', why, max: info?.max, newer: info?.v > VERSION });
    this.close();
  }

  check() {
    if (!this.conn?.open) return;
    const now = Date.now();
    if (this.lastCheck && now - this.lastCheck > PING_MS * 3) this.seen = now;
    this.lastCheck = now;
    if (now - this.seen > SILENCE_MS) return this.lost();
    this.conn.send({ t: 'ping', ko: this.koRound });
  }

  send(m) {
    if (m.t === 'ko') this.koRound = m.round;
    if (m.t === 'snake' && this.conn?.dataChannel?.bufferedAmount > 3000) return;
    if (this.conn?.open) this.conn.send(m);
  }

  leave() {
    this.send({ t: 'bye' });
    this.close();
  }
}
