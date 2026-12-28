// La computadora en Ajedrez: busca la mejor jugada varias jugadas adelante.
import { replay, uci, from, to, promo, P, B, R, Q } from './chess-engine.js?v=24';

export const LEVELS = {
  // slip: qué tan seguido juega sin pensar; noise: qué tanto se equivoca al comparar (100 = un peón)
  facil: { depth: 2, noise: 90, slip: 0.3 },
  medio: { depth: 2, noise: 30, slip: 0 },
  dificil: { depth: 30, noise: 0, slip: 0, ms: 1500 },
};
const VALUE = [0, 100, 320, 330, 500, 950, 0];
const INF = 30000, MATE = 29000;
const SIZE = 1 << 18;
const EXACT = 1, LOWER = 2, UPPER = 3;

let tt = null;
const memory = () => (tt ||= { lo: new Int32Array(SIZE), hi: new Int32Array(SIZE), move: new Int32Array(SIZE), score: new Int16Array(SIZE), depth: new Int8Array(SIZE), kind: new Uint8Array(SIZE) });

class Search {
  constructor(game, ms = Infinity) {
    this.g = game;
    this.t = memory();
    this.t.kind.fill(0);
    this.nodes = 0;
    this.stop = false;
    this.limit = performance.now() + ms;
    this.killers = [];
    this.history = new Int32Array(13 * 128);
    // Posiciones ya vistas en la partida, para no repetir sin querer
    this.seen = [];
    const again = replay([]);
    this.seen.push(again.hashLo());
    for (const x of game.played) { again.make(x.m); this.seen.push(again.hashLo()); }
  }

  evaluate() {
    const g = this.g, ph = Math.min(24, g.phase);
    let v = (g.mg * ph + g.eg * (24 - ph)) / 24;
    // Con ventaja clara y pocas piezas, conviene acercar el rey propio al contrario
    if (ph < 10 && Math.abs(v) > 300) {
      const [a, b] = g.kings;
      const far = Math.max(Math.abs((a >> 4) - (b >> 4)), Math.abs((a & 7) - (b & 7)));
      v += Math.sign(v) * (14 - far * 2) * 2;
    }
    v += this.shape();
    return Math.round(v) * g.side + 8;
  }

