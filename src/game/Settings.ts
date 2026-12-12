// Настройки игрока, которые живут между играми (localStorage): автоулучшения.
// Звук хранится отдельно, в Sound.ts.

const AUTO_UPGRADE_KEY = 'factory-auto-upgrade';

/** Подсказка к переключателю автоулучшений (меню паузы и окно выбора улучшений). */
export const AUTO_UPGRADE_HINT = 'Улучшения за новые уровни выбираются сами — случайно, но равномерно. Ты увидишь только уведомление';

/** Включены ли автоулучшения (по умолчанию — нет, игрок выбирает сам). */
export function isAutoUpgradeOn(): boolean {
  try {
    return localStorage.getItem(AUTO_UPGRADE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function setAutoUpgradeOn(on: boolean): void {
  try {
    localStorage.setItem(AUTO_UPGRADE_KEY, on ? 'on' : 'off');
  } catch {
    // нет доступа к хранилищу — настройка действует до перезагрузки
  }
}
