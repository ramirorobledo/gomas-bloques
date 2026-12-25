// Sala de juego. El celular que crea la sala es el anfitrión: los demás se
// conectan directo a él y él reparte los mensajes y decide quién gana.
const PREFIX = 'gomas-bloques-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const VERSION = 2;
export const MAX_PLAYERS = 4;
export const BLAST_SECONDS = 180;
const SILENCE_MS = 12000;     // sin señales = se fue
const PING_MS = 2000;
const RETRY_MS = 2500;

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* modo privado */ } },
};
const randomText = (n, abc) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (v) => abc[v % abc.length]).join('');
const newId = () => randomText(12, 'abcdefghijkmnpqrstuvwxyz0123456789');

export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
export const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 12) || 'Jugador';

// Cada celular conserva su código de sala: la liga que mandes al grupo sigue sirviendo.
function ownRoom() {
  let r = store.get('bloques.sala');
  if (!r || !/^[A-Z]{4}$/.test(r.code)) {
    r = { code: randomText(4, ALPHABET), token: newId() };
    store.set('bloques.sala', r);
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
      if (document.hidden) this.hiddenAt = Date.now();
      else if (this.hiddenAt && Date.now() - this.hiddenAt > 2500) this.wake();
    };
    document.addEventListener('visibilitychange', this.onVisible);
  }

  emit(m) { if (!this.closed) this.listener(m); }

  // Al volver de WhatsApp el navegador pudo haber cortado la señal: se rehace.
  wake() {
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
    clearInterval(this.timer);
    clearTimeout(this.reTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.openTimer);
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
    this.rule = 'puntos';   // Blast: 'puntos' o 'aguante'
    this.round = 0;
    this.timer = setInterval(() => this.check(), PING_MS);
    this.open();
  }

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
    let player = null;
    conn.on('data', (m) => {
      if (this.closed || !m || typeof m !== 'object') return;
      if (m.t === 'hello' && !player) {
        if (m.v !== VERSION) return this.reject(conn, 'version');
        const id = String(m.id || '').slice(0, 24);
        if (!id || id === 'host') return;
        player = this.players.find((p) => p.id === id);
        if (player) {
          const old = player.conn;
          player.conn = conn;
          if (old && old !== conn) old.close();
        } else {
          if (this.players.length >= MAX_PLAYERS) return this.reject(conn, 'full');
          player = { id, wins: 0, alive: false, conn };
          this.players.push(player);
        }
        player.name = cleanName(m.name);
        player.seen = Date.now();
        this.lobby();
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

  reject(conn, why) {
    conn.send({ t: 'reject', why });
    setTimeout(() => conn.close(), 500);
  }

  check() {
    const now = Date.now();
    // Si este celular estuvo dormido, el silencio fue suyo y no de los demás.
    if (this.lastCheck && now - this.lastCheck > PING_MS * 3) for (const p of this.players) p.seen = now;
    this.lastCheck = now;
    // En Blast hay límite de tiempo: si alguien nunca avisó que acabó, se cierra igual.
    if (this.playing && this.byPoints() && now - this.startedAt > (BLAST_SECONDS + 10) * 1000) {
      for (const p of this.players) p.alive = false;
      this.finish();
    }
    for (const p of this.players.slice(1)) if (now - p.seen > SILENCE_MS) this.remove(p);
    this.broadcast({ t: 'ping' });
  }

  remove(p) {
    if (!this.players.includes(p)) return;
    this.players = this.players.filter((q) => q !== p);
    const c = p.conn;
    p.conn = null;
    c?.close();
    if (p.alive) { p.alive = false; this.deliver({ t: 'ko', id: p.id, round: this.round }); }
    this.lobby();
    this.finish();
  }

  to(p, m) {
    if (p.id === 'host') this.emit(m);
    else if (p.conn?.open) p.conn.send(m);
  }

  broadcast(m, except) { for (const p of this.players) if (p !== except && p.id !== 'host') this.to(p, m); }
  deliver(m, except) { for (const p of [...this.players]) if (p !== except) this.to(p, m); }

  byPoints() { return this.kind === 'blast' && this.rule === 'puntos'; }

  lobby() {
    const players = this.players.map(({ id, name, wins, alive }) => ({ id, name, wins, alive }));
    this.deliver({ t: 'lobby', players, playing: this.playing, round: this.round, kind: this.kind, rule: this.rule });
  }

  setKind(kind, rule) {
    if (this.playing) return;
    this.kind = kind;
    this.rule = rule;
    this.lobby();
  }

  start() {
    if (this.playing || this.players.length < 2) return;
    this.playing = true;
    this.round++;
    this.startedAt = Date.now();
    for (const p of this.players) { p.alive = p.inRound = true; p.score = 0; }
    this.lobby();
    this.deliver({ t: 'start', kind: this.kind, rule: this.rule, round: this.round, seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  }

  // Mensajes del jugador local
  send(m) { this.handle(this.players[0], m); }

  handle(p, m) {
    if (!this.playing || m.round !== this.round || !p.alive) return;
    if (m.t === 'state') {
      const blast = this.kind === 'blast';
      if (!(blast ? /^[IOTSZJLG.]{64}$/ : /^[IOTSZJLG.]{200}$/).test(m.b)) return;
      if (blast) p.score = Math.max(0, Math.floor(+m.s) || 0);
      this.deliver({ t: 'state', id: p.id, b: m.b, s: p.score, round: m.round }, p);
      if (blast) this.finish();
    } else if (m.t === 'attack' && this.kind === 'clasico') {
      const n = Math.min(20, Math.floor(+m.n)) || 0;
      const rivals = this.players.filter((q) => q !== p && q.alive);
      if (n < 1 || !rivals.length) return;
      const target = rivals[Math.floor(Math.random() * rivals.length)];
      this.to(target, { t: 'garbage', n, from: p.id, round: m.round });
    } else if (m.t === 'ko') {
      p.alive = false;
      this.deliver({ t: 'ko', id: p.id, round: m.round });
      this.finish();
    }
  }

  finish() {
    if (!this.playing) return;
    const alive = this.players.filter((p) => p.alive);
    if (alive.length > 1) return;
    let winner = alive[0];
    if (this.byPoints()) {
      // Gana quien haga más puntos. Si solo queda uno y ya va arriba, no hay que esperar.
      const all = this.players.filter((p) => p.inRound).sort((a, b) => b.score - a.score);
      const top = all.length === 1 || all[0]?.score > all[1]?.score ? all[0] : null;
      if (winner && winner !== top) return;
      winner = top;
    }
    this.playing = false;
    for (const p of this.players) p.alive = p.inRound = false;
    if (winner) winner.wins++;
    this.lobby();
    const scores = this.kind === 'blast' ? Object.fromEntries(this.players.map((p) => [p.id, p.score || 0])) : null;
    this.deliver({ t: 'end', winner: winner?.id ?? null, scores, round: this.round });
  }

  leave() {
    this.broadcast({ t: 'bye' });
    this.close();
  }
}

export class GuestRoom extends Room {
  constructor(name, code, on) {
    super(name, on);
    this.isHost = false;
    this.code = cleanCode(code);
    // Por pestaña, para que recargar la página conserve el lugar
    let id = null;
    try { id = sessionStorage.getItem('bloques.id'); } catch { /* nada */ }
    this.id = id || newId();
    try { sessionStorage.setItem('bloques.id', this.id); } catch { /* nada */ }
    this.timer = setInterval(() => this.check(), PING_MS);
    this.open();
  }

  open() {
    if (this.closed) return;
    const peer = new Peer(peerOptions());
    this.peer = peer;
    peer.on('open', () => { if (!this.conn?.open) this.connect(); });
    peer.on('disconnected', () => { if (!peer.destroyed) this.reconnect(); });
    peer.on('error', (e) => {
      if (this.closed || this.peer !== peer) return;
      if (e.type === 'browser-incompatible') return this.emit({ t: 'closed', why: 'browser' });
      if (e.type === 'peer-unavailable') this.emit({ t: 'searching' });
      else if (!this.conn?.open) this.emit({ t: 'signal' });
      if (peer.destroyed) this.retryTimer = setTimeout(() => this.open(), RETRY_MS);
      else if (peer.disconnected) this.reconnect();
      else this.retry();
    });
  }

  retry(ms = RETRY_MS) {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (!this.closed && !this.conn?.open) this.connect();
    }, ms);
  }

  connect() {
    if (this.closed || !this.peer || this.peer.destroyed || this.peer.disconnected) return;
    clearTimeout(this.openTimer);
    const old = this.conn;
    this.conn = null;
    old?.close();
    const conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
    if (!conn) return this.retry();
    this.conn = conn;
    this.openTimer = setTimeout(() => {
      if (this.conn === conn && !conn.open) { this.emit({ t: 'searching' }); this.connect(); }
    }, 12000);
    conn.on('open', () => {
      if (this.conn !== conn) return;
      clearTimeout(this.openTimer);
      this.seen = Date.now();
      conn.send({ t: 'hello', v: VERSION, id: this.id, name: this.name });
    });
    conn.on('data', (m) => {
      if (this.conn !== conn || !m || typeof m !== 'object') return;
      this.seen = Date.now();
      if (m.t === 'ping') return;
      if (m.t === 'bye') return this.finish('host');
      if (m.t === 'reject') return this.finish(m.why);
      this.emit(m);
    });
    conn.on('close', () => { if (this.conn === conn) this.lost(); });
    conn.on('error', () => {});
  }

  lost() {
    if (this.closed) return;
    this.conn = null;
    this.emit({ t: 'searching', again: true });
    this.retry(500);
  }

  finish(why) {
    this.emit({ t: 'closed', why });
    this.close();
  }

  check() {
    if (!this.conn?.open) return;
    const now = Date.now();
    if (this.lastCheck && now - this.lastCheck > PING_MS * 3) this.seen = now;
    this.lastCheck = now;
    if (now - this.seen > SILENCE_MS) { const c = this.conn; this.lost(); c.close(); return; }
    this.conn.send({ t: 'ping' });
  }

  send(m) { if (this.conn?.open) this.conn.send(m); }

  leave() {
    this.send({ t: 'bye' });
    this.close();
  }
}
