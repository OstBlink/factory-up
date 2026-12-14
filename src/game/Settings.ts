// Настройки игрока, которые живут между играми (localStorage): быстрое удаление конвейеров.
// Звук хранится отдельно, в Sound.ts.

const QUICK_DELETE_KEY = 'factory-quick-delete';

/** Подсказка к переключателю быстрого удаления (над кнопкой «Удаление»). */
export const QUICK_DELETE_HINT = 'Клик по конвейеру удаляет всю его цепочку: от начала до первого здания, сплиттера или объединителя';

/** Включено ли быстрое удаление (по умолчанию — нет: удаляется одна клетка). */
export function isQuickDeleteOn(): boolean {
  try {
    return localStorage.getItem(QUICK_DELETE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function setQuickDeleteOn(on: boolean): void {
  try {
    localStorage.setItem(QUICK_DELETE_KEY, on ? 'on' : 'off');
  } catch {
    // нет доступа к хранилищу — настройка действует до перезагрузки
  }
}
