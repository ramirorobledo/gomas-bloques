// Reglas completas de ajedrez: movimientos, enroque, al paso, coronación y finales.
// Casilla = renglón * 16 + columna (a1 = 0, h8 = 119). Blancas 1, negras -1.
export const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
const STEPS = {
  [N]: [33, 31, 18, 14, -33, -31, -18, -14], [B]: [17, 15, -17, -15], [R]: [16, 1, -16, -1],
  [Q]: [17, 15, -17, -15, 16, 1, -16, -1], [K]: [17, 15, -17, -15, 16, 1, -16, -1],
};
const LETTERS = '.pnbrqk';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const name = (s) => 'abcdefgh'[s & 7] + ((s >> 4) + 1);
export const square = (t) => (t.charCodeAt(1) - 49) * 16 + t.charCodeAt(0) - 97;

// Una jugada cabe en un número: origen, destino y pieza al coronar
export const from = (m) => m & 127;
export const to = (m) => (m >> 7) & 127;
export const promo = (m) => m >> 14;
const pack = (a, b, p = 0) => a | (b << 7) | (p << 14);
export const uci = (m) => name(from(m)) + name(to(m)) + (promo(m) ? LETTERS[promo(m)] : '');

// Al mover el rey o una torre, o al comerla, se pierde ese enroque
const KEEP = new Uint8Array(128).fill(15);
KEEP[4] = 12; KEEP[7] = 14; KEEP[0] = 13; KEEP[116] = 3; KEEP[119] = 11; KEEP[112] = 7;

/* Valor de cada pieza según dónde está, al principio (mg) y al final (eg) de la partida */
const PHASE = [0, 0, 1, 1, 2, 4, 0];
const MG = [], EG = [];
for (let p = 0; p <= 6; p++) { MG.push(new Int16Array(128)); EG.push(new Int16Array(128)); }
for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
  const s = r * 16 + f;
  const c = 3.5 - Math.max(Math.abs(f - 3.5), Math.abs(r - 3.5));   // 0 en la orilla, 3 al centro
  const mid = 3.5 - Math.abs(f - 3.5);
  const set = (p, mg, eg) => { MG[p][s] = mg; EG[p][s] = eg; };
  set(P, 95 + [0, 0, 3, 8, 16, 32, 60, 0][r] + (mid === 3 ? [0, -18, 4, 22, 24, 10, 0, 0][r] : mid === 2 && r > 2 ? 6 : 0), 110 + [0, 0, 4, 14, 32, 65, 115, 0][r]);
  set(N, 305 + c * 14 - (r === 0 ? 8 : 0), 290 + c * 10);
  set(B, 325 + c * 7 - (r === 0 ? 10 : 0), 310 + c * 5);
  set(R, 490 + (r === 6 ? 18 : 0) + (mid >= 2 ? 6 : 0), 520 + (r === 6 ? 12 : 0));
  set(Q, 960 + c * 2, 960 + c * 8);
  set(K, r === 0 ? [18, 28, 14, -8, 0, -8, 30, 20][f] : -18 - r * 18, c * 16 - 24);
}

/* Huella de la posición, para reconocer las que se repiten */
let seed = 0x2545f491;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; };
const table = (n) => Int32Array.from({ length: n }, rnd);
const ZL = table(13 * 128), ZH = table(13 * 128), CL = table(16), CH = table(16), EL = table(128), EH = table(128);
const SL = rnd(), SH = rnd();

