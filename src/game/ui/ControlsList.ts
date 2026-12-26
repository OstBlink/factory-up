// Список управления (все клавиши и действия мыши). Показывается в меню паузы и в настройках главного меню.

import Phaser from 'phaser';
import { COLORS } from '../balance';
import { REMOTE } from '../Remote';
import { textStyle } from './widgets';

/** [что нажать, что делает]. */
const KEYBOARD_CONTROLS: [string, string][] = [
  ['ЛКМ', 'Поставить постройку, протянуть конвейер (зажать и тянуть), выбрать здание'],
  ['ПКМ (зажать)', 'Двигать камеру'],
  ['Колесо мыши', 'Приближение и отдаление'],
  ['WASD / стрелки', 'Двигать камеру'],
  ['B или Tab', 'Меню построек'],
  ['Q', 'Режим конвейера'],
  ['E', 'Режим удаления'],
  ['R', 'Повернуть постройку (в обычном режиме — ленту под курсором)'],
  ['U', 'Дерево навыков (улучшения)'],
  ['J', 'Справочник рецептов'],
  ['P', 'Пауза'],
  ['Esc', 'Закрыть окно → выйти из режима → пауза'],
  ['F1', 'Отладочная панель'],
];

/** Управление с пульта (ТВ). */
const REMOTE_CONTROLS: [string, string][] = [
  ['Стрелки', 'На карте — двигать рамку-курсор (камера едет за ней); на кнопках и в окнах — выбрать кнопку'],
  ['ОК', 'Нажать кнопку. На карте — поставить постройку, начать и закончить ленту, удалить, выбрать здание, снести препятствие'],
  ['Назад', 'Закрыть окно → отменить ленту → с карты перейти на кнопки; с кнопок — выйти из режима и вернуться на карту'],
  ['+ и −', 'Кнопки справа от нижней панели: приблизить и отдалить карту'],
  ['Пауза', 'Кнопка справа сверху: настройки, рестарт, выход в меню'],
];

export const CONTROLS: [string, string][] = REMOTE ? REMOTE_CONTROLS : KEYBOARD_CONTROLS;

/** Высота строки списка, px. */
export const CONTROLS_ROW_H = 28;
/** Отступ колонки действий от левого края списка, px. */
const ACTION_X = 156;

/** Рисует список: клавиша слева, действие справа. (x, y) — левый верхний угол. Возвращает созданные объекты. */
export function addControlsList(scene: Phaser.Scene, x: number, y: number, width: number): Phaser.GameObjects.Text[] {
  const objects: Phaser.GameObjects.Text[] = [];
  CONTROLS.forEach(([key, action], i) => {
    const ry = y + i * CONTROLS_ROW_H;
    objects.push(
      scene.add.text(x, ry, key, textStyle(15, COLORS.accentText, true)),
      scene.add.text(x + ACTION_X, ry, action, { ...textStyle(14, COLORS.text), wordWrap: { width: width - ACTION_X } }),
    );
  });
  return objects;
}
