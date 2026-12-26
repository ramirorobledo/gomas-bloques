// Reglas de Blast: tablero de 8×8, tres piezas a elegir, se limpian filas y columnas.
import { rng } from './engine.js?v=10';

export const N = 8;
export const STREAK_MOVES = 3;   // jugadas que aguanta el combo sin limpiar

const parse = (s) => s.split('/').flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [[x, y]] : [])));
// [color, peso, dibujos]
const FAMILIES = [
  ['T', 2, ['#']],
  ['I', 5, ['##', '#/#']],
  ['I', 7, ['###', '#/#/#']],
  ['I', 7, ['####', '#/#/#/#']],
  ['I', 5, ['#####', '#/#/#/#/#']],
  ['O', 7, ['##/##']],
  ['O', 4, ['###/###/###']],
  ['O', 7, ['###/###', '##/##/##']],
  ['J', 6, ['#./##', '.#/##', '##/#.', '##/.#']],
  ['J', 5, ['#../#../###', '..#/..#/###', '###/#../#..', '###/..#/..#']],
  ['L', 10, ['#./#./##', '.#/.#/##', '##/#./#.', '##/.#/.#', '#../###', '..#/###', '###/#..', '###/..#']],
  ['Z', 6, ['.#./###', '###/.#.', '#./##/#.', '.#/##/.#']],
  ['S', 6, ['.##/##.', '##./.##', '#./##/.#', '.#/##/#.']],
];
export const PIECES = FAMILIES.flatMap(([t, weight, list]) => list.map((s) => {
  const cells = parse(s);
  return { t, weight: weight / list.length, cells, w: Math.max(...cells.map((c) => c[0])) + 1, h: Math.max(...cells.map((c) => c[1])) + 1 };
}));
const TOTAL = PIECES.reduce((s, p) => s + p.weight, 0);

export class BlastGame {
  constructor({ seed = (Math.random() * 2 ** 32) >>> 0 } = {}) {
    this.seed = seed >>> 0;
    this.grid = Array.from({ length: N }, () => new Array(N).fill(''));
    this.deals = 0;
    this.score = 0;
    this.lines = 0;
    this.combo = 0;
    this.idle = 0;
    this.over = false;
    this.deal();
  }

  // El reparto depende de la semilla y del turno: todos reciben lo mismo, salvo
  // que a alguien no le quepa ninguna; entonces se busca otra terna para él.
  deal() {
    const rand = rng((this.seed + Math.imul(this.deals++, 0x9e3779b1)) >>> 0);
    const pick = () => {
      let r = rand() * TOTAL;
      return PIECES.find((p) => (r -= p.weight) < 0) || PIECES[0];
    };
    let some = null, first = null;
    for (let i = 0; i < 40; i++) {
      const trio = [pick(), pick(), pick()];
      const n = trio.filter((p) => this.fitsAnywhere(p)).length;
      first ||= trio;
      if (n === 3) { this.tray = trio; return; }
      if (n && !some) some = trio;
    }
    this.tray = some || first;
  }

  fits(p, x, y) {
    return p.cells.every(([cx, cy]) => {
      const gx = x + cx, gy = y + cy;
      return gx >= 0 && gy >= 0 && gx < N && gy < N && !this.grid[gy][gx];
    });
  }

  fitsAnywhere(p) {
    for (let y = 0; y <= N - p.h; y++) for (let x = 0; x <= N - p.w; x++) if (this.fits(p, x, y)) return true;
    return false;
  }

  // Filas y columnas que se completarían con esa jugada
  linesWith(p, x, y) {
    const mine = new Set(p.cells.map(([cx, cy]) => (y + cy) * N + x + cx));
    const full = (gx, gy) => this.grid[gy][gx] || mine.has(gy * N + gx);
    const all = [...Array(N).keys()];
    return {
      rows: all.filter((r) => all.every((c) => full(c, r))),
      cols: all.filter((c) => all.every((r) => full(c, r))),
    };
  }

  place(i, x, y) {
    const p = this.tray[i];
    if (this.over || !p || !this.fits(p, x, y)) return null;
    const { rows, cols } = this.linesWith(p, x, y);
    for (const [cx, cy] of p.cells) this.grid[y + cy][x + cx] = p.t;
    this.tray[i] = null;

    const n = rows.length + cols.length;
    const cleared = [];
    let points = p.cells.length;
    if (n) {
      for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) {
        if (rows.includes(gy) || cols.includes(gx)) cleared.push([gx, gy, this.grid[gy][gx]]);
      }
      for (const [gx, gy] of cleared) this.grid[gy][gx] = '';
      this.combo++;
      this.idle = 0;
      this.lines += n;
      points += 5 * n * (n + 1) * this.combo;
    } else if (++this.idle >= STREAK_MOVES) this.combo = 0;
    const perfect = n > 0 && this.grid.every((r) => r.every((c) => !c));
    if (perfect) points += 200;
    this.score += points;

    if (this.tray.every((q) => !q)) this.deal();
    if (!this.tray.some((q) => q && this.fitsAnywhere(q))) this.over = true;
    return { points, n, rows, cols, cleared, combo: this.combo, perfect };
  }

  // Piedra: ocupa una casilla libre al azar (modo de aguante)
  stone(rand = Math.random) {
    if (this.over) return null;
    const free = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!this.grid[y][x]) free.push([x, y]);
    const spot = free[Math.floor(rand() * free.length)];
    if (spot) this.grid[spot[1]][spot[0]] = 'G';
    if (!this.tray.some((q) => q && this.fitsAnywhere(q))) this.over = true;
    return spot;
  }

  // Para retomar la partida si se recarga la página
  save() {
    const { grid, deals, score, lines, combo, idle, over } = this;
    return { grid, deals, score, lines, combo, idle, over, tray: this.tray.map((p) => PIECES.indexOf(p)) };
  }
  restore(s) { Object.assign(this, s, { tray: s.tray.map((i) => PIECES[i] || null) }); }

  snapshot() { return this.grid.map((r) => r.map((c) => c || '.').join('')).join(''); }
}
