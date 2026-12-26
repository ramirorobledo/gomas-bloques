import test from 'node:test';
import assert from 'node:assert/strict';
import { BlastGame, PIECES, N } from '../js/blast-engine.js';

const P = (w, h, n) => PIECES.find((p) => p.w === w && p.h === h && p.cells.length === n);

test('completar una fila la limpia y da puntos', () => {
  const g = new BlastGame({ seed: 1 });
  for (let x = 0; x < 5; x++) g.grid[7][x] = 'G';
  g.tray = [P(3, 1, 3), P(1, 1, 1), null];
  const r = g.place(0, 5, 7);
  assert.deepEqual(r.rows, [7]);
  assert.ok(g.grid[7].every((c) => !c));
  assert.equal(r.points, 3 + 10 + 200);
});

test('fila y columna a la vez, sin contar doble la esquina', () => {
  const g = new BlastGame({ seed: 1 });
  for (let i = 1; i < N; i++) { g.grid[0][i] = 'I'; g.grid[i][0] = 'I'; }
  g.grid[5][5] = 'T';
  g.tray = [P(1, 1, 1), P(1, 1, 1), null];
  const r = g.place(0, 0, 0);
  assert.equal(r.n, 2);
  assert.equal(r.cleared.length, 15);
  assert.equal(r.points, 1 + 30);
});

test('no se puede encimar ni salir', () => {
  const g = new BlastGame({ seed: 1 });
  g.grid[0][0] = 'T';
  g.tray = [P(2, 2, 4), null, null];
  assert.equal(g.place(0, 0, 0), null);
  assert.equal(g.place(0, 7, 7), null);
});

test('la misma semilla reparte lo mismo', () => {
  const a = new BlastGame({ seed: 9 }), b = new BlastGame({ seed: 9 });
  for (let i = 0; i < 5; i++) { assert.deepEqual(a.tray, b.tray); a.deal(); b.deal(); }
});

test('partidas al azar terminan y solo cuando nada cabe', () => {
  let total = 0;
  for (let s = 0; s < 150; s++) {
    const g = new BlastGame({ seed: s });
    let n = 0;
    while (!g.over && n < 3000) {
      const opts = [];
      g.tray.forEach((p, i) => { if (p) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (g.fits(p, x, y)) opts.push([i, x, y]); });
      assert.ok(opts.length);
      assert.ok(g.place(...opts[Math.floor(Math.random() * opts.length)]));
      n++;
    }
    assert.ok(!g.over || !g.tray.some((p) => p && g.fitsAnywhere(p)));
    total += n;
  }
  assert.ok(total / 150 > 8, `promedio ${total / 150}`);
});

test('guardar y retomar conserva la partida', () => {
  const g = new BlastGame({ seed: 3 }), h = new BlastGame({ seed: 3 });
  for (let y = 0, d = 0; y < N && !d; y++) for (let x = 0; x < N && !d; x++) d = !!g.place(0, x, y);
  h.restore(JSON.parse(JSON.stringify(g.save())));
  assert.equal(h.score, g.score);
  assert.equal(h.placed, 1);
  assert.deepEqual(h.tray, g.tray);
  assert.equal(h.snapshot(), g.snapshot());
});
