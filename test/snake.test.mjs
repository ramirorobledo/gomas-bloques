import test from 'node:test';
import assert from 'node:assert/strict';
import { SnakeGame, COLS, ROWS, START_LEN, DIRS, decode } from '../js/snake-engine.js';

const at = (x, y) => y * COLS + x;
const duel = (a, b) => {
  const g = new SnakeGame({ seed: 1, ids: ['a', 'b'] });
  g.food = [at(20, 26), at(0, 26), at(20, 25)];
  [a, b].forEach(([dir, cells], i) => { g.snakes[i].dir = dir; g.snakes[i].body = cells.map((c) => at(...c)); });
  return g;
};

test('avanza sin crecer y crece al comer', () => {
  const g = new SnakeGame({ seed: 1 });
  const s = g.snakes[0];
  g.food = [s.body[0] - COLS * 2];
  g.step();
  assert.equal(s.body.length, START_LEN);
  assert.deepEqual(g.step().ate, ['yo']);
  assert.equal(s.body.length, START_LEN + 1);
  assert.equal(s.eaten, 1);
  assert.equal(g.food.length, 1);
});

test('la orilla saca', () => {
  const g = new SnakeGame({ seed: 1 });
  g.food = [0];
  let n = 0;
  while (g.alive.length && n < 100) { g.step(); n++; }
  assert.equal(n, ROWS - 5 + 1);
});

test('no se regresa sobre sí misma y guarda dos vueltas', () => {
  const g = new SnakeGame({ seed: 1 });
  assert.equal(g.turn('yo', 'down'), false);
  assert.equal(g.turn('yo', 'left'), true);
  assert.equal(g.turn('yo', 'right'), false);
  assert.equal(g.turn('yo', 'down'), true);
  assert.equal(g.turn('yo', 'right'), false);
  assert.equal(g.turn('yo', 'constructor'), false);
});

test('chocar contra otra saca solo a quien choca', () => {
  const g = duel(['right', [[5, 10], [4, 10], [3, 10]]], ['up', [[6, 9], [6, 10], [6, 11]]]);
  assert.deepEqual(g.step().dead, ['a']);
});

test('se puede pasar justo detrás de una cola que avanza', () => {
  const g = duel(['right', [[5, 10], [4, 10], [3, 10]]], ['up', [[6, 8], [6, 9], [6, 10]]]);
  assert.deepEqual(g.step().dead, []);
});

test('de frente pierden las dos', () => {
  assert.deepEqual(duel(['right', [[5, 10], [4, 10]]], ['left', [[7, 10], [8, 10]]]).step().dead, ['a', 'b']);
  assert.deepEqual(duel(['right', [[5, 10], [4, 10]]], ['left', [[6, 10], [7, 10]]]).step().dead, ['a', 'b']);
});

test('hasta 6 salen separadas y dentro de la arena', () => {
  for (let n = 1; n <= 6; n++) {
    const g = new SnakeGame({ seed: n, ids: [...Array(n).keys()].map(String) });
    const cells = g.snakes.flatMap((s) => s.body);
    assert.equal(new Set([...cells, ...g.food]).size, cells.length + g.food.length);
    for (let i = 0; i < 8; i++) assert.deepEqual(g.step().dead, []);
  }
});

test('partidas al azar: nunca se enciman y el cuadro se lee igual', () => {
  for (let k = 0; k < 200; k++) {
    const g = new SnakeGame({ seed: k, ids: ['a', 'b', 'c', 'd'] });
    for (let n = 0; g.alive.length && n < 2000; n++) {
      for (const s of g.alive) if (Math.random() < 0.3) g.turn(s.id, Object.keys(DIRS)[Math.floor(Math.random() * 4)]);
      g.step();
      const cells = g.alive.flatMap((s) => s.body);
      assert.equal(new Set(cells).size, cells.length);
      assert.ok(g.food.every((f) => !cells.includes(f)));
      const f = g.frame();
      assert.deepEqual(decode(f.f), g.food);
      f.s.forEach((s, i) => assert.deepEqual(decode(s.b), g.snakes[i].alive ? g.snakes[i].body : []));
    }
  }
});
