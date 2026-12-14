// Меню построек: всплывает над кнопкой «Постройки (B)», по центру относительно неё.
// Постройки разбиты по категориям (BUILD_MENU_CATEGORIES); закрытые затемнены и подписаны «откроется на уровне N».

import Phaser from 'phaser';
import { BUILDINGS, BUILD_MENU_CATEGORIES, COLORS } from '../balance';
import { isUnlocked } from '../sim/Progression';
import type { BuildingType } from '../sim/types';
import type { World } from '../sim/World';
import { makePanel, textStyle } from './widgets';

const WIDTH = 380;
const PAD = 12;
const TITLE_H = 40;
const CATEGORY_H = 26;
/** Отступ меню от кнопки, над которой оно всплывает. */
const GAP = 10;

export class BuildMenu {
  readonly container: Phaser.GameObjects.Container;
  isOpen = false;
  private panel: Phaser.GameObjects.Rectangle;
  private rows: Phaser.GameObjects.Container;
  private shownLevel = -1;
  private height = 100;
  private anchorX = 0;
  private anchorY = 0;

  constructor(private scene: Phaser.Scene, private onPick: (type: BuildingType) => void) {
    this.container = scene.add.container(0, 0).setVisible(false);
    this.panel = makePanel(scene, WIDTH, 100);
    const title = scene.add.text(16, 12, 'Постройки', textStyle(16, COLORS.accentText, true));
    const hint = scene.add.text(WIDTH - 16, 14, 'B / Tab', textStyle(12, COLORS.textDim)).setOrigin(1, 0);
    this.rows = scene.add.container(0, 0);
    this.container.add([this.panel, title, hint, this.rows]);
  }

  /** Пересобирает строки, когда меняется уровень (что-то могло открыться). */
  update(world: World): void {
    if (world.level === this.shownLevel) return;
    this.shownLevel = world.level;
    this.rows.removeAll(true);
    let y = TITLE_H;
    for (const category of BUILD_MENU_CATEGORIES) {
      this.rows.add(this.scene.add.text(PAD + 4, y + 4, category.title, textStyle(13, COLORS.textDim, true)));
      y += CATEGORY_H;
      for (const type of category.types) y = this.addRow(world, type, y);
    }
    this.height = y + PAD;
    this.panel.setSize(WIDTH, this.height);
    this.place();
  }

  /** Строка постройки: цветной квадрат, название, размер и описание. Возвращает y следующей строки. */
  private addRow(world: World, type: BuildingType, y: number): number {
    const s = this.scene;
    const def = BUILDINGS[type];
    const unlocked = isUnlocked(world, type);
    const row = s.add.container(0, y);

    const name = s.add.text(56, 6, `${def.name}  `, textStyle(14, COLORS.text, true));
    const size = s.add.text(56 + name.width, 8, `${def.size}×${def.size}`, textStyle(12, COLORS.textDim));
    const info = s.add.text(56, 26, unlocked ? def.hint : `откроется на уровне ${def.unlockLevel}`, {
      ...textStyle(12, unlocked ? COLORS.textDim : COLORS.accentText),
      wordWrap: { width: WIDTH - 56 - PAD - 8 },
    });
    const h = Math.max(48, info.y + info.height + 8);
    const bg = s.add.rectangle(PAD - 4, 0, WIDTH - 2 * PAD + 8, h - 4, 0x1d212a, 1).setOrigin(0, 0);
    bg.setRounded(8);
    const swatch = s.add.rectangle(16, 8, 30, 30, def.color).setOrigin(0, 0).setStrokeStyle(2, def.border);
    swatch.setRounded(6);
    row.add([bg, swatch, name, size, info]);
    this.rows.add(row);

    if (!unlocked) {
      row.setAlpha(0.45);
      return y + h;
    }
    bg.setInteractive({ useHandCursor: true });
    bg.on('pointerover', () => bg.setFillStyle(0x2a303c, 1));
    bg.on('pointerout', () => bg.setFillStyle(0x1d212a, 1));
    bg.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.leftButtonDown()) this.onPick(type);
    });
    return y + h;
  }

  toggle(): void {
    this.setOpen(!this.isOpen);
  }

  setOpen(open: boolean): void {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.scene.tweens.killTweensOf(this.container);
    this.place();
    if (open) this.container.setVisible(true).setAlpha(0).setY(this.container.y + 12);
    this.scene.tweens.add({
      targets: this.container,
      alpha: open ? 1 : 0,
      y: this.anchorY - GAP - this.height + (open ? 0 : 12),
      duration: 160,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        if (!this.isOpen) this.container.setVisible(false);
      },
    });
  }

  /** Кнопка, над которой всплывает меню: центр по горизонтали и её верхний край. */
  layout(anchorX: number, anchorTop: number): void {
    this.anchorX = anchorX;
    this.anchorY = anchorTop;
    this.place();
  }

  /** Над кнопкой, по центру относительно неё, но не за краем экрана. */
  private place(): void {
    const x = Phaser.Math.Clamp(this.anchorX - WIDTH / 2, 8, this.scene.scale.width - WIDTH - 8);
    this.container.setPosition(Math.round(x), Math.round(Math.max(8, this.anchorY - GAP - this.height)));
  }
}
