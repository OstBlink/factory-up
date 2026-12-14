// Указатель обучения: стрелка с «палочкой», которая покачивается и показывает на место интереса —
// кнопку интерфейса или клетку карты.

import Phaser from 'phaser';
import { COLORS } from '../balance';
import type { Dir } from '../sim/types';

/** Длина «палочки» и размер наконечника, px. */
const STICK = 34;
const HEAD = 14;
/** На сколько px и с каким периодом (мс) стрелка покачивается к цели. */
const BOB_PX = 8;
const BOB_PERIOD = 700;

export class TutorialPointer {
  private g: Phaser.GameObjects.Graphics;
  private target: { x: number; y: number; dir: Dir } | null = null;

  constructor(private scene: Phaser.Scene) {
    this.g = scene.add.graphics().setDepth(35).setVisible(false);
  }

  /**
   * Показать на точку (x, y) экрана. dir — куда смотрит стрелка (0 — вверх, 1 — вправо, 2 — вниз, 3 — влево):
   * стрелка стоит с противоположной стороны от цели и указывает на неё. null — спрятать.
   */
  point(target: { x: number; y: number; dir: Dir } | null): void {
    this.target = target;
    this.g.setVisible(target !== null);
  }

  update(time: number): void {
    if (!this.target) return;
    const { x, y, dir } = this.target;
    const dx = [0, 1, 0, -1][dir];
    const dy = [-1, 0, 1, 0][dir];
    const bob = BOB_PX * (0.5 - 0.5 * Math.cos((time / BOB_PERIOD) * Math.PI * 2));
    // Кончик стрелки — у цели (с отступом на покачивание), палочка тянется назад.
    const tipX = x - dx * (6 + bob);
    const tipY = y - dy * (6 + bob);
    const baseX = tipX - dx * HEAD;
    const baseY = tipY - dy * HEAD;
    const g = this.g.clear();
    for (const [width, color] of [[9, 0x0b0d10], [5, COLORS.accent]] as const) {
      g.lineStyle(width, color, 1).lineBetween(baseX - dx * STICK, baseY - dy * STICK, baseX, baseY);
    }
    const nx = -dy;
    const ny = dx;
    g.fillStyle(0x0b0d10, 1).fillTriangle(
      tipX + dx * 3, tipY + dy * 3,
      baseX + nx * (HEAD - 2), baseY + ny * (HEAD - 2),
      baseX - nx * (HEAD - 2), baseY - ny * (HEAD - 2),
    );
    g.fillStyle(COLORS.accent, 1).fillTriangle(
      tipX, tipY,
      baseX + nx * (HEAD - 5), baseY + ny * (HEAD - 5),
      baseX - nx * (HEAD - 5), baseY - ny * (HEAD - 5),
    );
  }
}
