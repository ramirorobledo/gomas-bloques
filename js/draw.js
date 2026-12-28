// Dibujo de los azulejos. Cada pieza tiene color y motivo propios, para que
// también se distingan sin depender del color.
import { W, HIDDEN, SHAPES } from './engine.js?v=24';

export const COLORS = {
  I: ['#2fc3bd', '#0d6f74', '#c9f5ee'],
  O: ['#f6b92c', '#a86508', '#fff0b8'],
  T: ['#b06ad0', '#63287f', '#f0d5fb'],
  S: ['#55b565', '#1f6a35', '#d3f3cf'],
  Z: ['#e4574a', '#8b1f20', '#ffd2c4'],
  J: ['#4f8cf5', '#1c469f', '#d3e4ff'],
  L: ['#f08a3c', '#98430d', '#ffe0c2'],
  G: ['#77809f', '#434b69', '#a9b1cb'],
};

const cache = new Map();

function motif(c, t, s) {
  const m = s / 2;
  c.beginPath();
  if (t === 'I') { c.arc(m, m, s * 0.17, 0, 7); }
  else if (t === 'O') { for (const [x, y] of [[.32, .32], [.68, .32], [.32, .68], [.68, .68]]) { c.moveTo(x * s + s * .09, y * s); c.arc(x * s, y * s, s * .09, 0, 7); } }
  else if (t === 'T') { c.moveTo(m, s * .27); c.lineTo(s * .73, m); c.lineTo(m, s * .73); c.lineTo(s * .27, m); }
  else if (t === 'S') { c.ellipse(m, m, s * .27, s * .11, -Math.PI / 4, 0, 7); }
  else if (t === 'Z') { c.ellipse(m, m, s * .27, s * .11, Math.PI / 4, 0, 7); }
  else if (t === 'J') { c.rect(s * .44, s * .27, s * .12, s * .46); c.rect(s * .27, s * .44, s * .46, s * .12); }
  else if (t === 'L') { c.arc(m, m, s * .24, 0, 7); c.moveTo(m + s * .12, m); c.arc(m, m, s * .12, 0, 7, true); }
  else return;
  c.fill('evenodd');
}

function tile(t, s) {
  const key = t + s;
  let cv = cache.get(key);
  if (cv) return cv;
  if (cache.size > 300) cache.clear();
  cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const c = cv.getContext('2d');
  const [base, dark, light] = COLORS[t];
  const g = Math.max(0.5, s * 0.03);
  const r = s * 0.16;
  c.fillStyle = dark;
  c.beginPath(); c.roundRect(g, g, s - 2 * g, s - 2 * g, r); c.fill();
  c.fillStyle = base;
  c.beginPath(); c.roundRect(g, g, s - 2 * g, s - 2 * g - s * 0.09, r); c.fill();
  if (s >= 12) {
    c.globalAlpha = 0.85;
    c.fillStyle = light;
    c.save(); c.translate(0, -s * 0.04); motif(c, t, s); c.restore();
    c.globalAlpha = 0.5;
    c.fillRect(s * .2, g + s * .05, s * .6, Math.max(1, s * .05));
    c.globalAlpha = 1;
  }
  cache.set(key, cv);
  return cv;
}

export const drawTile = (c, t, x, y, s) => c.drawImage(tile(t, s), x, y);

// Ajusta el lienzo a píxeles reales y devuelve su contexto
export function fit(cv, w, h) {
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return cv.getContext('2d');
}

let wellCv;
function drawWell(out, s) {
  if (wellCv?.width === W * s) return out.drawImage(wellCv, 0, 0);
  wellCv = document.createElement('canvas');
  const c = fit(wellCv, W * s, 20 * s);
  c.fillStyle = '#0a1233';
  c.fillRect(0, 0, W * s, 20 * s);
  c.fillStyle = '#141f4c';
  for (let y = 0; y < 20; y++) for (let x = 0; x < W; x++) {
    c.fillRect(x * s + 1, y * s + 1, s - 2, s - 2);
  }
  out.drawImage(wellCv, 0, 0);
}

