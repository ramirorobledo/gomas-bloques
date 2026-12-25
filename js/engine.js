// Reglas del juego. No toca la pantalla ni la red: solo recibe órdenes y tiempo.
export const W = 10;
export const H = 24;          // 20 filas visibles + 4 ocultas arriba
export const HIDDEN = 4;
export const TYPES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

const BASE = {
  I: [[0, 1], [1, 1], [2, 1], [3, 1]],
  O: [[1, 0], [2, 0], [1, 1], [2, 1]],
  T: [[1, 0], [0, 1], [1, 1], [2, 1]],
  S: [[1, 0], [2, 0], [0, 1], [1, 1]],
  Z: [[0, 0], [1, 0], [1, 1], [2, 1]],
  J: [[0, 0], [0, 1], [1, 1], [2, 1]],
  L: [[2, 0], [0, 1], [1, 1], [2, 1]],
};

// SHAPES[tipo][rotación] = cuatro celdas [x, y] dentro de su caja
export const SHAPES = {};
for (const t of TYPES) {
  const size = t === 'I' ? 4 : 3;
  const rots = [BASE[t]];
  for (let r = 1; r < 4; r++) {
    rots.push(t === 'O' ? BASE.O : rots[r - 1].map(([x, y]) => [size - 1 - y, x]));
  }
  SHAPES[t] = rots;
}

// Ajustes al girar junto a paredes u otras piezas (sistema SRS, y positiva = arriba)
const KICKS = {
  '01': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '10': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '12': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '21': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '23': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '32': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '30': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '03': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};
const KICKS_I = {
  '01': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '10': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '12': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '21': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '23': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '32': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '30': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '03': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};

const LOCK_DELAY = 500;
const MAX_RESETS = 15;
const DAS = 165;              // espera antes de repetir al dejar presionado
const ARR = 38;               // velocidad de repetición
const SOFT_MS = 40;
const MAX_GARBAGE_PER_LOCK = 8;
const COMBO_ATTACK = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4, 5];

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gravityMs(level) {
  const l = Math.max(1, level) - 1;
  return Math.max(1, Math.pow(0.8 - l * 0.007, l) * 1000);
}

const emptyRow = () => new Array(W).fill('');

export class Game {
  // msPerLevel > 0: la velocidad sube con el tiempo (versus). Si no, cada 10 líneas.
  constructor({ seed = (Math.random() * 2 ** 32) >>> 0, msPerLevel = 0, maxLevel = 15, onEvent = () => {} } = {}) {
    this.rand = rng(seed);
    this.holeRand = rng((Math.random() * 2 ** 32) >>> 0);
    this.msPerLevel = msPerLevel;
    this.maxLevel = maxLevel;
    this.emit = onEvent;
    this.grid = Array.from({ length: H }, emptyRow);
    this.queue = [];
    this.hold = null;
    this.canHold = true;
    this.garbage = [];
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.combo = -1;
    this.b2b = false;
    this.time = 0;
    this.over = false;
    this.dir = 0;
    this.dirTimer = 0;
    this.soft = false;
    this.spawn();
  }

  fillQueue() {
    while (this.queue.length < 7) {
      const bag = TYPES.slice();
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rand() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      this.queue.push(...bag);
    }
  }

  spawn(type) {
    if (!type) {
      this.fillQueue();
      type = this.queue.shift();
      this.fillQueue();
    }
    this.cur = { t: type, r: 0, x: 3, y: HIDDEN - 2 };
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.resets = 0;
    this.lastKick = -1;
    if (!this.fits(this.cur)) return this.end();
    if (this.fits({ ...this.cur, y: this.cur.y + 1 })) this.cur.y++;
  }

  cells(p = this.cur) {
    return SHAPES[p.t][p.r].map(([x, y]) => [p.x + x, p.y + y]);
  }

  fits(p) {
    return this.cells(p).every(([x, y]) => x >= 0 && x < W && y >= 0 && y < H && !this.grid[y][x]);
  }

  grounded() {
    return !this.fits({ ...this.cur, y: this.cur.y + 1 });
  }

  ghostY() {
    const p = { ...this.cur };
    while (this.fits({ ...p, y: p.y + 1 })) p.y++;
    return p.y;
  }

  touched() {
    if (this.resets < MAX_RESETS) {
      this.lockTimer = 0;
      this.resets++;
    }
  }

  move(dx) {
    if (this.over) return false;
    const p = { ...this.cur, x: this.cur.x + dx };
    if (!this.fits(p)) return false;
    this.cur = p;
    this.lastKick = -1;
    this.touched();
    this.emit('move');
    return true;
  }

  rotate(dir) {
    if (this.over) return false;
    const { t, r, x, y } = this.cur;
    if (t === 'O') return false;
    const nr = (r + dir + 4) % 4;
    const kicks = (t === 'I' ? KICKS_I : KICKS)[`${r}${nr}`];
    for (let i = 0; i < kicks.length; i++) {
      const p = { t, r: nr, x: x + kicks[i][0], y: y - kicks[i][1] };
      if (this.fits(p)) {
        this.cur = p;
        this.lastKick = i;
        this.touched();
        this.emit('rotate');
        return true;
      }
    }
    return false;
  }

  // Mantener presionado izquierda (-1), derecha (1) o soltar (0)
  setDir(dir) {
    if (dir === this.dir) return;
    this.dir = dir;
    this.dirTimer = DAS;
    if (dir) this.move(dir);
  }

  setSoft(on) {
    if (on && !this.soft) this.fallTimer = SOFT_MS;
    this.soft = on;
  }

  softStep() {
    if (this.over || this.grounded()) return false;
    this.cur.y++;
    this.score++;
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lastKick = -1;
    return true;
  }