  // Peones doblados o aislados, pareja de alfiles y torres en columna abierta
  shape() {
    const b = this.g.board, w = [0, 0, 0, 0, 0, 0, 0, 0], k = [0, 0, 0, 0, 0, 0, 0, 0];
    let v = 0, wb = 0, kb = 0;
    const rooks = [];
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) { s += 7; continue; }
      const p = b[s];
      if (p === P) w[s & 7]++; else if (p === -P) k[s & 7]++;
      else if (p === B) wb++; else if (p === -B) kb++;
      else if (p === R || p === -R) rooks.push(s);
    }
    if (wb > 1) v += 30;
    if (kb > 1) v -= 30;
    for (let f = 0; f < 8; f++) {
      if (w[f]) v -= (w[f] - 1) * 14 + (w[f - 1] || w[f + 1] ? 0 : 12);
      if (k[f]) v += (k[f] - 1) * 14 + (k[f - 1] || k[f + 1] ? 0 : 12);
    }
    for (const s of rooks) {
      const mine = b[s] > 0 ? w : k, other = b[s] > 0 ? k : w;
      if (!mine[s & 7]) v += (other[s & 7] ? 10 : 20) * Math.sign(b[s]);
    }
    return v;
  }

  order(list, first, ply) {
    const b = this.g.board, kill = this.killers[ply] || [];
    const rank = (m) => {
      if (m === first) return 1e9;
      const prey = Math.abs(b[to(m)]), who = b[from(m)];
      if (prey || promo(m)) return 1e8 + VALUE[prey] * 10 + VALUE[promo(m)] * 10 - VALUE[Math.abs(who)] / 10;
      if (kill.includes(m)) return 1e7;
      return this.history[(who + 6) * 128 + to(m)];
    };
    return list.map((m) => [rank(m), m]).sort((x, y) => y[0] - x[0]).map((x) => x[1]);
  }

  tick() { if (!(++this.nodes & 1023) && performance.now() > this.limit) this.stop = true; }

  // Sigue las capturas hasta que la posición se calma
  quiet(alpha, beta, ply) {
    this.tick();
    if (this.stop) return 0;
    const g = this.g, check = g.inCheck();
    let best = -INF;
    if (!check || ply > 40) {
      best = this.evaluate();
      if (best >= beta || ply > 40) return best;
      if (best > alpha) alpha = best;
    }
    const calm = best;
    let any = false;
    for (const m of this.order(g.pseudo(!check), 0, ply)) {
      // Una captura que ni ganando la pieza alcanza no se revisa
      if (!check && !promo(m) && calm + VALUE[Math.abs(g.board[to(m)])] + 200 < alpha) continue;
      if (!g.make(m)) continue;
      any = true;
      const v = -this.quiet(-beta, -alpha, ply + 1);
      g.unmake();
      if (this.stop) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return check && !any ? ply - MATE : best;
  }

  search(depth, alpha, beta, ply, canPass = true) {
    const g = this.g, t = this.t, lo = g.hashLo(), hi = g.hashHi();
    if (g.half >= 100) return 0;
    for (let i = this.seen.length - 2, n = g.half; i >= 0 && n > 0; i -= 1, n--) if (this.seen[i] === lo && i !== this.seen.length - 1) return 0;
    const check = g.inCheck();
    if (check) depth++;
    if (depth <= 0) return this.quiet(alpha, beta, ply);
    this.tick();
    if (this.stop) return 0;

    const slot = lo & (SIZE - 1);
    let first = 0;
    if (t.kind[slot] && t.lo[slot] === lo && t.hi[slot] === hi) {
      first = t.move[slot];
      if (t.depth[slot] >= depth && beta - alpha === 1) {
        let v = t.score[slot];
        if (v > MATE - 200) v -= ply; else if (v < 200 - MATE) v += ply;
        const k = t.kind[slot];
        if (k === EXACT || (k === LOWER && v >= beta) || (k === UPPER && v <= alpha)) return v;
      }
    }
    // Si aun regalando el turno va ganando, no hace falta buscar más
    if (canPass && !check && depth > 2 && g.phase > 6 && beta - alpha === 1 && this.evaluate() >= beta) {
      const ep = g.ep;
      g.ep = -1; g.side = -g.side;
      this.seen.push(g.hashLo());
      const v = -this.search(depth - 3, -beta, 1 - beta, ply + 1, false);
      this.seen.pop();
      g.side = -g.side; g.ep = ep;
      if (this.stop) return 0;
      if (v >= beta) return v > MATE - 200 ? beta : v;
    }

    let best = -INF, pick = 0, n = 0;
    const start = alpha;
    for (const m of this.order(g.pseudo(), first, ply)) {
      const hot = g.board[to(m)] || promo(m), who = g.board[from(m)];
      if (!g.make(m)) continue;
      n++;
      this.seen.push(g.hashLo());
      let v;
      if (n === 1) v = -this.search(depth - 1, -beta, -alpha, ply + 1);
      else {
        // Las últimas de la lista se revisan primero con menos profundidad
        const less = n > 4 && depth > 2 && !hot && !check ? (n > 12 ? 2 : 1) : 0;
        v = -this.search(depth - 1 - less, -alpha - 1, -alpha, ply + 1);
        if (v > alpha && less) v = -this.search(depth - 1, -alpha - 1, -alpha, ply + 1);
        if (v > alpha && v < beta) v = -this.search(depth - 1, -beta, -alpha, ply + 1);
      }
      this.seen.pop();
      g.unmake();
      if (this.stop) return 0;
      if (v > best) { best = v; pick = m; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        if (!hot) {
          this.killers[ply] = [m, (this.killers[ply] || [])[0]];
          this.history[(who + 6) * 128 + to(m)] += depth * depth;
        }
        break;
      }
    }
    if (!n) return check ? ply - MATE : 0;
    t.lo[slot] = lo; t.hi[slot] = hi; t.move[slot] = pick; t.depth[slot] = depth;
    t.score[slot] = best > MATE - 200 ? best + ply : best < 200 - MATE ? best - ply : best;
    t.kind[slot] = best >= beta ? LOWER : best > start ? EXACT : UPPER;
    return best;
  }

  // Califica cada jugada posible; 'exact' da la calificación de todas y no solo de la mejor
  root(list, depth, exact) {
    let alpha = -INF;
    const out = [];
    for (const m of list) {
      this.g.make(m);
      this.seen.push(this.g.hashLo());
      let v;
      if (exact || !out.length) v = -this.search(depth - 1, -INF, exact ? INF : -alpha, 1);
      else {
        v = -this.search(depth - 1, -alpha - 1, -alpha, 1);
        if (v > alpha && !this.stop) v = -this.search(depth - 1, -INF, -alpha, 1);
      }
      this.seen.pop();
      this.g.unmake();
      if (this.stop) break;
      out.push([v, m]);
      alpha = Math.max(alpha, v);
    }
    return out.sort((a, b) => b[0] - a[0]);
  }
}

// Recibe las jugadas de la partida y devuelve la suya, como e2e4
export function think(played, level, { ms, random = Math.random } = {}) {
  const g = replay(played), set = LEVELS[level] || LEVELS.medio;
  const legal = g.moves();
  if (!legal.length || g.result()) return null;
  const s = new Search(g, ms ?? set.ms);
  if (!set.ms) {
    const depth = random() < set.slip ? 1 : set.depth;
    const scored = s.root(legal, depth, true).map(([v, m]) => [v + (Math.abs(v) > MATE - 200 ? 0 : (random() - 0.5) * 2 * set.noise), m]);
    return uci(scored.sort((a, b) => b[0] - a[0])[0][1]);
  }
  // Al principio varía entre jugadas casi iguales, para no abrir siempre igual
  if (played.length < 8) {
    const good = s.root(legal, 4, true);
    if (good.length === legal.length) {
      const near = good.filter(([v]) => v >= good[0][0] - 18);
      if (near.length > 1) return uci(near[Math.floor(random() * near.length)][1]);
    }
  }
  let best = s.order(legal, 0, 0);
  for (let d = 1; d <= set.depth; d++) {
    const done = s.root(best, d, false);
    // Si se acabó el tiempo a medias, lo ya revisado sirve: la mejor anterior va primero
    if (done.length) best = [...done.map((x) => x[1]), ...best.filter((m) => !done.some((x) => x[1] === m))];
    if (s.stop || Math.abs(done[0][0]) > MATE - 200 || (legal.length === 1 && d > 1)) break;
  }
  return uci(best[0]);
}
