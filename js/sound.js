// Efectos cortos generados en el momento; no hay archivos de audio.
let ctx;
let on = true;
try { on = localStorage.getItem('bloques.sonido') !== 'no'; } catch { /* nada */ }

export const soundOn = () => on;
export function toggleSound() {
  on = !on;
  try { localStorage.setItem('bloques.sonido', on ? 'si' : 'no'); } catch { /* nada */ }
  return on;
}

// iPhone solo permite sonido después de un toque
export function unlock() {
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  } catch { /* sin audio */ }
}

function note(freq, at, ms, type = 'triangle', vol = 0.12, to = freq) {
  const t = ctx.currentTime + at / 1000;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(to, t + ms / 1000);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + ms / 1000 + 0.02);
}

const SOUNDS = {
  move: () => note(300, 0, 30, 'square', 0.025),
  rotate: () => note(430, 0, 45, 'triangle', 0.07, 520),
  hold: () => note(520, 0, 80, 'triangle', 0.08, 390),
  drop: () => note(170, 0, 90, 'triangle', 0.2, 70),
  clear: (n) => { for (let i = 0; i <= n; i++) note([392, 494, 587, 784, 988][i], i * 60, 150); },
  garbage: () => note(110, 0, 200, 'sawtooth', 0.09, 55),
  place: () => note(250, 0, 55, 'triangle', 0.2, 150),
  take: () => { note(330, 0, 45, 'square', 0.05, 200); note(190, 35, 90, 'triangle', 0.22, 90); },
  check: () => { note(587, 0, 90); note(784, 90, 160); },
  eat: () => note(520, 0, 80, 'triangle', 0.14, 880),
  tick: () => note(440, 0, 110),
  go: () => note(880, 0, 260),
  ko: () => note(330, 0, 550, 'sawtooth', 0.08, 60),
  win: () => [523, 659, 784, 1047].forEach((f, i) => note(f, i * 110, 260)),
};

export function play(name, arg) {
  if (!on || ctx?.state !== 'running') return;
  SOUNDS[name](arg);
}
export function buzz(p) {
  if (on) navigator.vibrate?.(p);
}