export function drawGame(c, g, s, fx, now) {
  drawWell(c, s);
  for (let y = HIDDEN; y < g.grid.length; y++) for (let x = 0; x < W; x++) {
    const t = g.grid[y][x];
    if (t) drawTile(c, t, x * s, (y - HIDDEN) * s, s);
  }
  if (!g.over) {
    const gy = g.ghostY();
    const [base] = COLORS[g.cur.t];
    c.strokeStyle = base;
    c.fillStyle = base;
    c.lineWidth = Math.max(1.5, s * 0.07);
    const p = c.lineWidth / 2 + s * 0.06;
    if (gy !== g.cur.y) for (const [x, y] of g.cells({ ...g.cur, y: gy })) {
      if (y < HIDDEN) continue;
      c.globalAlpha = 0.16;
      c.fillRect(x * s, (y - HIDDEN) * s, s, s);
      c.globalAlpha = 0.9;
      c.beginPath(); c.roundRect(x * s + p, (y - HIDDEN) * s + p, s - 2 * p, s - 2 * p, s * .14); c.stroke();
    }
    c.globalAlpha = 1;
    for (const [x, y] of g.cells()) if (y >= HIDDEN) drawTile(c, g.cur.t, x * s, (y - HIDDEN) * s, s);
  } else {
    c.fillStyle = 'rgba(10,18,51,.62)';
    c.fillRect(0, 0, W * s, 20 * s);
  }
  for (const f of fx) {
    const k = (now - f.at) / f.ms;
    if (k >= 1) continue;
    c.globalAlpha = 1 - k;
    c.fillStyle = f.color;
    for (const y of f.rows) {
      const w = W * s * (1 - k * k);
      c.fillRect((W * s - w) / 2, (y - HIDDEN) * s, w, s);
    }
    c.globalAlpha = 1;
  }
}

export function drawMini(c, b, s, dead, w = W, h = 20) {
  c.fillStyle = '#0a1233';
  c.fillRect(0, 0, w * s, h * s);
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== '.') drawTile(c, b[i], (i % w) * s, Math.floor(i / w) * s, s);
  }
  if (dead) { c.fillStyle = 'rgba(10,18,51,.72)'; c.fillRect(0, 0, w * s, h * s); }
}

export function drawPiece(c, t, w, h, s, dim) {
  c.clearRect(0, 0, w, h);
  if (!t) return;
  const cells = SHAPES[t][0];
  const xs = cells.map((p) => p[0]), ys = cells.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const ox = Math.floor((w - (Math.max(...xs) - x0 + 1) * s) / 2);
  const oy = Math.floor((h - (Math.max(...ys) - y0 + 1) * s) / 2);
  c.globalAlpha = dim ? 0.35 : 1;
  for (const [x, y] of cells) drawTile(c, t, ox + (x - x0) * s, oy + (y - y0) * s, s);
  c.globalAlpha = 1;
}

// Letrero GOMAS armado con azulejos: letra, color y dibujo
const TITLE = [
  ['Z', ['####', '#...', '#.##', '#..#', '####']],
  ['O', ['####', '#..#', '#..#', '#..#', '####']],
  ['S', ['#...#', '##.##', '#.#.#', '#...#', '#...#']],
  ['J', ['####', '#..#', '####', '#..#', '#..#']],
  ['T', ['####', '#...', '####', '...#', '####']],
];
const TITLE_W = TITLE.reduce((n, [, rows]) => n + rows[0].length + 1, -1);
export function drawTitle(cv, cssWidth) {
  const dpr = window.devicePixelRatio || 1;
  const s = Math.floor((cssWidth * dpr) / TITLE_W);
  const c = fit(cv, s * TITLE_W, s * 5);
  cv.style.width = `${(s * TITLE_W) / dpr}px`;
  c.clearRect(0, 0, cv.width, cv.height);
  let left = 0;
  for (const [t, rows] of TITLE) {
    rows.forEach((row, y) => [...row].forEach((v, x) => { if (v === '#') drawTile(c, t, (left + x) * s, y * s, s); }));
    left += rows[0].length + 1;
  }
}