export class Chess {
  constructor(fen = START) {
    const [rows, side, castle, ep, half] = fen.split(' ');
    this.board = new Int8Array(128);
    this.kings = [0, 0];       // blancas, negras
    this.mg = this.eg = this.phase = this.lo = this.hi = 0;
    rows.split('/').forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (+ch) { f += +ch; continue; }
        const p = LETTERS.indexOf(ch.toLowerCase());
        this.put((7 - i) * 16 + f++, ch === ch.toLowerCase() ? -p : p);
      }
    });
    this.side = side === 'b' ? -1 : 1;
    this.castle = [...'KQkq'].reduce((v, ch, i) => v | (castle.includes(ch) ? 1 << i : 0), 0);
    this.ep = ep && ep !== '-' ? square(ep) : -1;
    this.half = +half || 0;
    this.past = [];            // para deshacer
    this.played = [];          // jugadas de la partida: { m, piece, taken, uci }
    this.keys = [this.key()];
  }

  put(s, p) {
    this.board[s] = p;
    const w = p > 0, a = w ? p : -p, t = w ? s : s ^ 112, i = (p + 6) * 128 + s;
    if (w) { this.mg += MG[a][t]; this.eg += EG[a][t]; } else { this.mg -= MG[a][t]; this.eg -= EG[a][t]; }
    this.phase += PHASE[a];
    this.lo ^= ZL[i]; this.hi ^= ZH[i];
    if (a === K) this.kings[w ? 0 : 1] = s;
  }

  lift(s) {
    const p = this.board[s];
    this.board[s] = 0;
    const w = p > 0, a = w ? p : -p, t = w ? s : s ^ 112, i = (p + 6) * 128 + s;
    if (w) { this.mg -= MG[a][t]; this.eg -= EG[a][t]; } else { this.mg += MG[a][t]; this.eg += EG[a][t]; }
    this.phase -= PHASE[a];
    this.lo ^= ZL[i]; this.hi ^= ZH[i];
    return p;
  }

  hashLo() { return this.lo ^ CL[this.castle] ^ (this.ep < 0 ? 0 : EL[this.ep]) ^ (this.side > 0 ? 0 : SL); }
  hashHi() { return this.hi ^ CH[this.castle] ^ (this.ep < 0 ? 0 : EH[this.ep]) ^ (this.side > 0 ? 0 : SH); }

  // ¿El bando 'by' ataca esta casilla?
  attacked(s, by) {
    const b = this.board;
    for (const d of [15, 17]) { const q = s - d * by; if (!(q & 0x88) && b[q] === by * P) return true; }
    for (const d of STEPS[N]) { const q = s + d; if (!(q & 0x88) && b[q] === by * N) return true; }
    const dirs = STEPS[K];
    for (let i = 0; i < 8; i++) {
      const d = dirs[i], line = i < 4 ? B : R;
      let q = s + d;
      if (q & 0x88) continue;
      if (b[q] === by * K) return true;
      while (!(q & 0x88)) {
        const p = b[q] * by;
        if (p) { if (p === line || p === Q) return true; break; }
        q += d;
      }
    }
    return false;
  }

  inCheck(side = this.side) { return this.attacked(this.kings[side > 0 ? 0 : 1], -side); }

  // Jugadas posibles sin revisar si dejan al rey en jaque; 'hot' = solo capturas y coronación
  pseudo(hot = false) {
    const out = [], b = this.board, me = this.side;
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) { s += 7; continue; }
      const p = b[s] * me;
      if (p <= 0) continue;
      if (p === P) {
        const last = me > 0 ? 7 : 0, one = s + 16 * me;
        const add = (t) => {
          if (t >> 4 === last) for (const x of hot ? [Q] : [Q, N, R, B]) out.push(pack(s, t, x)); else out.push(pack(s, t));
        };
        if (!b[one]) {
          if (!hot || one >> 4 === last) add(one);
          if (!hot && s >> 4 === (me > 0 ? 1 : 6) && !b[one + 16 * me]) out.push(pack(s, one + 16 * me));
        }
        for (const t of [one - 1, one + 1]) if (!(t & 0x88) && (b[t] * me < 0 || t === this.ep)) add(t);
        continue;
      }
      for (const d of STEPS[p]) {
        for (let t = s + d; !(t & 0x88); t += d) {
          const v = b[t] * me;
          if (v > 0) break;
          if (v < 0 || !hot) out.push(pack(s, t));
          if (v || p === N || p === K) break;
        }
      }
      if (p === K && !hot) {
        const c = me > 0 ? this.castle : this.castle >> 2;
        if (c & 3 && !this.attacked(s, -me)) {
          if (c & 1 && !b[s + 1] && !b[s + 2] && !this.attacked(s + 1, -me)) out.push(pack(s, s + 2));
          if (c & 2 && !b[s - 1] && !b[s - 2] && !b[s - 3] && !this.attacked(s - 1, -me)) out.push(pack(s, s - 2));
        }
      }
    }
    return out;
  }

  // Juega; si deja al propio rey en jaque se deshace y devuelve false
  make(m) {
    const a = from(m), t = to(m), me = this.side, p = this.board[a] * me;
    const at = p === P && t === this.ep && !this.board[t] && ((t - a) & 15) ? t - 16 * me : t;
    const taken = this.board[at];
    this.past.push(m, at, taken, this.castle, this.ep, this.half);
    if (taken) this.lift(at);
    this.lift(a);
    this.put(t, (promo(m) || p) * me);
    if (p === K && Math.abs(t - a) === 2) { const k = t > a; this.lift(k ? t + 1 : t - 2); this.put(k ? t - 1 : t + 1, R * me); }
    this.castle &= KEEP[a] & KEEP[t];
    this.ep = p === P && Math.abs(t - a) === 32 ? (a + t) >> 1 : -1;
    this.half = p === P || taken ? 0 : this.half + 1;
    this.side = -me;
    if (!this.inCheck(me)) return true;
    this.unmake();
    return false;
  }

  unmake() {
    const h = this.past;
    this.half = h.pop(); this.ep = h.pop(); this.castle = h.pop();
    const taken = h.pop(), at = h.pop(), m = h.pop(), a = from(m), t = to(m);
    const me = this.side = -this.side;
    const p = this.lift(t);
    this.put(a, promo(m) ? P * me : p);
    if (p === K * me && Math.abs(t - a) === 2) { const k = t > a; this.lift(k ? t - 1 : t + 1); this.put(k ? t + 1 : t - 2, R * me); }
    if (taken) this.put(at, taken);
  }

  moves() { return this.pseudo().filter((m) => this.make(m) && (this.unmake(), true)); }

  /* ---------- Partida ---------- */

  // Igual posición: mismas piezas, turno, enroques y al paso (si de veras se puede)
  key() {
    const ep = this.ep >= 0 && this.moves().some((m) => to(m) === this.ep && Math.abs(this.board[from(m)]) === P);
    return `${this.board.join('')}${this.side}|${this.castle}|${ep ? this.ep : ''}`;
  }

  // Juega un texto como e2e4 o e7e8q. Devuelve la jugada o null si no se vale.
  play(text) {
    const m = this.moves().find((x) => uci(x) === text);
    if (m === undefined || this.result()) return null;
    const piece = this.board[from(m)];
    this.make(m);
    const move = { m, piece, taken: this.past.at(-4), at: this.past.at(-5), uci: text };
    this.played.push(move);
    this.keys.push(this.key());
    this.done = undefined;
    return move;
  }

  undo() {
    if (!this.played.length) return null;
    this.unmake();
    this.keys.pop();
    this.done = undefined;
    return this.played.pop();
  }

  list() { return this.played.map((x) => x.uci); }

  // null si sigue, o { winner: 1, -1 o 0, why }
  result() {
    if (this.done === undefined) this.done = this.judge();
    return this.done;
  }

  judge() {
    if (!this.moves().length) return this.inCheck() ? { winner: -this.side, why: 'mate' } : { winner: 0, why: 'ahogado' };
    if (this.noMaterial()) return { winner: 0, why: 'material' };
    const now = this.keys.at(-1);
    if (this.keys.filter((k) => k === now).length > 2) return { winner: 0, why: 'repeticion' };
    if (this.half >= 100) return { winner: 0, why: 'cincuenta' };
    return null;
  }

  // Ni con ayuda se puede dar mate: solo reyes, una pieza menor, o alfiles todos del mismo color
  noMaterial() {
    let knights = 0;
    const bishops = [0, 0];
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) continue;
      const p = Math.abs(this.board[s]);
      if (p === P || p === R || p === Q) return false;
      if (p === N) knights++;
      if (p === B) bishops[((s >> 4) + s) & 1]++;
    }
    const b = bishops[0] + bishops[1];
    return knights + b < 2 || (!knights && (!bishops[0] || !bishops[1]));
  }
}

// Reconstruye una partida desde su lista de jugadas; se detiene en la primera inválida
export function replay(list) {
  const g = new Chess();
  for (const t of list) if (!g.play(t)) break;
  return g;
}
