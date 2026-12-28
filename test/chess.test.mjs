import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess, replay, uci } from '../js/chess-engine.js';
import { think, LEVELS } from '../js/chess-ai.js';

const perft = (g, d) => {
  if (!d) return 1;
  let n = 0;
  for (const m of g.pseudo()) if (g.make(m)) { n += perft(g, d - 1); g.unmake(); }
  return n;
};

// Conteos publicados en chessprogramming.org/Perft_Results
test('cuenta exacta de jugadas en posiciones de referencia', () => {
  for (const [fen, depth, total] of [
    [undefined, 4, 197281],
    ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
    ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
    ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
    ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
  ]) assert.equal(perft(new Chess(fen), depth), total, fen);
});

test('deshacer deja todo como estaba', () => {
  const g = new Chess();
  const before = [g.key(), g.mg, g.eg, g.phase, g.hashLo(), g.hashHi()];
  const list = 'e2e4 d7d5 e4d5 c7c5 d5c6 g8f6 c6b7 e7e6 b7a8q f8e7 g1f3 e8g8'.split(' ');
  for (const t of list) assert.ok(g.play(t), t);
  assert.deepEqual(g.list(), list);
  assert.equal(replay(list).key(), g.key());
  assert.equal(g.played[4].taken, -1);   // al paso
  while (g.undo());
  assert.deepEqual([g.key(), g.mg, g.eg, g.phase, g.hashLo(), g.hashHi()], before);
});

test('no acepta jugadas inválidas ni seguir después del mate', () => {
  const g = replay('f2f3 e7e5 g2g4'.split(' '));
  assert.equal(g.play('e5e3'), null);
  assert.equal(g.play('a2a3'), null);
  assert.ok(g.play('d8h4'));
  assert.deepEqual(g.result(), { winner: -1, why: 'mate' });
  assert.equal(g.play('a2a3'), null);
});

test('empates: ahogado, material, repetición y 50 jugadas', () => {
  assert.equal(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').result().why, 'ahogado');
  assert.equal(new Chess('7k/8/6K1/8/8/8/8/6N1 b - - 0 1').result().why, 'material');
  assert.equal(new Chess('7k/8/6K1/8/8/8/8/R7 w - - 99 80').result(), null);
  assert.equal(new Chess('7k/8/6K1/8/8/8/7P/6N1 w - - 0 1').result(), null);
  const g = new Chess();
  for (const t of 'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1'.split(' ')) assert.ok(g.play(t));
  assert.equal(g.result(), null);
  g.play('f6g8');
  assert.equal(g.result().why, 'repeticion');
  const h = new Chess('7k/8/8/8/8/8/8/R3K3 w - - 99 80');
  h.play('a1a2');
  assert.equal(h.result().why, 'cincuenta');
});

test('todos los niveles juegan legal; el difícil ve mate en una y no regala la dama', () => {
  for (const level of Object.keys(LEVELS)) assert.ok(new Chess().play(think([], level, { ms: 200 })), level);
  assert.equal(think('f2f3 e7e5 g2g4'.split(' '), 'dificil', { ms: 300 }), 'd8h4');
  // Mate del pastor: hay que defender f7
  const list = 'e2e4 e7e5 f1c4 b8c6 d1h5'.split(' ');
  const g = replay([...list, think(list, 'dificil', { ms: 400 })]);
  assert.equal(g.moves().some((m) => uci(m) === 'h5f7' && (g.play('h5f7'), !!g.result())), false);
  assert.equal(think('f2f3 e7e5 g2g4 d8h4'.split(' '), 'dificil'), null);
});
