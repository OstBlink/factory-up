// Режим пульта (ТВ, Sber): стрелки, «ОК» и «Назад» вместо мыши.
// Включается в сборке для Sber (`vite build --mode sber`) или параметром адреса `?remote=1` (проверка в браузере).
// Нажатия получает верхний обработчик стека: сцена паузы перекрывает игру, пока открыта.

/** Кнопки пульта, которые понимает игра. */
export type RemoteKey = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';
export type RemoteHandler = (key: RemoteKey) => void;

/** Включён ли режим пульта. */
export const REMOTE: boolean = import.meta.env.MODE === 'sber' || new URLSearchParams(location.search).has('remote');

/** Коды клавиш: браузерные (стрелки 37–40, Enter 13, Esc 27, Backspace 8) и Android KeyEvent (19–23, Назад 4); 10009 и 461 — «Назад» на Tizen и webOS. */
const KEY_CODES: Record<number, RemoteKey> = {
  38: 'up', 40: 'down', 37: 'left', 39: 'right',
  19: 'up', 20: 'down', 21: 'left', 22: 'right',
  13: 'ok', 23: 'ok',
  27: 'back', 8: 'back', 4: 'back', 10009: 'back', 461: 'back',
};
const KEY_NAMES: Record<string, RemoteKey> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'ok', Escape: 'back', Backspace: 'back', GoBack: 'back', BrowserBack: 'back',
};

const handlers: RemoteHandler[] = [];
let listening = false;

/** Подписаться на кнопки пульта. Возвращает функцию отписки (её вызывают при закрытии сцены). */
export function onRemoteKey(handler: RemoteHandler): () => void {
  if (REMOTE && !listening) {
    listening = true;
    window.addEventListener('keydown', onKeyDown);
  }
  handlers.push(handler);
  return () => {
    const i = handlers.indexOf(handler);
    if (i >= 0) handlers.splice(i, 1);
  };
}

function remoteKeyOf(e: KeyboardEvent): RemoteKey | null {
  return KEY_NAMES[e.key] ?? KEY_CODES[e.keyCode] ?? null;
}

function onKeyDown(e: KeyboardEvent): void {
  const key = remoteKeyOf(e);
  if (key === null) return;
  e.preventDefault(); // стрелки не листают страницу, «Назад» не уводит из игры
  // Зажатые стрелки повторяются (курсор едет), а «ОК» и «Назад» — нет: иначе одно нажатие построит ряд зданий.
  if (e.repeat && (key === 'ok' || key === 'back')) return;
  handlers[handlers.length - 1]?.(key);
}
