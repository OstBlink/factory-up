// Выбор цвета конвейера: всплывает над кнопкой «Выбрать цвет» — по квадрату на каждый цвет из BELT_COLORS.

import Phaser from 'phaser';
import { BELT_COLORS, COLORS } from '../balance';
import { makePanel, textStyle } from './widgets';

const SWATCH = 34;
const GAP = 8;
const PAD = 12;
const TITLE_H = 30;
const PER_ROW = 4;

export class ColorPicker {
  readonly container: Phaser.GameObjects.Container;
  private frames: Phaser.GameObjects.Rectangle[] = [];
  private width: number;
  private height: number;

  constructor(private scene: Phaser.Scene, private onPick: (color: number) => void) {
    this.width = 2 * PAD + PER_ROW * SWATCH + (PER_ROW - 1) * GAP;
    const rows = Math.ceil(BELT_COLORS.length / PER_ROW);
    this.height = TITLE_H + PAD + rows * SWATCH + (rows - 1) * GAP;
    this.container = scene.add.container(0, 0).setVisible(false).setDepth(20);
    const bg = makePanel(scene, this.width, this.height);
    const title = scene.add.text(PAD, 8, 'Цвет конвейера', textStyle(13, COLORS.accentText, true));
    this.container.add([bg, title]);

    BELT_COLORS.forEach((c, i) => {
      const x = PAD + (i % PER_ROW) * (SWATCH + GAP);
      const y = TITLE_H + Math.floor(i / PER_ROW) * (SWATCH + GAP);
      const frame = scene.add.rectangle(x - 3, y - 3, SWATCH + 6, SWATCH + 6).setOrigin(0, 0).setStrokeStyle(2, COLORS.accent);
      frame.setRounded(8);
      const swatch = scene.add.rectangle(x, y, SWATCH, SWATCH, COLORS.beltBase).setOrigin(0, 0).setStrokeStyle(4, c.rail);
      swatch.setRounded(6);
      const stripe = scene.add.rectangle(x + SWATCH / 2, y + SWATCH / 2, 8, SWATCH - 12, c.chevron);
      swatch.setInteractive({ useHandCursor: true });
      swatch.on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (p.leftButtonDown()) this.onPick(i);
      });
      this.frames.push(frame);
      this.container.add([frame, swatch, stripe]);
    });
  }

  get visible(): boolean {
    return this.container.visible;
  }

  /** Показать над точкой (центр по горизонтали, нижний край) и отметить выбранный цвет. */
  show(anchorX: number, anchorTop: number, selected: number): void {
    this.frames.forEach((f, i) => f.setVisible(i === selected));
    const x = Phaser.Math.Clamp(anchorX - this.width / 2, 8, this.scene.scale.width - this.width - 8);
    this.container.setPosition(Math.round(x), Math.round(anchorTop - 10 - this.height)).setVisible(true);
  }

  hide(): void {
    this.container.setVisible(false);
  }
}
