// Reglas de Serpiente: todos en la misma arena, avanzan al mismo tiempo.
import { rng } from './engine.js?v=19';

export const COLS = 21;
export const ROWS = 27;
export const START_LEN = 4;
export const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const at = (x, y) => y * COLS + x;
const code = (i) => i.toString(36).padStart(2, '0');

export class SnakeGame {
  constructor({ seed = (Math.random() * 2 ** 32) >>> 0, ids = ['yo'] } = {}) {
    this.rand = rng(seed >>> 0);
    this.ticks = 0;
    this.time = 0;
    // Unos salen de abajo y otros de arriba, cada quien en su columna
    this.snakes = ids.map((id, i) => {
      const x = Math.round(((i + 1) * (COLS + 1)) / (ids.length + 1)) - 1;
      const up = i % 2 === 0;
      const body = Array.from({ length: START_LEN }, (_, k) => at(x, up ? ROWS - 5 + k : 4 - k));
      return { id, body, dir: up ? 'up' : 'down', turns: [], eaten: 0, alive: true };
    });
    this.food = [];
    this.fill();
  }

  get alive() { return this.snakes.filter((s) => s.alive); }
  isAlive(id) { return this.alive.some((s) => s.id === id); }

  fill() {
    const want = this.snakes.length === 1 ? 1 : this.alive.length + 1;
    while (this.food.length < want) {
      const busy = new Set(this.food);
      for (const s of this.alive) for (const c of s.body) busy.add(c);
      const free = [];
      for (let i = 0; i < COLS * ROWS; i++) if (!busy.has(i)) free.push(i);
      if (!free.length) return;
      this.food.push(free[Math.floor(this.rand() * free.length)]);
    }
  }

  // Se guardan hasta dos vueltas, para poder dar una U rápida
  turn(id, d) {
    const s = this.snakes.find((q) => q.id === id);
    if (!s?.alive || !Object.hasOwn(DIRS, d) || s.turns.length > 1) return false;
    const from = s.turns.at(-1) || s.dir;
    if (d === from || d === OPPOSITE[from]) return false;
    s.turns.push(d);
    return true;
  }

  kill(id) {
    const s = this.snakes.find((q) => q.id === id);
    if (s) s.alive = false;
  }

  // Milisegundos por paso: va acelerando poco a poco
  delay() {
    if (this.snakes.length === 1) return Math.max(85, 170 - this.snakes[0].eaten * 2.5);
    return Math.max(90, 170 - Math.floor(this.time / 10000) * 6);
  }

  step() {
    this.time += this.delay();
    this.ticks++;
    const live = this.alive;
    for (const s of live) {
      s.dir = s.turns.shift() || s.dir;
      const x = (s.body[0] % COLS) + DIRS[s.dir][0], y = Math.floor(s.body[0] / COLS) + DIRS[s.dir][1];
      s.head = x < 0 || y < 0 || x >= COLS || y >= ROWS ? -1 : at(x, y);
      s.eats = this.food.includes(s.head);
    }
    // La punta de la cola se quita de en medio, salvo en quien va a crecer
    const busy = new Set();
    for (const s of live) for (const c of s.eats ? s.body : s.body.slice(0, -1)) busy.add(c);
    const dead = live.filter((s) => s.head < 0 || busy.has(s.head) || live.some((q) => q !== s && q.head === s.head));
    const ate = [];
    for (const s of live) {
      if (dead.includes(s)) { s.alive = false; continue; }
      s.body.unshift(s.head);
      if (s.eats) {
        s.eaten++;
        ate.push(s.id);
        this.food.splice(this.food.indexOf(s.head), 1);
      } else s.body.pop();
    }
    this.fill();
    return { dead: dead.map((s) => s.id), ate };
  }

  // Lo que se dibuja y se manda a los demás celulares
  frame() {
    return {
      n: this.ticks,
      ms: Math.round(this.delay()),
      f: this.food.map(code).join(''),
      s: this.snakes.map((s) => ({ id: s.id, e: s.eaten, b: s.alive ? s.body.map(code).join('') : '' })),
    };
  }
}

export const decode = (t) => (String(t || '').match(/../g) || []).map((c) => parseInt(c, 36)).filter((i) => i >= 0 && i < COLS * ROWS);
