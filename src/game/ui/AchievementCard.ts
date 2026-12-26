// Карточка достижения: квадратная иконка слева, справа от неё — название и описание,
// в правом верхнем углу — лучшее время. Используется и в окне достижений, и во всплывающем уведомлении.

import Phaser from 'phaser';
import { BELT_COLORS, COLORS } from '../balance';
import { beltTexture } from '../BootScene';
import type { Achievement } from '../sim/Achievements';
import { isMachineType } from '../sim/types';
import type { BuildingType } from '../sim/types';
import { formatTime, textStyle } from './widgets';

/** Сторона квадрата иконки и внутренний отступ карточки, px. */
export const CARD_ICON = 52;
const CARD_PAD = 10;
const COLOR_CARD = 0x1d212a;
const COLOR_ICON_BOX = 0x262b35;
const COLOR_ICON_BOX_EARNED = 0x3a2c12;
/** Прозрачность иконки и названия у ещё не полученного достижения. */
const LOCKED_ALPHA = 0.4;
const GOLD = 0xf5d76e;
const PURPLE = 0xc084fc;

/** Иконка достижения: текстура и (для белых иконок `icon_*`) цвет. */
function iconOf(id: string): { key: string; tint?: number } {
  const [kind, target] = id.split(':');
  if (kind === 'craft') return { key: `item_${target}` };
  if (kind === 'building' || kind === 'mastery') {
    if (target === 'belt') return { key: beltTexture('straight', 0, 0) };
    return { key: isMachineType(target as BuildingType) ? `bld_${target}` : target };
  }
  switch (kind) {
    case 'firstDrill': return { key: 'bld_drill' };
    case 'colorBelt': return { key: 'icon_color', tint: BELT_COLORS[2].chevron };
    case 'tutorial': return { key: 'icon_star', tint: COLORS.good };
    case 'phase2': return { key: 'icon_belt', tint: COLORS.accent };
    case 'goals': return { key: 'icon_star', tint: GOLD };
    case 'time': return { key: 'icon_clock', tint: 0x8fd3ff };
    case 'allBuildings':
    case 'allMastery': return { key: 'icon_build', tint: COLORS.accent };
    case 'obstacles': return { key: 'icon_delete', tint: 0xbfa07a };
    case 'magnum': return { key: 'icon_trophy', tint: PURPLE };
    case 'allCrafts': return { key: 'icon_recipes', tint: COLORS.good };
    case 'legendFirst':
    case 'legendAll': return { key: 'icon_star', tint: PURPLE };
    case 'all': return { key: 'icon_trophy', tint: GOLD };
    default: return { key: 'icon_upgrade', tint: kind === 'misc' || kind === 'allMisc' ? 0x8fd3ff : GOLD };
  }
}

/** Квадрат с иконкой достижения; (x, y) — левый верхний угол. */
export function addAchievementIcon(scene: Phaser.Scene, id: string, x: number, y: number, earned: boolean): Phaser.GameObjects.GameObject[] {
  const box = scene.add.rectangle(x, y, CARD_ICON, CARD_ICON, earned ? COLOR_ICON_BOX_EARNED : COLOR_ICON_BOX).setOrigin(0, 0);
  box.setStrokeStyle(1, earned ? COLORS.accent : COLORS.panelBorder).setRounded(6);
  const icon = iconOf(id);
  const img = scene.add.image(x + CARD_ICON / 2, y + CARD_ICON / 2, icon.key);
  const fit = (CARD_ICON - 14) / Math.max(img.width, img.height);
  img.setScale(fit);
  if (icon.tint !== undefined) img.setTint(icon.tint);
  if (!earned) img.setAlpha(LOCKED_ALPHA);
  return [box, img];
}

export interface AchievementCard {
  container: Phaser.GameObjects.Container;
  /** Фон карточки — его высоту окно выравнивает по самой высокой карточке ряда. */
  bg: Phaser.GameObjects.Rectangle;
  /** Высота, нужная содержимому, px. */
  height: number;
}

/** Карточка шириной w. best — лучшее время, сек (не задано — не показывается). */
export function makeAchievementCard(
  scene: Phaser.Scene, a: Achievement, w: number, earned: boolean, best?: number,
): AchievementCard {
  const x = CARD_PAD + CARD_ICON + 10;
  const textW = w - x - CARD_PAD;
  const objects: Phaser.GameObjects.GameObject[] = [];
  if (best !== undefined) {
    objects.push(scene.add.text(w - CARD_PAD, 6, `Лучшее время: ${formatTime(best)}`, textStyle(11, COLORS.textDim)).setOrigin(1, 0));
  }
  const title = scene.add.text(x, 22, a.title, { ...textStyle(14, earned ? COLORS.accentText : COLORS.text, true), wordWrap: { width: textW } });
  if (!earned) title.setAlpha(0.7);
  const text = scene.add.text(x, title.y + title.height + 3, a.text, { ...textStyle(12, COLORS.textDim), wordWrap: { width: textW } });
  objects.push(title, text);

  const height = Math.max(CARD_ICON + 2 * CARD_PAD, text.y + text.height + CARD_PAD);
  const bg = scene.add.rectangle(0, 0, w, height, COLOR_CARD).setOrigin(0, 0).setStrokeStyle(earned ? 2 : 1, earned ? COLORS.accent : COLORS.panelBorder);
  bg.setRounded(8);
  const icon = addAchievementIcon(scene, a.id, CARD_PAD, CARD_PAD, earned);
  const container = scene.add.container(0, 0, [bg, ...icon, ...objects]);
  return { container, bg, height };
}
