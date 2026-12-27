import test from 'node:test';
import assert from 'node:assert/strict';
import { Snake, Arena, COLS, ROWS, START_LEN, DIRS, encode, decode, roomDelay } from '../js/snake-engine.js';

const at = (x, y) => y * COLS + x;
const cells = (...list) => list.map((c) => at(...c));
const none = new Set();

test('avanza sin crecer y crece al comer', () => {
  const s = new Snake(cells([5, 10], [5, 11], [5, 12], [5, 13]));
  assert.equal(s.dir, 'up');
  assert.equal(s.step(none, [at(5, 8)]), null);
  assert.equal(s.body.length, 4);
  assert.equal(s.step(none, [at(5, 8)]), at(5, 8));
  assert.equal(s.body.length, 5);
  assert.equal(s.eaten, 1);
});

test('las cuatro orillas sacan', () => {
  for (const [body, dir] of [[cells([3, 0], [3, 1]), 'up'], [cells([3, ROWS - 1], [3, ROWS - 2]), 'down'], [cells([0, 3], [1, 3]), 'left'], [cells([COLS - 1, 3], [COLS - 2, 3]), 'right']]) {
    const s = new Snake(body);
    assert.equal(s.dir, dir);
    s.step(none, []);
    assert.equal(s.alive, false);
  }
});

test('no se regresa sobre sí misma y guarda dos vueltas', () => {
  const s = new Snake(cells([5, 10], [5, 11]));
  assert.equal(s.turn('down'), false);
  assert.equal(s.turn('left'), true);
  assert.equal(s.turn('right'), false);
  assert.equal(s.turn('down'), true);
  assert.equal(s.turn('right'), false);
  assert.equal(s.turn('constructor'), false);
});

test('chocar con otra o consigo misma saca; seguir la propia cola, no', () => {
  const a = new Snake(cells([5, 10], [4, 10]));
  a.step(new Set([at(6, 10)]), []);
  assert.equal(a.alive, false);
  const loop = cells([5, 5], [6, 5], [6, 6], [5, 6]);
  const b = new Snake(loop);
  b.dir = 'down';
  b.step(none, []);
  assert.equal(b.alive, true);
  const c = new Snake([...loop, at(4, 6)]);
  c.dir = 'down';
  c.step(none, []);
  assert.equal(c.alive, false);
});

test('hasta 6 salen separadas, con fruta libre y espacio para arrancar', () => {
  for (let n = 1; n <= 6; n++) {
    const g = new Arena({ seed: n, ids: [...Array(n).keys()].map(String) });
    const all = [...g.snakes.flatMap((s) => s.body), ...g.food.map((f) => f[1])];
    assert.equal(new Set(all).size, all.length);
    assert.equal(g.food.length, n === 1 ? 1 : n + 1);
    const walls = new Set(g.snakes.flatMap((s) => s.body));
    for (const s of g.snakes) { const k = new Snake(s.body); for (let i = 0; i < 8; i++) { k.step(new Set([...walls].filter((c) => !s.body.includes(c))), []); assert.ok(k.alive); } }
  }
});

test('la arena quita la fruta comida una sola vez y pone otra', () => {
  const g = new Arena({ seed: 3, ids: ['a', 'b'] });
  const [id] = g.food[0];
  const b = encode(g.find('a').body);
  assert.ok(g.take('a', { b, e: 1, a: [id] }));
  assert.equal(g.food.length, 3);
  assert.ok(!g.food.some((f) => f[0] === id));
  const before = JSON.stringify(g.food);
  g.take('a', { b, e: 1, a: [id] });
  assert.equal(JSON.stringify(g.food), before);
});

test('la arena rechaza posiciones inválidas o de quien ya salió', () => {
  const g = new Arena({ seed: 3, ids: ['a', 'b'] });
  assert.equal(g.take('a', { b: 5 }), false);
  assert.equal(g.take('a', { b: '' }), false);
  assert.equal(g.take('x', { b: encode(g.find('b').body) }), false);
  g.kill('a');
  assert.equal(g.take('a', { b: encode(g.find('b').body) }), false);
  assert.equal(g.frame().s[0].b, '');
});

test('partidas al azar: nadie se encima y el cuerpo viaja igual', () => {
  for (let k = 0; k < 200; k++) {
    const g = new Arena({ seed: k });
    const s = new Snake(g.snakes[0].body);
    const ate = [];
    for (let n = 0; s.alive && n < 3000; n++) {
      if (Math.random() < 0.3) s.turn(Object.keys(DIRS)[Math.floor(Math.random() * 4)]);
      const got = s.step(none, g.food.map((f) => f[1]));
      if (got !== null) ate.unshift(g.food.find((f) => f[1] === got)[0]);
      assert.equal(new Set(s.body).size, s.body.length);
      assert.equal(s.body.length, START_LEN + s.eaten);
      assert.deepEqual(decode(encode(s.body)), s.body);
      if (s.alive) { assert.ok(g.take('yo', { b: encode(s.body), e: s.eaten, a: ate.slice(0, 8) })); assert.ok(!s.body.includes(g.food[0][1])); }
    }
  }
});

test('la velocidad sube poco a poco y tiene tope', () => {
  assert.equal(roomDelay(0), 170);
  assert.ok(roomDelay(60000) < 170);
  assert.equal(roomDelay(1e9), 90);
});
