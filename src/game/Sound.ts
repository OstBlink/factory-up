// Простые звуки, сгенерированные через Web Audio API (без звуковых файлов).
// Настройки: звук вкл/выкл и громкость звуков (0–1), обе запоминаются в localStorage.

const SOUND_KEY = 'factory-game-sound';
const VOLUME_KEY = 'factory-game-volume';

let ctx: AudioContext | null = null;
let enabled = readEnabled();
let volume = readVolume();

function readEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

function readVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY) ?? 1);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  } catch {
    return 1;
  }
}

/** Громкость звуков: 0 — тишина, 1 — как задумано. */
export function getVolume(): number {
  return volume;
}

export function setVolume(v: number): void {
  volume = Math.min(1, Math.max(0, v));
  try {
    localStorage.setItem(VOLUME_KEY, String(volume));
  } catch {
    // нет доступа к хранилищу — настройка просто не запомнится
  }
}

export function isSoundOn(): boolean {
  return enabled;
}

export function toggleSound(): boolean {
  enabled = !enabled;
  try {
    localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
  } catch {
    // нет доступа к хранилищу — настройка просто не запомнится
  }
  return enabled;
}

/** Один короткий тон. delay — задержка в секундах (для арпеджио). */
function tone(freq: number, duration: number, type: OscillatorType, level: number, delay = 0): void {
  if (!enabled || volume <= 0) return;
  try {
    ctx ??= new AudioContext();
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    // Экспоненциальная огибающая не может дойти до нуля — поэтому не ниже 0.0001.
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, level * volume), t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  } catch {
    // Web Audio недоступен — играем без звука
  }
}

export const Sound = {
  place: () => tone(520, 0.08, 'square', 0.04),
  remove: () => tone(200, 0.1, 'triangle', 0.06),
  error: () => tone(140, 0.12, 'sawtooth', 0.03),
  click: () => tone(760, 0.05, 'sine', 0.05),
  goal: () => [523, 659, 784].forEach((f, i) => tone(f, 0.18, 'triangle', 0.08, i * 0.08)),
  levelUp: () => [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.08, i * 0.07)),
  unlock: () => [659, 880].forEach((f, i) => tone(f, 0.2, 'sine', 0.08, i * 0.1)),
  /** Достижение: короткая восходящая «фанфара» и звонкий аккорд в конце. */
  achievement: () => {
    [587, 784, 988].forEach((f, i) => tone(f, 0.14, 'triangle', 0.07, i * 0.09));
    [1175, 1480, 1760].forEach((f) => tone(f, 0.5, 'sine', 0.04, 0.3));
  },
};
