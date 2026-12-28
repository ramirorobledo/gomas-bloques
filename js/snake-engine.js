// Reglas de Serpiente. Cada celular mueve su propia serpiente y decide si chocó,
// con lo que ve en su pantalla; así responde igual de rápido con buena o mala red.
// Quien creó la sala lleva la Arena: junta las posiciones y reparte la fruta.
import { rng } from './engine.js?v=24';

export const COLS = 21;
export const ROWS = 27;
export const START_LEN = 4;
export const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
export const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const at = (x, y) => y * COLS + x;

// Un cuerpo viaja como texto: dos letras por casilla, de la cabeza a la cola
export const encode = (body) => body.map((i) => i.toString(36).padStart(2, '0')).join('');
export const decode = (t) => (String(t || '').match(/../g) || []).map((c) => parseInt(c, 36)).filter((i) => i >= 0 && i < COLS * ROWS);

// Milisegundos por paso: va acelerando poco a poco
export const soloDelay = (eaten) => Math.max(85, 170 - eaten * 2.5);
export const roomDelay = (elapsed) => Math.max(90, 170 - Math.floor(Math.max(0, elapsed) / 10000) * 6);

export class Snake {
  constructor(body, eaten = 0) {
    this.body = [...body];
    const d = body[0] - body[1];
    this.dir = Object.keys(DIRS).find((k) => at(...DIRS[k]) === d) || 'up';
    this.turns = [];
    this.eaten = eaten;
    this.alive = true;
  }

  // Se guardan hasta dos vueltas, para poder dar una U rápida
  turn(d) {
    if (!this.alive || !Object.hasOwn(DIRS, d) || this.turns.length > 1) return false;
    const from = this.turns.at(-1) || this.dir;
    if (d === from || d === OPPOSITE[from]) return false;
    this.turns.push(d);
    return true;
  }

  // walls: casillas de las demás; food: casillas con fruta. Devuelve la casilla comida
  step(walls, food) {
    if (!this.alive) return null;
    this.dir = this.turns.shift() || this.dir;
    const x = (this.body[0] % COLS) + DIRS[this.dir][0], y = Math.floor(this.body[0] / COLS) + DIRS[this.dir][1];
    const head = at(x, y);
    const eats = food.includes(head);
    // La punta de la cola se quita de en medio, salvo si va a crecer
    const own = eats ? this.body : this.body.slice(0, -1);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS || walls.has(head) || own.includes(head)) { this.alive = false; return null; }
    this.body.unshift(head);
    if (!eats) { this.body.pop(); return null; }
    this.eaten++;
    return head;
  }
}

export class Arena {
  constructor({ seed = (Math.random() * 2 ** 32) >>> 0, ids = ['yo'] } = {}) {
    this.rand = rng(seed >>> 0);
    this.n = 0;
    this.lastFood = 0;
    this.food = [];         // [número, casilla]
    // Unos salen de abajo y otros de arriba, cada quien en su columna
    this.snakes = ids.map((id, i) => {
      const x = Math.round(((i + 1) * (COLS + 1)) / (ids.length + 1)) - 1;
      const body = Array.from({ length: START_LEN }, (_, k) => at(x, i % 2 === 0 ? ROWS - 5 + k : 4 - k));
      return { id, body, eaten: 0, alive: true };
    });
    this.fill();
  }

  find(id) { return this.snakes.find((s) => s.id === id); }
  isAlive(id) { return !!this.find(id)?.alive; }
  kill(id) { const s = this.find(id); if (s) s.alive = false; }

  fill() {
    const alive = this.snakes.filter((s) => s.alive);
    const want = this.snakes.length === 1 ? 1 : alive.length + 1;
    while (this.food.length < want) {
      const busy = new Set([...this.food.map((f) => f[1]), ...alive.flatMap((s) => s.body)]);
      const free = [];
      for (let i = 0; i < COLS * ROWS; i++) if (!busy.has(i)) free.push(i);
      if (!free.length) return;
      this.food.push([++this.lastFood, free[Math.floor(this.rand() * free.length)]]);
    }
  }

  // Posición nueva de alguien; a: números de las últimas frutas que se comió
  take(id, m) {
    const s = this.find(id);
    if (!s?.alive || typeof m.b !== 'string' || m.b.length > COLS * ROWS * 2) return false;
    const body = decode(m.b);
    if (body.length < START_LEN) return false;
    s.body = body;
    s.eaten = Math.max(0, Math.floor(+m.e) || 0);
    const ate = Array.isArray(m.a) ? m.a.slice(0, 8) : [];
    this.food = this.food.filter((f) => !ate.includes(f[0]));
    this.fill();
    return true;
  }

  frame() {
    return { n: ++this.n, f: this.food, s: this.snakes.map((s) => ({ id: s.id, e: s.eaten, b: s.alive ? encode(s.body) : '' })) };
  }
}
