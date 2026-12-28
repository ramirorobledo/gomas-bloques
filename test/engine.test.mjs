// node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game, H, W, TYPES } from '../js/engine.js';

const put = (g, y, row) => { g.grid[y] = [...row].map((c) => (c === '.' ? '' : c)); };
const cur = (g, t, r, x, y) => { g.cur = { t, r, x, y }; g.lastKick = -1; };

test('la misma semilla da las mismas piezas y cada bolsa trae las siete', () => {
  const a = new Game({ seed: 7 }), b = new Game({ seed: 7 });
  const seq = (g) => [g.cur.t, ...g.queue].slice(0, 7);
  assert.deepEqual(seq(a), seq(b));
  assert.deepEqual(seq(a).sort(), [...TYPES].sort());
});

test('cada línea limpiada le manda una al rival, sin anularse con las que vienen', () => {
  for (let n = 1; n <= 4; n++) {
    let d;
    const g = new Game({ onEvent: (t, e) => { if (t === 'clear') d = e; } });
    g.addGarbage(2);
    put(g, H - 5, 'G.........');
    for (let y = H - n; y < H; y++) put(g, y, 'GGGGGGGGG.');
    cur(g, 'I', 1, 7, 5);
    g.hardDrop();
    assert.equal(d.send, n);
    assert.equal(g.pending, 0);
    assert.equal(g.grid[H - 1].filter(Boolean).length, W - 1);
  }
});

test('la basura sube con un hueco por fila', () => {
  const g = new Game();
  g.addGarbage(3);
  g.hardDrop();
  for (let y = H - 3; y < H; y++) assert.equal(g.grid[y].filter(Boolean).length, W - 1);
});

test('giro en T doble', () => {
  let d;
  const g = new Game({ onEvent: (t, e) => { if (t === 'clear') d = e; } });
  put(g, H - 3, 'GGG.......');
  put(g, H - 2, 'GGG...GGGG');
  put(g, H - 1, 'GGGG.GGGGG');
  g.grid[H - 3][3] = '';
  g.grid[H - 3][3 + 2] = 'G';
  cur(g, 'T', 1, 3, H - 3);
  g.grid[H - 2][3] = '';
  assert.ok(g.rotate(1));
  g.hardDrop();
  assert.equal(d.spin, 'full');
  assert.equal(d.rows.length, 2);
  assert.equal(d.send, 2);
});

test('girar pegado a la pared acomoda la pieza', () => {
  const g = new Game();
  cur(g, 'I', 1, -2, 10);
  assert.ok(g.rotate(1));
  assert.ok(g.cells().every(([x]) => x >= 0 && x < W));
});

test('guardar solo se puede una vez por pieza', () => {
  const g = new Game();
  assert.ok(g.holdPiece());
  assert.ok(!g.holdPiece());
  g.hardDrop();
  assert.ok(g.holdPiece());
});

test('apilar sin limpiar termina la partida y la foto mide 200', () => {
  const g = new Game();
  let n = 0;
  while (!g.over && n++ < 100) g.hardDrop();
  assert.ok(g.over);
  assert.match(g.snapshot(), /^[IOTSZJLG.]{200}$/);
});

test('partidas al azar nunca corrompen el tablero', () => {
  for (let s = 0; s < 40; s++) {
    const g = new Game({ seed: s, msPerLevel: 3000 });
    for (let i = 0; i < 4000 && !g.over; i++) {
      const k = Math.random();
      if (k < 0.2) g.setDir([-1, 0, 1][Math.floor(Math.random() * 3)]);
      else if (k < 0.35) g.rotate(Math.random() < 0.5 ? 1 : -1);
      else if (k < 0.38) g.hardDrop();
      else if (k < 0.4) g.holdPiece();
      else if (k < 0.41) g.addGarbage(2);
      else if (k < 0.45) g.setSoft(!g.soft);
      g.update(30);
      assert.equal(g.grid.length, H);
      if (!g.over) assert.ok(g.fits(g.cur));
    }
  }
});

test('bajar con la pieza ya apoyada la fija de inmediato', () => {
  const g = new Game();
  cur(g, 'O', 0, 3, H - 2);
  g.setSoft(true);
  assert.equal(g.grid[H - 1][4], 'O');
});

test('la versión coincide en todos los archivos', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const { v } = JSON.parse(read('version.json'));
  const all = ['index.html', 'js/app.js', 'js/net.js', 'js/draw.js', 'js/blast.js', 'js/blast-engine.js', 'js/chess.js', 'js/chess-ai.js', 'js/chess-worker.js'].map(read).join('\n');
  assert.ok(all.includes(`VERSION = '${v}'`));
  assert.deepEqual([...new Set([...all.matchAll(/\?v=(\d+)/g)].map((m) => m[1]))], [v]);
});
