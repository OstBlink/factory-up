// Настройки игрока, которые живут между играми (localStorage): быстрое удаление и быстрый покрас конвейеров.
// Звук хранится отдельно, в Sound.ts.

const QUICK_DELETE_KEY = 'factory-quick-delete';
const QUICK_PAINT_KEY = 'factory-quick-paint';

/** Подсказка к переключателю быстрого удаления (над кнопкой «Удаление»). */
export const QUICK_DELETE_HINT = 'Клик или протяжка по конвейеру удаляет всю его цепочку: от начала до первого здания, сплиттера или объединителя';
/** Подсказка к переключателю быстрого покраса (в режиме конвейера). */
export const QUICK_PAINT_HINT = 'Клик по конвейеру перекрашивает всю его цепочку в выбранный цвет';

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'on';
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // нет доступа к хранилищу — настройка действует до перезагрузки
  }
}

/** Включено ли быстрое удаление (по умолчанию — нет: удаляется одна клетка). */
export function isQuickDeleteOn(): boolean {
  return readFlag(QUICK_DELETE_KEY);
}

export function setQuickDeleteOn(on: boolean): void {
  writeFlag(QUICK_DELETE_KEY, on);
}

/** Включён ли быстрый покрас (по умолчанию — нет: перекрашивается одна клетка). */
export function isQuickPaintOn(): boolean {
  return readFlag(QUICK_PAINT_KEY);
}

export function setQuickPaintOn(on: boolean): void {
  writeFlag(QUICK_PAINT_KEY, on);
}