  hardDrop() {
    if (this.over) return;
    const y = this.ghostY();
    const d = y - this.cur.y;
    if (d) this.lastKick = -1;
    this.score += d * 2;
    this.cur.y = y;
    this.emit('drop', { cells: this.cells(), distance: d });
    this.lock();
  }

  holdPiece() {
    if (this.over || !this.canHold) return false;
    const prev = this.hold;
    this.hold = this.cur.t;
    this.canHold = false;
    this.spawn(prev);
    this.emit('hold');
    return true;
  }

  spin() {
    if (this.cur.t !== 'T' || this.lastKick < 0) return '';
    const { x, y, r } = this.cur;
    const full = ([cx, cy]) => {
      const gx = x + cx, gy = y + cy;
      return gx < 0 || gx >= W || gy >= H || gy < 0 || !!this.grid[gy][gx];
    };
    const corners = [[0, 0], [2, 0], [2, 2], [0, 2]].map(full);
    if (corners.filter(Boolean).length < 3) return '';
    const front = corners[r] && corners[(r + 1) % 4];
    return front || this.lastKick === 4 ? 'full' : 'mini';
  }

  lock() {
    const cells = this.cells();
    const spin = this.spin();
    for (const [x, y] of cells) this.grid[y][x] = this.cur.t;
    if (cells.every(([, y]) => y < HIDDEN)) return this.end();

    const rows = [];
    for (let y = 0; y < H; y++) if (this.grid[y].every(Boolean)) rows.push(y);
    if (rows.length) this.clear(rows, spin);
    else {
      this.combo = -1;
      if (spin) this.score += (spin === 'full' ? 400 : 100) * this.level;
      this.emit('lock', { cells });
      if (!this.takeGarbage()) return this.end();
    }
    this.canHold = true;
    this.spawn();
    this.emit('board');
  }

  clear(rows, spin) {
    const n = rows.length;
    this.grid = this.grid.filter((_, y) => !rows.includes(y));
    while (this.grid.length < H) this.grid.unshift(emptyRow());
    const perfect = this.grid.every((r) => r.every((c) => !c));

    const hard = n === 4 || !!spin;
    const chained = hard && this.b2b;
    this.b2b = hard;
    this.combo++;

    let pts = spin === 'full' ? [0, 800, 1200, 1600][n] : spin === 'mini' ? [0, 200, 400][n] : [0, 100, 300, 500, 800][n];
    if (chained) pts *= 1.5;
    pts += 50 * this.combo;
    if (perfect) pts += 2000;
    this.score += Math.round(pts * this.level);

    let attack = spin === 'full' ? n * 2 : [0, 0, 1, 2, 4][n];
    if (chained) attack++;
    attack += COMBO_ATTACK[Math.min(this.combo, COMBO_ATTACK.length - 1)];
    if (perfect) attack += 6;

    this.lines += n;
    if (!this.msPerLevel) this.level = Math.min(this.maxLevel, 1 + Math.floor(this.lines / 10));

    // Primero se anula lo que venía en camino; lo que sobra se envía.
    let send = attack;
    while (send > 0 && this.garbage.length) {
      const g = this.garbage[0];
      const c = Math.min(send, g.n);
      g.n -= c;
      send -= c;
      if (!g.n) this.garbage.shift();
    }
    this.emit('clear', { rows, spin, chained, combo: this.combo, perfect, attack, send });
  }

  get pending() {
    return this.garbage.reduce((s, g) => s + g.n, 0);
  }

  addGarbage(n) {
    if (this.over || !(n > 0)) return;
    this.garbage.push({ n, hole: Math.floor(this.holeRand() * W) });
    this.emit('incoming', { n });
  }

  takeGarbage() {
    let left = MAX_GARBAGE_PER_LOCK;
    let added = 0;
    while (left > 0 && this.garbage.length) {
      const g = this.garbage[0];
      const row = emptyRow().map((_, x) => (x === g.hole ? '' : 'G'));
      const gone = this.grid.shift();
      this.grid.push(row);
      added++;
      left--;
      if (!--g.n) this.garbage.shift();
      if (gone.some(Boolean)) return false;
    }
    if (added) this.emit('garbage', { n: added });
    return true;
  }

  end() {
    if (this.over) return;
    this.over = true;
    this.emit('over');
  }

  update(dt) {
    while (dt > 0 && !this.over) {
      const s = Math.min(dt, 16);
      this.tick(s);
      dt -= s;
    }
  }

  tick(dt) {
    this.time += dt;
    if (this.msPerLevel) this.level = Math.min(this.maxLevel, 1 + Math.floor(this.time / this.msPerLevel));

    if (this.dir) {
      this.dirTimer -= dt;
      while (this.dirTimer <= 0) {
        this.dirTimer += ARR;
        if (!this.move(this.dir)) { this.dirTimer = Math.max(this.dirTimer, 0.01); break; }
      }
    }

    const g = gravityMs(this.level);
    const step = this.soft ? Math.min(SOFT_MS, g) : g;
    if (this.grounded()) {
      this.fallTimer = 0;
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY) this.lock();
      return;
    }
    this.fallTimer += dt;
    while (this.fallTimer >= step && !this.grounded()) {
      this.fallTimer -= step;
      this.cur.y++;
      this.lockTimer = 0;
      this.lastKick = -1;
      if (this.soft) this.score++;
    }
  }

  // Tablero visible como texto de 200 caracteres, con la pieza actual incluida
  snapshot() {
    const rows = this.grid.slice(HIDDEN).map((r) => r.map((c) => c || '.'));
    if (!this.over) for (const [x, y] of this.cells()) if (y >= HIDDEN) rows[y - HIDDEN][x] = this.cur.t;
    return rows.map((r) => r.join('')).join('');
  }
}
